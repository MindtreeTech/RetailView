"""Silver streaming: dedupe and conform events, keep stock state, and drive Gold publishing per micro-batch.

Every micro-batch handler is idempotent, so a batch replayed after a failure gives the same result:
- sales lines: MERGE by (event_id, line_no); a newer event_time for the same event wins
- stock state: MERGE guarded by last_batch_id (a replayed batch changes nothing)
- stock movements / traffic: insert-only MERGE by event_id
"""
from __future__ import annotations

import logging
import os
from typing import Callable

from delta.tables import DeltaTable
from pyspark.sql import DataFrame, SparkSession, Window
from pyspark.sql import functions as F
from pyspark.sql.streaming import StreamingQuery
from pyspark.sql.types import (BooleanType, IntegerType, LongType, StringType, StructField, StructType, TimestampType)

from .config import Settings
from .gold import Gold
from .lake import Lake
from .rules.stock import VARIANCE_ABS, VARIANCE_REL
from .silver_batch import UNKNOWN_PRODUCT, HashUdfs

log = logging.getLogger(__name__)
STOCK_KEYS = ["product_id", "location_id"]

STOCK_STATE_SCHEMA = StructType([
    StructField("product_id", StringType()), StructField("location_id", IntegerType()),
    StructField("on_hand", LongType()), StructField("last_count_at", TimestampType()),
    StructField("low_confidence", BooleanType()), StructField("last_movement_at", TimestampType()),
    StructField("last_batch_id", LongType()),
])


