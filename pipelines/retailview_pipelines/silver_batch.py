"""Silver batch: conformed master data rebuilt from Bronze on every change (idempotent).

- location, supplier, promotion, ranging: latest version per key
- product_scd2: product history (SCD2) with an UNKNOWN member for invalid product codes
- purchase_order + supplier_delivery
- customer (tokenised, no raw identifiers) + identity_lookup (consent-first matching keys)
- customer_txn_history (loyalty history with customer tokens), pos_eod
"""
from __future__ import annotations

import logging

from pyspark.sql import DataFrame, SparkSession, Window
from pyspark.sql import functions as F
from pyspark.sql.types import StringType

from .config import Settings
from .lake import Lake
from .rules import identity

log = logging.getLogger(__name__)

UNKNOWN_PRODUCT = "UNKNOWN"
OPEN_ENDED = "9999-12-31 23:59:59"
BEGINNING = "1900-01-01 00:00:00"


def latest(df: DataFrame, keys: list[str], order: list[str] | None = None) -> DataFrame:
    order_cols = [F.col(c).desc_nulls_last() for c in (order or ["_file_ts", "_ingested_at"])]
    w = Window.partitionBy(*keys).orderBy(*order_cols)
    return df.withColumn("_rn", F.row_number().over(w)).where("_rn = 1").drop("_rn")


def to_bool(c: str) -> F.Column:
    return F.lower(F.trim(F.col(c))).isin("1", "true", "yes", "y")


class HashUdfs:
    """Keyed hashing as Spark UDFs, delegating to rules.identity (single implementation)."""

    def __init__(self, key: str) -> None:
        self.email = F.udf(lambda v: identity.hash_email(key, v), StringType())
        self.phone = F.udf(lambda v: identity.hash_phone(key, v), StringType())
        self.customer_token = F.udf(lambda v: identity.customer_token(key, v) if v else None, StringType())
        self.unmatched_token = F.udf(lambda v: identity.unmatched_token(key, v) if v else None, StringType())


