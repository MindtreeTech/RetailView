"""Publish conformed data: reference read models (ops.*) and the Snowflake RAW stand-in (stage.*) for dbt.

Customer data published to stage carries tokens only. Sales lines get their customer token here, using the
consent-first identity lookup built by Silver.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta

from pyspark.sql import DataFrame, SparkSession
from pyspark.sql import functions as F
from pyspark.sql.types import StringType, StructField, StructType

from .gold import Gold, utc_today
from .lake import Lake
from .rules import identity
from .silver_batch import HashUdfs
from .sqlserver import SqlServer

log = logging.getLogger(__name__)

LOCATION_COLS = ["location_id", "location_name", "location_type", "region", "format", "is_pilot", "is_legacy_pos"]
PO_COLS = ["po_number", "po_line", "supplier_id", "product_id", "location_id", "ordered_qty", "received_qty",
           "order_date", "due_date", "received_date", "status"]
TOKEN_SCHEMA = StructType([StructField("customer_token", StringType())])


class Publisher:
    def __init__(self, spark: SparkSession, lake: Lake, sql: SqlServer, gold: Gold, tokenisation_key: str) -> None:
        self.spark, self.lake, self.sql, self.gold = spark, lake, sql, gold
        self.h = HashUdfs(tokenisation_key)

    # ------------------------------------------------------------------ reference data
    def publish_reference(self, rebuilt: set[str]) -> None:
        lake, sql = self.lake, self.sql
        if "location" in rebuilt:
            loc = lake.read("silver", "location").select(*LOCATION_COLS)
            sql.replace(loc, "ops.location", "location")
            sql.replace(loc, "stage.location", "stage_location")
        if "supplier" in rebuilt:
            sup = lake.read("silver", "supplier")
            sql.replace(sup, "ops.supplier", "supplier")
            sql.replace(sup, "stage.supplier", "stage_supplier")
        if "promotion" in rebuilt:
            sql.replace(lake.read("silver", "promotion"), "stage.promotion", "stage_promotion")
        if "product_scd2" in rebuilt:
            prod = lake.read("silver", "product_scd2")
            sql.replace(prod, "stage.product", "stage_product")
            sql.replace(prod.where("is_current").select("product_id", "product_name", "category", "subcategory",
                                                        "supplier_id", "unit_cost", "unit_price"),
                        "ops.product", "product")
        if "purchase_order" in rebuilt:
            po = lake.read("silver", "purchase_order").select(*PO_COLS)
            sql.replace(po, "ops.purchase_order", "purchase_order")
            sql.replace(po, "stage.purchase_order_line", "stage_purchase_order_line")
        if "supplier_delivery" in rebuilt:
            sql.replace(lake.read("silver", "supplier_delivery"), "stage.supplier_delivery", "stage_supplier_delivery")
        if "customer" in rebuilt:
            self.publish_customer_tokens()
        if "customer_txn_history" in rebuilt:
            hist = lake.read("silver", "customer_txn_history").drop("_ingested_at")
            sql.append_new(hist, "stage.customer_txn", "stage_customer_txn", ["transaction_id", "category"])
        if rebuilt:
            log.info("reference data published: %s", ", ".join(sorted(rebuilt)))

    def publish_customer_tokens(self) -> None:
        crm = self.lake.read("silver", "customer").select(
            "customer_token", "match_method", F.col("match_confidence").cast("decimal(5,4)").alias("match_confidence"),
            "consent_marketing", "consent_matching", "consent_updated_at", "home_state", "joined_date")
        unmatched = (self.lake.read_or_empty("silver", "unmatched_tokens", TOKEN_SCHEMA)
                     .join(crm.select("customer_token"), "customer_token", "left_anti")
                     .select("customer_token", F.lit(identity.UNMATCHED).alias("match_method"),
                             F.lit(0).cast("decimal(5,4)").alias("match_confidence"), F.lit(False).alias("consent_marketing"),
                             F.lit(False).alias("consent_matching"), F.lit(None).cast("timestamp").alias("consent_updated_at"),
                             F.lit(None).cast("string").alias("home_state"), F.lit(None).cast("date").alias("joined_date")))
        self.sql.replace(crm.unionByName(unmatched), "stage.customer_token", "stage_customer_token")

    # ------------------------------------------------------------------ sales lines (incremental)
    def resolve_tokens(self, lines: DataFrame) -> DataFrame:
        lk = self.lake.read("silver", "identity_lookup")
        by = {k: lk.where(F.col("kind") == k).select(F.col("key").alias(f"_{k}_key"), F.col("customer_token").alias(f"_{k}_tok"))
              for k in ("LOYALTY", "EMAIL", "PHONE")}
        x = (lines.join(by["LOYALTY"], lines.loyalty_id == F.col("_LOYALTY_key"), "left")
             .join(by["EMAIL"], lines.email_hash == F.col("_EMAIL_key"), "left")
             .join(by["PHONE"], lines.phone_hash == F.col("_PHONE_key"), "left"))
        identifier = F.coalesce("email_hash", "phone_hash", "loyalty_id")
        return (x.withColumn("customer_token", F.coalesce("_LOYALTY_tok", "_EMAIL_tok", "_PHONE_tok",
                                                          self.h.unmatched_token(identifier)))
                .withColumn("_unmatched", F.col("customer_token").isNotNull()
                            & F.col("_LOYALTY_tok").isNull() & F.col("_EMAIL_tok").isNull() & F.col("_PHONE_tok").isNull()))

    def publish_sales_increment(self) -> None:
        if not (self.lake.exists("silver", "sales_lines") and self.lake.exists("silver", "identity_lookup")):
            return
        wm = self.lake.get_watermark("stage_sales_processed_at")
        lines = self.lake.read("silver", "sales_lines")
        if wm:
            wm_ts = datetime.fromisoformat(wm)
            lines = lines.where((F.col("sales_date") >= F.lit(wm_ts.date() - timedelta(days=2)))
                                & (F.col("_processed_at") > F.to_timestamp(F.lit(wm))))
        lines = self.resolve_tokens(lines).cache()
        max_processed = lines.agg(F.max("_processed_at")).first()[0]
        if max_processed is None:
            lines.unpersist()
            return
        new_unmatched = lines.where("_unmatched").select("customer_token").distinct()
        self.lake.merge_replace(new_unmatched, "silver", "unmatched_tokens", ["customer_token"])
        stage_lines = lines.select(
            F.col("event_id").alias("sale_id"), "transaction_id", "line_no", "event_time", "sales_date", "location_id",
            "channel", "product_id", "customer_token", "quantity", "net_amount", "cost_amount",
            (F.col("event_type") == "RETURN").alias("is_return"), "promotion_id")
        self.sql.append_new(stage_lines, "stage.sales_line", "stage_sales_line", ["sale_id", "line_no"])
        txn = (lines.where(F.col("customer_token").isNotNull())
               .groupBy("customer_token", "transaction_id", F.col("sales_date").alias("txn_date"), "location_id", "channel", "category")
               .agg(F.sum("net_amount").cast("decimal(18,2)").alias("net_amount"))
               .dropDuplicates(["transaction_id", "category"]))
        self.sql.append_new(txn, "stage.customer_txn", "stage_customer_txn", ["transaction_id", "category"])
        if new_unmatched.limit(1).count():
            self.publish_customer_tokens()
        self.lake.set_watermark("stage_sales_processed_at", max_processed.isoformat())
        log.info("stage sales lines published up to %s", max_processed)
        lines.unpersist()

    # ------------------------------------------------------------------ stock snapshot
    def publish_stock_snapshot(self, positions: DataFrame | None = None) -> None:
        if not self.lake.exists("silver", "stock_state"):
            return
        pos = positions if positions is not None else self.gold.stock_positions()
        snap: date = utc_today()
        df = pos.select(F.lit(snap).alias("snapshot_date"), "product_id", "location_id", "on_hand", "on_order",
                        "expected_to_stock", (F.col("on_hand") > 0).alias("is_available"))
        self.sql.upsert(df, "stage.stock_daily", "stage_stock_daily", ["snapshot_date", "product_id", "location_id"])
        log.info("stock snapshot %s published", snap)