class SilverStreams:
    def __init__(self, spark: SparkSession, s: Settings, lake: Lake, gold: Gold) -> None:
        self.spark, self.s, self.lake, self.gold = spark, s, lake, gold
        self.h = HashUdfs(s.tokenisation_key)

    # ------------------------------------------------------------------ start
    def prepare(self) -> None:
        self.lake.ensure("silver", "stock_state", STOCK_STATE_SCHEMA)
        if not os.path.exists(self.s.checkpoint("silver_stock")) and self.lake.read("silver", "stock_state").limit(1).count():
            # A new checkpoint restarts batch ids at 0: reset the replay guard.
            DeltaTable.forPath(self.spark, self.lake.path("silver", "stock_state")).update(set={"last_batch_id": F.lit(-1)})

    def starters(self) -> dict[str, Callable[[], StreamingQuery]]:
        """Query name -> function that starts it (used by the supervisor to restart failed queries)."""
        trigger = f"{self.s.stream_trigger_seconds} seconds"

        def start(name: str, table: str, watermark: str, handler, checkpoint: str) -> Callable[[], StreamingQuery]:
            return lambda: (self._source(table, watermark).writeStream.foreachBatch(handler).queryName(name)
                            .option("checkpointLocation", self.s.checkpoint(checkpoint))
                            .trigger(processingTime=trigger).start())

        return {
            "silver_gold_sales": start("silver_gold_sales", "sales_events", "2 hours", self._sales_batch, "silver_sales"),
            "silver_gold_stock": start("silver_gold_stock", "stock_movements", "1 hour", self._stock_batch, "silver_stock"),
            "silver_traffic": start("silver_traffic", "store_traffic", "1 hour", self._traffic_batch, "silver_traffic"),
        }

    def _source(self, table: str, watermark: str) -> DataFrame:
        return (self.spark.readStream.format("delta").load(self.lake.path("bronze", table))
                .where(F.col("event_id").isNotNull() & F.col("event_time").isNotNull())
                .withWatermark("event_time", watermark)
                .dropDuplicatesWithinWatermark(["event_id"]))

    # ------------------------------------------------------------------ sales
    def conform_sales(self, events: DataFrame) -> DataFrame:
        """Explode lines, attach the product version valid at event time (UNKNOWN when invalid), hash identifiers."""
        products = (self.lake.read("silver", "product_scd2")
                    .select(F.col("product_id").alias("p_product_id"), F.col("category").alias("p_category"),
                            F.col("unit_cost").alias("p_unit_cost"), "valid_from", "valid_to"))
        lines = events.select("event_id", "event_type", "event_time", "source", "location_id", "channel", "transaction_id",
                              "loyalty_id", "customer_email", "customer_phone", F.explode("lines").alias("l"))
        j = lines.join(F.broadcast(products),
                       (F.col("l.product_id") == F.col("p_product_id")) & (F.col("event_time") >= F.col("valid_from"))
                       & (F.col("event_time") < F.col("valid_to")), "left")
        out = j.select(
            "event_id", F.col("l.line_no").alias("line_no"), "transaction_id", "event_type", "event_time",
            F.to_date("event_time").alias("sales_date"), F.date_trunc("hour", "event_time").alias("sales_hour"),
            "source", "location_id", "channel",
            F.coalesce("p_product_id", F.lit(UNKNOWN_PRODUCT)).alias("product_id"),
            F.col("l.product_id").alias("raw_product_id"),
            F.coalesce("p_category", F.lit("Unknown")).alias("category"),
            F.col("l.quantity").cast("int").alias("quantity"),
            F.col("l.unit_price").cast("decimal(18,2)").alias("unit_price"),
            F.col("l.discount").cast("decimal(18,2)").alias("discount"),
            F.col("l.net_amount").cast("decimal(18,2)").alias("net_amount"),
            (F.col("l.quantity") * F.coalesce("p_unit_cost", F.lit(0))).cast("decimal(18,2)").alias("cost_amount"),
            F.col("l.promotion_id").alias("promotion_id"),
            "loyalty_id",
            F.when(F.col("customer_email").isNotNull(), self.h.email(F.col("customer_email"))).alias("email_hash"),
            F.when(F.col("customer_phone").isNotNull(), self.h.phone(F.col("customer_phone"))).alias("phone_hash"),
            F.current_timestamp().alias("_processed_at"))
        w = Window.partitionBy("event_id", "line_no").orderBy(F.col("event_time").desc())
        return out.withColumn("_rn", F.row_number().over(w)).where("_rn = 1").drop("_rn")

    def _sales_batch(self, df: DataFrame, batch_id: int) -> None:
        if df.isEmpty():
            return
        lines = self.conform_sales(df).cache()
        try:
            path = self.lake.path("silver", "sales_lines")
            if not self.lake.exists("silver", "sales_lines"):
                lines.write.format("delta").partitionBy("sales_date").save(path)
            else:
                min_date = lines.agg(F.min("sales_date")).first()[0]
                (DeltaTable.forPath(self.spark, path).alias("t")
                 .merge(lines.alias("s"),
                        f"t.sales_date >= date'{min_date.isoformat()}' - INTERVAL 1 DAY "
                        "AND t.event_id = s.event_id AND t.line_no = s.line_no")
                 .whenMatchedUpdateAll(condition="s.event_time > t.event_time")
                 .whenNotMatchedInsertAll()
                 .execute())
            self.gold.refresh_sales(lines.select("sales_hour", "sales_date"))
            log.info("sales batch %d: %d lines", batch_id, lines.count())
        finally:
            lines.unpersist()

    # ------------------------------------------------------------------ stock
    def _stock_batch(self, df: DataFrame, batch_id: int) -> None:
        if df.isEmpty():
            return
        b = (df.select("event_id", "event_time", "location_id", "product_id", "movement_type",
                       F.col("quantity").cast("long").alias("quantity"), "po_number", "reference")
             .withColumn("event_date", F.to_date("event_time"))
             .withColumn("_processed_at", F.current_timestamp())).cache()
        try:
            self._insert_new(b, "stock_movements")
            self.update_stock_state(b, batch_id)
            keys = b.select(*STOCK_KEYS).distinct()
            self.gold.publish_stock_positions(self.gold.stock_positions(keys), "stream")
            log.info("stock batch %d: %d movements", batch_id, b.count())
        finally:
            b.unpersist()

    def update_stock_state(self, b: DataFrame, batch_id: int) -> None:
        new_state = compute_stock_state(b, self.lake.read("silver", "stock_state"), batch_id)
        (DeltaTable.forPath(self.spark, self.lake.path("silver", "stock_state")).alias("t")
         .merge(new_state.alias("s"), "t.product_id = s.product_id AND t.location_id = s.location_id")
         .whenMatchedUpdateAll(condition=f"t.last_batch_id < {int(batch_id)}")
         .whenNotMatchedInsertAll()
         .execute())

    # ------------------------------------------------------------------ traffic
    def _traffic_batch(self, df: DataFrame, batch_id: int) -> None:
        if df.isEmpty():
            return
        t = (df.select("event_id", "event_time", "location_id", F.col("visitors").cast("int").alias("visitors"))
             .withColumn("event_date", F.to_date("event_time")).withColumn("_processed_at", F.current_timestamp()))
        self._insert_new(t, "store_traffic")

    def _insert_new(self, df: DataFrame, table: str) -> None:
        path = self.lake.path("silver", table)
        if not self.lake.exists("silver", table):
            df.write.format("delta").partitionBy("event_date").save(path)
            return
        min_date = df.agg(F.min("event_date")).first()[0]
        (DeltaTable.forPath(self.spark, path).alias("t")
         .merge(df.alias("s"), f"t.event_date >= date'{min_date.isoformat()}' AND t.event_id = s.event_id")
         .whenNotMatchedInsertAll().execute())


