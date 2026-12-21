"""Gold: shared business measures, recomputed idempotently and published to the Azure SQL read models.

Sales: silver lines -> gold.sales_hourly / gold.location_hourly (replace affected hours)
       -> ops.sales_summary, ops.sales_daily, ops.location_daily (STREAM rows win over EOD rows).
Stock: silver.stock_state + 28-day sales rate + open POs + ranging -> ops.stock_position.
Also: EOD history publish, supplier scorecard (90 days), data freshness.
"""
from __future__ import annotations

import logging
from datetime import date, datetime, timedelta, timezone

from pyspark.sql import DataFrame, SparkSession
from pyspark.sql import functions as F
from pyspark.sql.types import (DateType, DecimalType, DoubleType, IntegerType, StringType, StructField, StructType)

from .config import Settings
from .lake import Lake
from .rules import freshness, suppliers
from .sqlserver import SqlServer

log = logging.getLogger(__name__)

MONEY = "decimal(18,2)"
SALES_KEYS = ["location_id", "category", "channel", "sales_hour"]
STOCK_COLUMNS = ["product_id", "location_id", "on_hand", "on_order", "next_receipt_date", "avg_daily_sales_28d",
                 "days_of_cover", "expected_to_stock", "low_confidence", "unit_cost", "last_movement_at"]
RATE_SCHEMA = StructType([StructField("product_id", StringType()), StructField("location_id", IntegerType()),
                          StructField("avg_daily_sales_28d", DoubleType())])


def utc_today() -> date:
    return datetime.now(timezone.utc).date()


