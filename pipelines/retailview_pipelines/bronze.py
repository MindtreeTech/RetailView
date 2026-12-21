"""Bronze: raw events and files, append-only and replayable, with load metadata.

Streams: Kafka topics -> Delta (Structured Streaming, checkpointed).
Files:   landing folders -> Delta, tracked in bronze/_ingested_files (Auto Loader does this on Databricks).
Bronze can hold personal data (CRM files, online e-mail); access is restricted to the pipeline identity.
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass

from pyspark.sql import DataFrame, SparkSession
from pyspark.sql import functions as F
from pyspark.sql.streaming import StreamingQuery
from pyspark.sql.types import IntegerType, StringType, StructField, StructType, TimestampType

from .config import Settings
from .lake import Lake
from .schemas import SALES_EVENT, STOCK_MOVEMENT, STORE_TRAFFIC, with_meta

log = logging.getLogger(__name__)

EVENT_TABLES = {  # topic -> (bronze table, schema)
    "pos-sales": ("sales_events", SALES_EVENT),
    "stock-movements": ("stock_movements", STOCK_MOVEMENT),
    "store-traffic": ("store_traffic", STORE_TRAFFIC),
}


@dataclass(frozen=True)
class FileFeed:
    folder: str
    prefix: str
    table: str
    fmt: str = "csv"


FILE_FEEDS = [
    FileFeed("erp", "locations_", "erp_locations"),
    FileFeed("erp", "suppliers_", "erp_suppliers"),
    FileFeed("erp", "products_", "erp_products"),
    FileFeed("erp", "ranging_", "erp_ranging"),
    FileFeed("erp", "purchase_orders_", "erp_purchase_orders"),
    FileFeed("erp", "promotions_", "erp_promotions"),
    FileFeed("crm", "customers_", "crm_customers"),
    FileFeed("crm", "consent_", "crm_consent"),
    FileFeed("crm", "loyalty_history_", "crm_loyalty_history"),
    FileFeed("pos_eod", "eod_", "pos_eod"),
    FileFeed("supplier", "deliveries_", "supplier_deliveries"),
    FileFeed("pos_files", "transactions_", "sales_events", "jsonl"),
]
FEED_SOURCE = {"erp": "ERP", "crm": "CRM", "supplier": "SUPPLIER", "pos_eod": "POS_EOD", "pos_files": "POS_FILES"}

INGESTED_SCHEMA = StructType([
    StructField("file_name", StringType()), StructField("folder", StringType()), StructField("table", StringType()),
    StructField("rows", IntegerType()), StructField("file_ts", TimestampType()), StructField("ingested_at", TimestampType()),
])

# File name timestamp: YYYYMMDDTHHMMSS with optional milliseconds (and an optional collision suffix).
FILE_TS_REGEX = r"(\d{8}T\d{6})(\d{3})?"


def file_ts_col(col: str = "_file_name") -> F.Column:
    base = F.regexp_extract(F.col(col), FILE_TS_REGEX, 1)
    ms = F.regexp_extract(F.col(col), FILE_TS_REGEX, 2)
    return F.to_timestamp(F.concat(base, F.when(ms == "", F.lit("000")).otherwise(ms)), "yyyyMMdd'T'HHmmssSSS")


def ensure_event_tables(lake: Lake) -> None:
    for table, schema in EVENT_TABLES.values():
        lake.ensure("bronze", table, with_meta(schema))


def _kafka_reader(spark: SparkSession, s: Settings, topic: str) -> DataFrame:
    r = (spark.readStream.format("kafka")
         .option("kafka.bootstrap.servers", s.kafka_bootstrap)
         .option("subscribe", topic)
         .option("startingOffsets", "earliest")
         .option("failOnDataLoss", "false")
         .option("maxOffsetsPerTrigger", "200000"))
    if s.kafka_sasl_jaas:   # Event Hubs
        r = (r.option("kafka.security.protocol", "SASL_SSL")
             .option("kafka.sasl.mechanism", "PLAIN")
             .option("kafka.sasl.jaas.config", s.kafka_sasl_jaas))
    return r.load()


def start_kafka_stream(spark: SparkSession, s: Settings, lake: Lake, topic: str) -> StreamingQuery:
    table, schema = EVENT_TABLES[topic]
    parsed = _kafka_reader(spark, s, topic).select(
        F.from_json(F.col("value").cast("string"), schema).alias("e"),
        F.col("value").cast("string").alias("value"),
        F.col("partition").alias("_kafka_partition"),
        F.col("offset").alias("_kafka_offset"),
    )
    out = parsed.select(
        *[F.col(f"e.{f.name}").alias(f.name) for f in schema.fields],
        F.lit("kafka").alias("_ingest_source"),
        F.col("_kafka_partition"),
        F.col("_kafka_offset"),
        F.lit(None).cast("string").alias("_file_name"),
        F.when(F.col("e.event_id").isNull(), F.col("value")).alias("_raw"),
        F.current_timestamp().alias("_ingested_at"),
    )
    q = (out.writeStream.format("delta")
         .queryName(f"bronze_{table}")
         .outputMode("append")
         .option("checkpointLocation", s.checkpoint(f"bronze_{table}"))
         .trigger(processingTime="10 seconds")
         .start(lake.path("bronze", table)))
    log.info("started stream %s -> bronze/%s", topic, table)
    return q


def _list_new_files(s: Settings, already: set[str]) -> dict[FileFeed, list[str]]:
    found: dict[FileFeed, list[str]] = {}
    for feed in FILE_FEEDS:
        folder = os.path.join(s.landing_dir, feed.folder)
        if not os.path.isdir(folder):
            continue
        ext = ".jsonl" if feed.fmt == "jsonl" else ".csv"
        names = sorted(n for n in os.listdir(folder) if n.startswith(feed.prefix) and n.endswith(ext))
        new = [os.path.join(folder, n) for n in names if os.path.join(folder, n) not in already]
        if new:
            found[feed] = new
    return found


def ingest_landing_files(spark: SparkSession, s: Settings, lake: Lake) -> dict[str, int]:
    """Load new landing files into Bronze. Returns {bronze table: files loaded}."""
    lake.ensure("bronze", "_ingested_files", INGESTED_SCHEMA)
    tracked = {r["file_name"] for r in lake.read("bronze", "_ingested_files").select("file_name").collect()}
    loaded: dict[str, int] = {}
    for feed, files in _list_new_files(s, tracked).items():
        if feed.fmt == "jsonl":
            df = (spark.read.schema(SALES_EVENT).json(files)
                  .withColumn("_file_name", F.col("_metadata.file_path")))
            df = df.select(*[f.name for f in SALES_EVENT.fields],
                           F.lit("file").alias("_ingest_source"),
                           F.lit(None).cast("int").alias("_kafka_partition"),
                           F.lit(None).cast("long").alias("_kafka_offset"),
                           F.regexp_replace("_file_name", "^file:(//)?", "").alias("_file_name"),
                           F.lit(None).cast("string").alias("_raw"),
                           F.current_timestamp().alias("_ingested_at"))
            lake.append(df, "bronze", feed.table)
        else:
            df = (spark.read.option("header", "true").option("inferSchema", "false").option("multiLine", "false")
                  .csv(files)
                  .withColumn("_file_name", F.regexp_replace(F.col("_metadata.file_path"), "^file:(//)?", ""))
                  .withColumn("_file_ts", file_ts_col())
                  .withColumn("_ingested_at", F.current_timestamp()))
            (df.write.format("delta").mode("append").option("mergeSchema", "true")
             .save(lake.path("bronze", feed.table)))
        counts = {r["_file_name"]: r["n"] for r in df.groupBy("_file_name").agg(F.count("*").alias("n")).collect()}
        rows = [(f, feed.folder, feed.table, int(counts.get(f, 0)), None, None) for f in files]
        tracked_df = (spark.createDataFrame(rows, INGESTED_SCHEMA)
                      .withColumn("file_ts", file_ts_col("file_name"))
                      .withColumn("ingested_at", F.current_timestamp()))
        lake.append(tracked_df, "bronze", "_ingested_files")
        loaded[feed.table] = loaded.get(feed.table, 0) + len(files)
        log.info("ingested %d file(s) into bronze/%s", len(files), feed.table)
    return loaded