def compute_stock_state(b: DataFrame, current_state: DataFrame, batch_id: int) -> DataFrame:
    """Spark version of rules.stock.apply_batch for every product/location in a micro-batch."""
    w = Window.partitionBy(*STOCK_KEYS).orderBy(F.col("event_time").desc())
    latest_count = (b.where(F.col("movement_type") == "COUNT").withColumn("_rn", F.row_number().over(w))
                    .where("_rn = 1").select(*STOCK_KEYS, F.col("event_time").alias("c_time"), F.col("quantity").alias("c_qty")))
    state = current_state.select(
        *STOCK_KEYS, F.col("on_hand").alias("s_on_hand"), F.col("last_count_at").alias("s_last_count_at"),
        F.col("low_confidence").alias("s_low"), F.col("last_movement_at").alias("s_last_mv"))
    mv = (b.where(F.col("movement_type") != "COUNT").join(latest_count, STOCK_KEYS, "left")
          .join(state.select(*STOCK_KEYS, "s_last_count_at"), STOCK_KEYS, "left")
          .where(F.col("s_last_count_at").isNull() | (F.col("event_time") > F.col("s_last_count_at"))))
    before = F.col("c_time").isNotNull() & (F.col("event_time") <= F.col("c_time"))
    agg = mv.groupBy(*STOCK_KEYS).agg(
        F.sum(F.when(before, F.col("quantity")).otherwise(0)).alias("pre"),
        F.sum(F.when(~before, F.col("quantity")).otherwise(0)).alias("post"))
    last_mv = b.groupBy(*STOCK_KEYS).agg(F.max("event_time").alias("b_last_mv"))
    x = (b.select(*STOCK_KEYS).distinct().join(latest_count, STOCK_KEYS, "left").join(agg, STOCK_KEYS, "left")
         .join(state, STOCK_KEYS, "left").join(last_mv, STOCK_KEYS, "left")
         .withColumn("pre", F.coalesce("pre", F.lit(0))).withColumn("post", F.coalesce("post", F.lit(0))))
    new_count = F.col("c_time").isNotNull() & (F.col("s_last_count_at").isNull() | (F.col("c_time") > F.col("s_last_count_at")))
    expected = F.col("s_on_hand") + F.col("pre")
    variance_low = F.when(expected.isNull(), F.lit(False)).otherwise(
        F.abs(F.col("c_qty") - expected) > F.greatest(F.lit(float(VARIANCE_ABS)), F.lit(VARIANCE_REL) * F.abs(expected)))
    new_state = x.select(
        *STOCK_KEYS,
        F.when(new_count, F.col("c_qty") + F.col("post"))
         .otherwise(F.coalesce("s_on_hand", F.lit(0)) + F.col("pre") + F.col("post")).cast("long").alias("on_hand"),
        F.when(new_count, F.col("c_time")).otherwise(F.col("s_last_count_at")).alias("last_count_at"),
        F.when(new_count, variance_low).otherwise(F.coalesce("s_low", F.lit(False))).alias("low_confidence"),
        F.greatest("s_last_mv", "b_last_mv").alias("last_movement_at"),
        F.lit(batch_id).cast("long").alias("last_batch_id"))
    return new_state
