"""Alert job (design: "Alert job - evaluates stock rules and sends messages").

Spark prepares one snapshot row per candidate product/location (cover, incoming stock, DC stock, best
reallocation source); the pure rules in rules.alerts decide issue, priority and suggested action and reconcile
with the alerts already in ops.stock_alert. Messages are sent by the alert-notifier Function, which picks up
new OPEN alerts. The job never creates purchase orders.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from pyspark.sql import SparkSession, Window
from pyspark.sql import functions as F
from pyspark.sql.types import (DateType, DecimalType, IntegerType, LongType, StringType, StructField, StructType)

from .gold import Gold
from .lake import Lake
from .rules import alerts
from .sqlserver import SqlServer

log = logging.getLogger(__name__)

REGION_DC = {"NSW": 950, "ACT": 950, "VIC": 951, "TAS": 951, "QLD": 952, "SA": 953, "WA": 954}
CHANGE_SCHEMA = StructType([
    StructField("op", StringType()), StructField("alert_id", LongType()), StructField("alert_key", StringType()),
    StructField("product_id", StringType()), StructField("location_id", IntegerType()), StructField("issue", StringType()),
    StructField("priority", IntegerType()), StructField("on_hand", IntegerType()),
    StructField("days_left", DecimalType(18, 2)), StructField("incoming_qty", IntegerType()),
    StructField("incoming_date", DateType()), StructField("action_type", StringType()),
    StructField("suggested_action", StringType()), StructField("source_location_id", IntegerType()),
    StructField("po_number", StringType()), StructField("overstock_value", DecimalType(18, 2)),
    StructField("status_reason", StringType()),
])


def run_alert_job(spark: SparkSession, lake: Lake, gold: Gold, sql: SqlServer) -> None:
    if not (lake.exists("silver", "stock_state") and lake.exists("silver", "location")):
        return
    now = datetime.now(timezone.utc)
    today = now.date()
    pos = gold.stock_positions().cache()
    loc = lake.read("silver", "location").select("location_id", "location_name", "location_type", "region")
    p = pos.join(F.broadcast(loc), "location_id")

    # DC stock per product: the region's DC, or for ONLINE the DC holding most stock.
    dc_stock = (p.where(F.col("location_type") == "DC")
                .select("product_id", F.col("location_id").alias("dc_id"), F.col("location_name").alias("dc_name"),
                        F.col("on_hand").alias("dc_on_hand")))
    region_dc = spark.createDataFrame(list(REGION_DC.items()), "region string, dc_id int")
    best_dc = (dc_stock.withColumn("_rn", F.row_number().over(Window.partitionBy("product_id").orderBy(F.col("dc_on_hand").desc())))
               .where("_rn = 1").drop("_rn"))

    # Reallocation source: the store with the most cover for the product in the same region (any region
    # for ONLINE), excluding the alerting location itself, and only if it has more than two weeks of cover.
    selling = p.where(F.col("location_type").isin(*alerts.SELLING_TYPES))
    cover = F.coalesce(F.col("days_of_cover").cast("double"), F.lit(0.0))
    donors = (selling.where((F.col("location_type") == "STORE") & (cover > alerts.TARGET_COVER_DAYS))
              .select("product_id", "region", F.col("location_id").alias("r_id"), F.col("location_name").alias("r_name"),
                      cover.alias("r_cover")))
    top_region = (donors.withColumn("_rn", F.row_number().over(
        Window.partitionBy("product_id", "region").orderBy(F.col("r_cover").desc()))).where("_rn <= 2").drop("_rn"))
    top_any = (donors.withColumn("_rn", F.row_number().over(
        Window.partitionBy("product_id").orderBy(F.col("r_cover").desc()))).where("_rn <= 2").drop("_rn", "region"))

    needs = selling.where(F.col("expected_to_stock") & (
        ((F.col("on_hand") <= 0) & (F.col("avg_daily_sales_28d") > 0))
        | (F.col("days_of_cover") < alerts.LOW_COVER_DAYS)
        | (F.col("days_of_cover") > alerts.OVERSTOCK_COVER_DAYS)))
    stores = (needs.where(F.col("location_type") == "STORE").join(region_dc, "region", "left")
              .join(dc_stock, ["product_id", "dc_id"], "left")
              .join(top_region, ["product_id", "region"], "left"))
    online = (needs.where(F.col("location_type") == "ONLINE").join(best_dc, "product_id", "left")
              .join(top_any, "product_id", "left"))
    cand = stores.unionByName(online.select(stores.columns))
    is_self = F.col("r_id") == F.col("location_id")
    cand = (cand.withColumn("r_name", F.when(is_self, F.lit(None)).otherwise(F.col("r_name")))
            .withColumn("r_cover", F.when(is_self, F.lit(None)).otherwise(F.col("r_cover")))
            .withColumn("r_id", F.when(is_self, F.lit(None)).otherwise(F.col("r_id")))
            .withColumn("_rk", F.row_number().over(
                Window.partitionBy("product_id", "location_id").orderBy(F.col("r_cover").desc_nulls_last())))
            .where("_rk = 1").drop("_rk"))

    rows = cand.select(
        "product_id", "location_id", "location_type", "on_hand", F.col("avg_daily_sales_28d").cast("double").alias("avg"),
        "expected_to_stock", F.col("unit_cost").cast("double").alias("unit_cost"), "next_receipt_date", "incoming_qty",
        "open_po_number", "dc_name", "dc_on_hand",
        F.col("r_id").alias("realloc_id"), F.col("r_name").alias("realloc_name")).collect()

    candidates = []
    for r in rows:
        c = alerts.evaluate_alert(alerts.StockSnapshot(
            product_id=r["product_id"], location_id=r["location_id"], location_type=r["location_type"],
            on_hand=int(r["on_hand"]), avg_daily_sales=float(r["avg"] or 0.0), expected_to_stock=bool(r["expected_to_stock"]),
            unit_cost=r["unit_cost"], next_receipt_date=r["next_receipt_date"], incoming_qty=r["incoming_qty"],
            open_po_number=r["open_po_number"], dc_name=r["dc_name"], dc_on_hand=int(r["dc_on_hand"] or 0),
            realloc_location_id=r["realloc_id"], realloc_location_name=r["realloc_name"]), today)
        if c is not None:
            candidates.append(c)

    existing_rows = sql.read(
        "SELECT alert_id, alert_key, status, decided_at FROM ops.stock_alert "
        "WHERE status IN ('OPEN','ACCEPTED') OR (status = 'DISMISSED' AND decided_at >= DATEADD(HOUR, -24, SYSUTCDATETIME()))"
    ).collect()
    existing = [alerts.ExistingAlert(int(e["alert_id"]), e["alert_key"], e["status"],
                                     e["decided_at"].replace(tzinfo=timezone.utc) if e["decided_at"] else None)
                for e in existing_rows]
    changes = alerts.reconcile_alerts(existing, candidates, now)

    def row(op: str, c: alerts.AlertCandidate, alert_id: int | None):
        from decimal import Decimal
        return (op, alert_id, c.alert_key, c.product_id, c.location_id, c.issue, c.priority, c.on_hand,
                None if c.days_left is None else Decimal(str(c.days_left)), c.incoming_qty, c.incoming_date,
                c.action_type, c.suggested_action, c.source_location_id, c.po_number,
                None if c.overstock_value is None else Decimal(str(c.overstock_value)), None)

    out = [row("INSERT", c, None) for c in changes.inserts] + [row("UPDATE", c, i) for i, c in changes.updates]
    out += [("CLOSE", i, "-", "-", 0, "-", 0, 0, None, None, None, "-", "-", None, None, None, "Condition cleared")
            for i in changes.closes]
    if out:
        sql.write_load(spark.createDataFrame(out, CHANGE_SCHEMA), "stock_alert_change")
        sql.execute("EXEC load.usp_apply_stock_alerts")
    log.info("alert job: %d candidates, %d new, %d refreshed, %d closed",
             len(candidates), len(changes.inserts), len(changes.updates), len(changes.closes))
    pos.unpersist()