class SilverBatch:
    def __init__(self, spark: SparkSession, s: Settings, lake: Lake) -> None:
        self.spark, self.s, self.lake = spark, s, lake
        self.h = HashUdfs(s.tokenisation_key)

    def _bronze(self, table: str) -> DataFrame | None:
        return self.lake.read("bronze", table) if self.lake.exists("bronze", table) else None

    # ------------------------------------------------------------------ reference data
    def build_locations(self) -> None:
        b = self._bronze("erp_locations")
        if b is None:
            return
        df = latest(b, ["location_id"]).select(
            F.col("location_id").cast("int").alias("location_id"), "location_name", "location_type", "region", "format",
            to_bool("is_pilot").alias("is_pilot"), to_bool("is_legacy_pos").alias("is_legacy_pos"))
        self.lake.overwrite(df, "silver", "location")

    def build_suppliers(self) -> None:
        b = self._bronze("erp_suppliers")
        if b is not None:
            self.lake.overwrite(latest(b, ["supplier_id"]).select("supplier_id", "supplier_name", "category"),
                                "silver", "supplier")

    def build_promotions(self) -> None:
        b = self._bronze("erp_promotions")
        if b is None:
            return
        df = latest(b, ["promotion_id"]).select(
            "promotion_id", "promotion_name", F.to_date("start_date").alias("start_date"),
            F.to_date("end_date").alias("end_date"), F.col("discount_pct").cast("decimal(9,4)").alias("discount_pct"))
        self.lake.overwrite(df, "silver", "promotion")

    def build_ranging(self) -> None:
        b = self._bronze("erp_ranging")
        if b is None:
            return
        latest_ts = b.agg(F.max("_file_ts")).first()[0]
        df = (b.where(F.col("_file_ts") == latest_ts)
              .select("product_id", F.col("location_id").cast("int").alias("location_id")).distinct())
        self.lake.overwrite(df, "silver", "ranging")

    def build_products(self) -> None:
        """SCD2: a new version whenever any attribute changes. The first version is valid from 1900 so that
        history and late events always find a product version."""
        b = self._bronze("erp_products")
        if b is None:
            return
        attrs = ["product_name", "category", "subcategory", "brand", "supplier_id", "unit_cost", "unit_price"]
        p = b.select("product_id", *attrs, "_file_ts", "_ingested_at").withColumn(
            "_hash", F.sha2(F.concat_ws("||", *[F.coalesce(F.col(a), F.lit("")) for a in attrs]), 256))
        w = Window.partitionBy("product_id").orderBy("_file_ts", "_ingested_at")
        changed = (p.withColumn("_prev", F.lag("_hash").over(w))
                   .where(F.col("_prev").isNull() | (F.col("_prev") != F.col("_hash"))))
        w2 = Window.partitionBy("product_id").orderBy("_file_ts", "_ingested_at")
        versions = (changed
                    .withColumn("_n", F.row_number().over(w2))
                    .withColumn("valid_from", F.when(F.col("_n") == 1, F.to_timestamp(F.lit(BEGINNING)))
                                .otherwise(F.col("_file_ts")))
                    .withColumn("valid_to", F.coalesce(F.lead("_file_ts").over(w2), F.to_timestamp(F.lit(OPEN_ENDED))))
                    .withColumn("is_current", F.lead("_file_ts").over(w2).isNull()))
        df = versions.select(
            "product_id", "product_name", "category", "subcategory", "brand", "supplier_id",
            F.col("unit_cost").cast("decimal(18,2)").alias("unit_cost"),
            F.col("unit_price").cast("decimal(18,2)").alias("unit_price"),
            "valid_from", "valid_to", "is_current")
        unknown = self.spark.sql(
            f"SELECT '{UNKNOWN_PRODUCT}' AS product_id, 'Unknown product' AS product_name, 'Unknown' AS category, "
            "CAST(NULL AS STRING) AS subcategory, CAST(NULL AS STRING) AS brand, CAST(NULL AS STRING) AS supplier_id, "
            "CAST(0 AS DECIMAL(18,2)) AS unit_cost, CAST(0 AS DECIMAL(18,2)) AS unit_price, "
            f"TIMESTAMP '{BEGINNING}' AS valid_from, TIMESTAMP '{OPEN_ENDED}' AS valid_to, true AS is_current")
        self.lake.overwrite(df.unionByName(unknown), "silver", "product_scd2")

    # ------------------------------------------------------------------ purchasing
    def build_deliveries(self) -> None:
        b = self._bronze("supplier_deliveries")
        if b is None:
            return
        df = latest(b, ["delivery_id"]).select(
            "delivery_id", "po_number", F.col("po_line").cast("int").alias("po_line"), "supplier_id", "product_id",
            F.col("location_id").cast("int").alias("location_id"),
            F.col("ordered_qty").cast("int").alias("ordered_qty"), F.col("delivered_qty").cast("int").alias("delivered_qty"),
            F.to_date("due_date").alias("due_date"), F.to_date("delivered_date").alias("delivered_date"),
            F.col("quality_return_qty").cast("int").alias("quality_return_qty"))
        self.lake.overwrite(df, "silver", "supplier_delivery")

    def build_purchase_orders(self) -> None:
        b = self._bronze("erp_purchase_orders")
        if b is None:
            return
        po = latest(b, ["po_number", "po_line"]).select(
            "po_number", F.col("po_line").cast("int").alias("po_line"), "supplier_id", "product_id",
            F.col("location_id").cast("int").alias("location_id"), F.col("ordered_qty").cast("int").alias("ordered_qty"),
            F.to_date("order_date").alias("order_date"), F.to_date("due_date").alias("due_date"),
            F.col("status").alias("erp_status"))
        if self.lake.exists("silver", "supplier_delivery"):
            d = (self.lake.read("silver", "supplier_delivery").groupBy("po_number", "po_line")
                 .agg(F.sum("delivered_qty").alias("received_qty"), F.max("delivered_date").alias("received_date")))
            po = po.join(d, ["po_number", "po_line"], "left")
        else:
            po = po.withColumn("received_qty", F.lit(None).cast("int")).withColumn("received_date", F.lit(None).cast("date"))
        df = po.select(
            "po_number", "po_line", "supplier_id", "product_id", "location_id", "ordered_qty",
            F.coalesce("received_qty", F.lit(0)).cast("int").alias("received_qty"), "order_date", "due_date", "received_date",
            F.when(F.col("erp_status") == "CANCELLED", "CANCELLED")
             .when(F.col("received_qty") >= F.col("ordered_qty"), "RECEIVED")
             .when(F.col("received_qty") > 0, "PARTIAL")
             .otherwise("OPEN").alias("status"))
        self.lake.overwrite(df, "silver", "purchase_order")

    # ------------------------------------------------------------------ customers (privacy)
    def build_customers(self) -> None:
        cust_b, consent_b = self._bronze("crm_customers"), self._bronze("crm_consent")
        if cust_b is None:
            return
        c = latest(cust_b, ["customer_id"]).select(
            "customer_id", F.when(F.trim("loyalty_id") != "", F.col("loyalty_id")).alias("loyalty_id"),
            self.h.email(F.col("email")).alias("email_hash"), self.h.phone(F.col("phone")).alias("phone_hash"),
            F.col("state").alias("home_state"), F.to_date("joined_date").alias("joined_date"))
        if consent_b is not None:
            cons = latest(consent_b.withColumn("_updated", F.to_timestamp("updated_at")),
                          ["customer_id", "consent_type"], ["_updated", "_file_ts", "_ingested_at"])
            piv = cons.groupBy("customer_id").agg(
                F.max(F.when(F.col("consent_type") == "MARKETING", to_bool("granted"))).alias("consent_marketing"),
                F.max(F.when(F.col("consent_type") == "DATA_MATCHING", to_bool("granted"))).alias("consent_matching"),
                F.max("_updated").alias("consent_updated_at"))
            c = c.join(piv, "customer_id", "left")
        else:
            c = (c.withColumn("consent_marketing", F.lit(False)).withColumn("consent_matching", F.lit(False))
                 .withColumn("consent_updated_at", F.lit(None).cast("timestamp")))
        c = (c.withColumn("consent_marketing", F.coalesce("consent_marketing", F.lit(False)))
             .withColumn("consent_matching", F.coalesce("consent_matching", F.lit(False)))
             .withColumn("customer_token", self.h.customer_token(F.col("customer_id"))))
        email_n = c.where(F.col("email_hash").isNotNull()).groupBy("email_hash").agg(F.count("*").alias("_email_n"))
        phone_n = c.where(F.col("phone_hash").isNotNull()).groupBy("phone_hash").agg(F.count("*").alias("_phone_n"))
        c = c.join(email_n, "email_hash", "left").join(phone_n, "phone_hash", "left")
        email_ok = F.col("consent_matching") & F.col("email_hash").isNotNull() & (F.col("_email_n") == 1)
        phone_ok = F.col("consent_matching") & F.col("phone_hash").isNotNull() & (F.col("_phone_n") == 1)
        method = (F.when(F.col("loyalty_id").isNotNull(), identity.LOYALTY_ID)
                  .when(email_ok, identity.HASHED_EMAIL).when(phone_ok, identity.HASHED_PHONE)
                  .otherwise(identity.UNMATCHED))
        conf = F.create_map(*[x for k, v in identity.CONFIDENCE.items() for x in (F.lit(k), F.lit(v))])
        c = (c.withColumn("match_method", method).withColumn("match_confidence", conf[F.col("match_method")])
             .withColumn("_email_ok", email_ok).withColumn("_phone_ok", phone_ok).cache())
        customer = c.select("customer_id", "customer_token", "loyalty_id", "email_hash", "phone_hash", "home_state",
                            "joined_date", "consent_marketing", "consent_matching", "consent_updated_at",
                            "match_method", "match_confidence")
        self.lake.overwrite(customer, "silver", "customer")
        lookup = (c.where(F.col("loyalty_id").isNotNull()).select(F.lit("LOYALTY").alias("kind"), F.col("loyalty_id").alias("key"), "customer_token")
                  .unionByName(c.where("_email_ok").select(F.lit("EMAIL").alias("kind"), F.col("email_hash").alias("key"), "customer_token"))
                  .unionByName(c.where("_phone_ok").select(F.lit("PHONE").alias("kind"), F.col("phone_hash").alias("key"), "customer_token")))
        self.lake.overwrite(lookup, "silver", "identity_lookup")
        c.unpersist()

    def build_loyalty_history(self) -> None:
        b = self._bronze("crm_loyalty_history")
        if b is None or not self.lake.exists("silver", "identity_lookup"):
            return
        lk = (self.lake.read("silver", "identity_lookup").where("kind = 'LOYALTY'")
              .select(F.col("key").alias("loyalty_id"), "customer_token"))
        h = b.dropDuplicates(["transaction_id", "category"]).join(lk, "loyalty_id", "left")
        df = h.select(
            F.coalesce("customer_token", self.h.unmatched_token(F.col("loyalty_id"))).alias("customer_token"),
            "transaction_id", F.to_date("txn_date").alias("txn_date"),
            F.col("location_id").cast("int").alias("location_id"),
            F.when(F.col("location_id").cast("int") == 900, "ONLINE").otherwise("STORE").alias("channel"),
            "category", F.col("net_amount").cast("decimal(18,2)").alias("net_amount"), "_ingested_at")
        self.lake.overwrite(df, "silver", "customer_txn_history")

    def build_eod(self) -> None:
        b = self._bronze("pos_eod")
        if b is None:
            return
        df = latest(b, ["location_id", "sales_date", "category", "channel"]).select(
            F.col("location_id").cast("int").alias("location_id"), F.to_date("sales_date").alias("sales_date"),
            "category", "channel", F.col("net_sales").cast("decimal(18,2)").alias("net_sales"),
            F.col("cost_of_goods").cast("decimal(18,2)").alias("cost_of_goods"),
            F.col("units").cast("int").alias("units"), F.col("transactions").cast("int").alias("transactions"),
            F.col("visitors_location").cast("int").alias("visitors_location"),
            F.col("transactions_location").cast("int").alias("transactions_location"), "_ingested_at")
        self.lake.overwrite(df, "silver", "pos_eod", partition_by=None)

    # ------------------------------------------------------------------ orchestration
    def run(self, changed: set[str], first_run: bool) -> set[str]:
        """Rebuild the Silver tables whose Bronze sources changed. Returns the rebuilt table names."""
        plan = [
            ({"erp_locations"}, "location", self.build_locations),
            ({"erp_suppliers"}, "supplier", self.build_suppliers),
            ({"erp_promotions"}, "promotion", self.build_promotions),
            ({"erp_ranging"}, "ranging", self.build_ranging),
            ({"erp_products"}, "product_scd2", self.build_products),
            ({"supplier_deliveries"}, "supplier_delivery", self.build_deliveries),
            ({"erp_purchase_orders", "supplier_deliveries"}, "purchase_order", self.build_purchase_orders),
            ({"crm_customers", "crm_consent"}, "customer", self.build_customers),
            ({"crm_loyalty_history", "crm_customers", "crm_consent"}, "customer_txn_history", self.build_loyalty_history),
            ({"pos_eod"}, "pos_eod", self.build_eod),
        ]
        rebuilt = set()
        for sources, name, fn in plan:
            if first_run or sources & changed or not self.lake.exists("silver", name):
                fn()
                if self.lake.exists("silver", name):
                    rebuilt.add(name)
                    log.info("silver/%s rebuilt", name)
        return rebuilt