class Gold:
    def __init__(self, spark: SparkSession, s: Settings, lake: Lake, sql: SqlServer) -> None:
        self.spark, self.s, self.lake, self.sql = spark, s, lake, sql

    # ------------------------------------------------------------------ sales (called per micro-batch)
    def refresh_sales(self, affected: DataFrame) -> None:
        """Recompute hours touched by a micro-batch (all locations) and publish hourly and daily read models."""
        keys = affected.select("sales_hour", "sales_date").distinct().cache()
        dates = [r["sales_date"] for r in keys.select("sales_date").distinct().collect()]
        if not dates:
            keys.unpersist()
            return
        lines = (self.lake.read("silver", "sales_lines").where(F.col("sales_date").isin(dates))
                 .join(F.broadcast(keys.select("sales_hour")), "sales_hour", "left_semi"))
        sale_txn = F.when(F.col("event_type") == "SALE", F.col("transaction_id"))
        hourly = (lines.groupBy("location_id", "category", "channel", "sales_hour")
                  .agg(F.sum("net_amount").cast(MONEY).alias("net_sales"),
                       F.sum("cost_amount").cast(MONEY).alias("cost_of_goods"),
                       F.sum("quantity").cast("int").alias("units"),
                       F.countDistinct(sale_txn).cast("int").alias("transactions"))
                  .withColumn("sales_date", F.to_date("sales_hour"))).cache()
        loc_hourly = (lines.groupBy("location_id", "sales_hour")
                      .agg(F.sum("net_amount").cast(MONEY).alias("net_sales"),
                           F.countDistinct(sale_txn).cast("int").alias("transactions"))
                      .withColumn("sales_date", F.to_date("sales_hour")))
        self.lake.merge_replace(hourly, "gold", "sales_hourly", SALES_KEYS, ["sales_date"])
        self.lake.merge_replace(loc_hourly, "gold", "location_hourly", ["location_id", "sales_hour"], ["sales_date"])

        self.sql.upsert(hourly.select("location_id", "category", "channel", "sales_hour", "net_sales", "cost_of_goods",
                                      "units", "transactions"),
                        "ops.sales_summary", "sales_summary", SALES_KEYS)
        daily = (self.lake.read("gold", "sales_hourly").where(F.col("sales_date").isin(dates))
                 .groupBy("location_id", "category", "channel", "sales_date")
                 .agg(F.sum("net_sales").cast(MONEY).alias("net_sales"), F.sum("cost_of_goods").cast(MONEY).alias("cost_of_goods"),
                      F.sum("units").cast("int").alias("units"), F.sum("transactions").cast("int").alias("transactions"))
                 .withColumn("source", F.lit("STREAM")))
        self.sql.upsert(daily, "ops.sales_daily", "sales_daily_stream", ["location_id", "category", "channel", "sales_date"])

        visitors = self._visitors(dates)
        loc_daily = (self.lake.read("gold", "location_hourly").where(F.col("sales_date").isin(dates))
                     .groupBy("location_id", "sales_date")
                     .agg(F.sum("net_sales").cast(MONEY).alias("net_sales"), F.sum("transactions").cast("int").alias("transactions"))
                     .join(visitors, ["location_id", "sales_date"], "left")
                     .select("location_id", "sales_date", "net_sales", "transactions", "visitors", F.lit("STREAM").alias("source")))
        self.sql.upsert(loc_daily, "ops.location_daily", "location_daily_stream", ["location_id", "sales_date"])
        hourly.unpersist()
        keys.unpersist()

    def _visitors(self, dates: list[date]) -> DataFrame:
        schema = StructType([StructField("location_id", IntegerType()), StructField("sales_date", DateType()),
                             StructField("visitors", IntegerType())])
        if not self.lake.exists("silver", "store_traffic"):
            return self.spark.createDataFrame([], schema)
        return (self.lake.read("silver", "store_traffic").where(F.col("event_date").isin(dates))
                .groupBy("location_id", F.col("event_date").alias("sales_date"))
                .agg(F.sum("visitors").cast("int").alias("visitors")))

    # ------------------------------------------------------------------ POS end-of-day history
    def publish_eod(self) -> None:
        if not self.lake.exists("silver", "pos_eod"):
            return
        wm = self.lake.get_watermark("eod_published_at")
        eod = self.lake.read("silver", "pos_eod")
        if wm:
            eod = eod.where(F.col("_ingested_at") > F.to_timestamp(F.lit(wm)))
        eod = eod.cache()
        max_ingested = eod.agg(F.max("_ingested_at")).first()[0]
        if max_ingested is None:
            eod.unpersist()
            return
        not_stream = "t.source <> 'STREAM'"
        self.sql.upsert(eod.select("location_id", "category", "channel", "sales_date", "net_sales", "cost_of_goods", "units",
                                   "transactions", F.lit("EOD").alias("source")),
                        "ops.sales_daily", "sales_daily_eod", ["location_id", "category", "channel", "sales_date"], not_stream)
        loc = (eod.groupBy("location_id", "sales_date")
               .agg(F.sum("net_sales").cast(MONEY).alias("net_sales"), F.max("transactions_location").alias("transactions"),
                    F.max("visitors_location").alias("visitors"))
               .withColumn("source", F.lit("EOD")))
        self.sql.upsert(loc, "ops.location_daily", "location_daily_eod", ["location_id", "sales_date"], not_stream)
        self.lake.set_watermark("eod_published_at", max_ingested.strftime("%Y-%m-%d %H:%M:%S.%f"))
        log.info("published POS end-of-day rows up to %s", max_ingested)
        eod.unpersist()

    # ------------------------------------------------------------------ 28-day sales rate
    def refresh_product_daily(self) -> None:
        """Units per product/location/day from Silver: today every cycle, yesterday once after it closes."""
        if not self.lake.exists("silver", "sales_lines"):
            return
        now = datetime.now(timezone.utc)
        today = now.date()
        days = [today]
        yesterday = today - timedelta(days=1)
        final = self.lake.get_watermark("product_daily_final")
        if now.hour >= 1 and (final is None or final < yesterday.isoformat()):
            days.append(yesterday)
        for d in days:
            df = (self.lake.read("silver", "sales_lines").where(F.col("sales_date") == F.lit(d))
                  .groupBy("product_id", "location_id", "sales_date").agg(F.sum("quantity").cast("long").alias("units")))
            self.lake.replace_where(df, "gold", "product_daily", f"sales_date = '{d.isoformat()}'", ["sales_date"])
        if yesterday in days:
            self.lake.set_watermark("product_daily_final", yesterday.isoformat())

    def refresh_sales_rate(self) -> None:
        """avg daily units over the past 28 days. Until a location has 28 days of line-level history the
        observed window is used (minimum 2 hours) so new deployments get usable rates quickly."""
        if not self.lake.exists("gold", "product_daily") or not self.lake.exists("gold", "location_hourly"):
            return
        start = utc_today() - timedelta(days=27)
        first_seen = self.lake.read("gold", "location_hourly").groupBy("location_id").agg(F.min("sales_hour").alias("first_hour"))
        observed_days = F.least(F.lit(28.0), F.greatest(
            F.lit(2.0 / 24), (F.unix_timestamp(F.current_timestamp()) - F.unix_timestamp("first_hour")) / 86400.0))
        rate = (self.lake.read("gold", "product_daily").where(F.col("sales_date") >= F.lit(start))
                .groupBy("product_id", "location_id").agg(F.sum("units").alias("units"))
                .join(first_seen, "location_id")
                .select("product_id", "location_id",
                        F.greatest(F.lit(0.0), F.col("units") / observed_days).cast("double").alias("avg_daily_sales_28d")))
        self.lake.overwrite(rate, "gold", "sales_rate")

    # ------------------------------------------------------------------ stock positions
    def stock_positions(self, keys: DataFrame | None = None) -> DataFrame:
        """Full stock position rows (plus alert helper columns incoming_qty and open_po_number)."""
        today = utc_today()
        st = self.lake.read("silver", "stock_state")
        if keys is not None:
            st = st.join(F.broadcast(keys), ["product_id", "location_id"], "left_semi")
        rate = self.lake.read_or_empty("gold", "sales_rate", RATE_SCHEMA)
        df = st.join(rate, ["product_id", "location_id"], "left")
        if self.lake.exists("silver", "purchase_order"):
            po = (self.lake.read("silver", "purchase_order").where(F.col("status") == "OPEN")
                  .withColumn("outstanding", F.col("ordered_qty") - F.col("received_qty")))
            upcoming = po.where(F.col("due_date") >= F.lit(today))
            nxt = (upcoming.groupBy("product_id", "location_id").agg(F.min("due_date").alias("next_receipt_date")))
            nxt_qty = (upcoming.join(nxt, ["product_id", "location_id"])
                       .where(F.col("due_date") == F.col("next_receipt_date"))
                       .groupBy("product_id", "location_id", "next_receipt_date")
                       .agg(F.sum("outstanding").cast("int").alias("incoming_qty")))
            agg = (po.groupBy("product_id", "location_id")
                   .agg(F.sum("outstanding").cast("int").alias("on_order"),
                        F.min_by("po_number", "due_date").alias("open_po_number")))
            df = df.join(agg, ["product_id", "location_id"], "left").join(nxt_qty, ["product_id", "location_id"], "left")
        else:
            df = (df.withColumn("on_order", F.lit(None).cast("int")).withColumn("open_po_number", F.lit(None).cast("string"))
                  .withColumn("next_receipt_date", F.lit(None).cast("date")).withColumn("incoming_qty", F.lit(None).cast("int")))
        if self.lake.exists("silver", "ranging"):
            rng = self.lake.read("silver", "ranging").withColumn("ranged", F.lit(True))
            df = df.join(rng, ["product_id", "location_id"], "left")
        else:
            df = df.withColumn("ranged", F.lit(None).cast("boolean"))
        cost = (self.lake.read("silver", "product_scd2").where("is_current")
                .select("product_id", F.col("unit_cost").alias("current_unit_cost")))
        df = df.join(F.broadcast(cost), "product_id", "left")
        avg = F.coalesce(F.col("avg_daily_sales_28d"), F.lit(0.0))
        return df.select(
            "product_id", "location_id", F.col("on_hand").cast("int").alias("on_hand"),
            F.coalesce("on_order", F.lit(0)).cast("int").alias("on_order"), "next_receipt_date",
            avg.cast("decimal(18,4)").alias("avg_daily_sales_28d"),
            F.when(avg > 0, F.greatest(F.lit(0.0), F.col("on_hand") / avg)).cast("decimal(18,2)").alias("days_of_cover"),
            F.coalesce("ranged", F.lit(False)).alias("expected_to_stock"),
            F.col("low_confidence").cast("boolean").alias("low_confidence"),
            F.col("current_unit_cost").cast(MONEY).alias("unit_cost"),
            "last_movement_at", "incoming_qty", "open_po_number")

    def publish_stock_positions(self, positions: DataFrame, mode: str) -> None:
        self.sql.upsert(positions.select(*STOCK_COLUMNS), "ops.stock_position", f"stock_position_{mode}",
                        ["product_id", "location_id"])

    # ------------------------------------------------------------------ suppliers
    def publish_supplier_summary(self) -> None:
        if not (self.lake.exists("silver", "purchase_order") and self.lake.exists("silver", "supplier")):
            return
        today = utc_today()
        start = today - timedelta(days=suppliers.WINDOW_DAYS)
        po = self.lake.read("silver", "purchase_order")
        due = po.where((F.col("status") != "CANCELLED") & F.col("due_date").between(F.lit(start), F.lit(today)))
        fill = due.groupBy("supplier_id").agg(
            (F.sum("received_qty") / F.sum("ordered_qty")).alias("fill_rate"))
        d = self.lake.read_or_empty("silver", "supplier_delivery", StructType([]))
        if "delivered_date" in d.columns:
            d = (d.where(F.col("delivered_date").between(F.lit(start), F.lit(today)))
                 .join(po.select("po_number", "po_line", "order_date"), ["po_number", "po_line"], "left"))
            deliv = d.groupBy("supplier_id").agg(
                F.avg((F.col("delivered_date") <= F.col("due_date")).cast("double")).alias("on_time_rate"),
                F.avg(F.datediff("delivered_date", "order_date")).alias("avg_lead_time_days"),
                (F.sum("quality_return_qty") / F.sum("delivered_qty")).alias("quality_return_rate"))
        else:
            deliv = self.spark.createDataFrame([], "supplier_id string, on_time_rate double, avg_lead_time_days double, quality_return_rate double")
        open_po = po.where(F.col("status") == "OPEN").groupBy("supplier_id").agg(
            F.countDistinct("po_number").alias("open_pos"),
            F.countDistinct(F.when(F.col("due_date") < F.lit(today), F.col("po_number"))).alias("late_pos"))
        rows = (self.lake.read("silver", "supplier").join(fill, "supplier_id", "left").join(deliv, "supplier_id", "left")
                .join(open_po, "supplier_id", "left").collect())
        out = []
        for r in rows:
            out.append((r["supplier_id"], r["supplier_name"], r["category"], r["fill_rate"], r["on_time_rate"],
                        r["avg_lead_time_days"], r["quality_return_rate"], int(r["open_pos"] or 0), int(r["late_pos"] or 0),
                        suppliers.supplier_status(r["fill_rate"], r["on_time_rate"], r["quality_return_rate"]), start, today))
        schema = StructType([
            StructField("supplier_id", StringType()), StructField("supplier_name", StringType()), StructField("category", StringType()),
            StructField("fill_rate", DoubleType()), StructField("on_time_rate", DoubleType()),
            StructField("avg_lead_time_days", DoubleType()), StructField("quality_return_rate", DoubleType()),
            StructField("open_pos", IntegerType()), StructField("late_pos", IntegerType()), StructField("status", StringType()),
            StructField("period_start", DateType()), StructField("period_end", DateType())])
        df = self.spark.createDataFrame(out, schema).select(
            "supplier_id", "supplier_name", "category",
            F.col("fill_rate").cast(DecimalType(9, 4)).alias("fill_rate"),
            F.col("on_time_rate").cast(DecimalType(9, 4)).alias("on_time_rate"),
            F.col("avg_lead_time_days").cast(DecimalType(9, 2)).alias("avg_lead_time_days"),
            F.col("quality_return_rate").cast(DecimalType(9, 4)).alias("quality_return_rate"),
            "open_pos", "late_pos", "status", "period_start", "period_end")
        self.sql.replace(df, "ops.supplier_summary", "supplier_summary")
        log.info("supplier summary published for %d suppliers", len(out))

    # ------------------------------------------------------------------ freshness
    def publish_freshness(self) -> None:
        since = utc_today() - timedelta(days=1)
        parts: list[DataFrame] = []
        if self.lake.exists("silver", "sales_lines"):
            s = (self.lake.read("silver", "sales_lines").where(F.col("sales_date") >= F.lit(since))
                 .withColumn("source", F.when(F.col("source") == "ONLINE", "ONLINE_SALES").otherwise("POS_SALES"))
                 .groupBy("source", "location_id").agg(F.max("event_time").alias("last_event_at"),
                                                       F.max("_processed_at").alias("last_loaded_at")))
            parts.append(s)
        for table, source in (("stock_movements", "STOCK"), ("store_traffic", "TRAFFIC")):
            if self.lake.exists("silver", table):
                parts.append(self.lake.read("silver", table).where(F.col("event_date") >= F.lit(since))
                             .groupBy("location_id").agg(F.max("event_time").alias("last_event_at"),
                                                         F.max("_processed_at").alias("last_loaded_at"))
                             .withColumn("source", F.lit(source)))
        if self.lake.exists("bronze", "_ingested_files"):
            parts.append(self.lake.read("bronze", "_ingested_files").where(F.col("folder").isin("erp", "crm", "supplier"))
                         .groupBy(F.upper("folder").alias("source")).agg(F.max("file_ts").alias("last_event_at"),
                                                                       F.max("ingested_at").alias("last_loaded_at"))
                         .withColumn("location_id", F.lit(0)))
        if not parts:
            return
        actual = parts[0].select("source", "location_id", "last_event_at", "last_loaded_at")
        for p in parts[1:]:
            actual = actual.unionByName(p.select("source", "location_id", "last_event_at", "last_loaded_at"))
        actual = actual.cache()
        overall = (actual.where(F.col("location_id") != 0).groupBy("source")
                   .agg(F.max("last_event_at").alias("last_event_at"), F.max("last_loaded_at").alias("last_loaded_at"))
                   .withColumn("location_id", F.lit(0)))
        rows = actual.unionByName(overall.select(actual.columns))
        if self.lake.exists("silver", "location"):   # selling locations with no data at all are delayed too
            loc = self.lake.read("silver", "location")
            expected = (loc.where("location_type = 'STORE'").select("location_id", F.lit("POS_SALES").alias("source"))
                        .unionByName(loc.where("location_type = 'ONLINE'").select("location_id", F.lit("ONLINE_SALES").alias("source")))
                        .unionByName(loc.select("location_id", F.lit("STOCK").alias("source")))
                        .unionByName(loc.where("location_type <> 'DC'").select("location_id", F.lit("TRAFFIC").alias("source"))))
            rows = rows.join(expected, ["source", "location_id"], "full")
        rows = rows.dropDuplicates(["source", "location_id"])
        is_batch = F.col("source").isin(*freshness.BATCH_SOURCES)
        ref = F.when(is_batch, F.col("last_loaded_at")).otherwise(F.col("last_event_at"))
        delay = F.floor((F.unix_timestamp(F.current_timestamp()) - F.unix_timestamp(ref)) / 60).cast("int")
        limit = F.when(is_batch, F.lit(freshness.BATCH_LIMIT_MINUTES)).otherwise(F.lit(freshness.STREAM_LIMIT_MINUTES))
        df = (rows.withColumn("delay_minutes", F.greatest(F.lit(0), delay))
              .withColumn("is_delayed", F.col("delay_minutes").isNull() | (F.col("delay_minutes") > limit))
              .select("source", F.col("location_id").cast("int").alias("location_id"), "last_event_at", "last_loaded_at",
                      "delay_minutes", "is_delayed"))
        self.sql.upsert(df, "ops.data_freshness", "data_freshness", ["source", "location_id"])
        actual.unpersist()
