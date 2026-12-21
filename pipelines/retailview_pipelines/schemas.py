"""Event schemas (docs/CONTRACT.md section 5)."""
from pyspark.sql.types import (ArrayType, DoubleType, IntegerType, LongType, StringType, StructField, StructType,
                               TimestampType)

SALES_LINE = StructType([
    StructField("line_no", IntegerType()),
    StructField("product_id", StringType()),
    StructField("quantity", IntegerType()),
    StructField("unit_price", DoubleType()),
    StructField("discount", DoubleType()),
    StructField("net_amount", DoubleType()),
    StructField("promotion_id", StringType()),
])

SALES_EVENT = StructType([
    StructField("event_id", StringType()),
    StructField("event_type", StringType()),
    StructField("event_time", TimestampType()),
    StructField("source", StringType()),
    StructField("location_id", IntegerType()),
    StructField("channel", StringType()),
    StructField("register_id", StringType()),
    StructField("transaction_id", StringType()),
    StructField("loyalty_id", StringType()),
    StructField("customer_email", StringType()),
    StructField("customer_phone", StringType()),
    StructField("lines", ArrayType(SALES_LINE)),
])

STOCK_MOVEMENT = StructType([
    StructField("event_id", StringType()),
    StructField("event_time", TimestampType()),
    StructField("location_id", IntegerType()),
    StructField("product_id", StringType()),
    StructField("movement_type", StringType()),
    StructField("quantity", IntegerType()),
    StructField("po_number", StringType()),
    StructField("reference", StringType()),
])

STORE_TRAFFIC = StructType([
    StructField("event_id", StringType()),
    StructField("event_time", TimestampType()),
    StructField("location_id", IntegerType()),
    StructField("visitors", IntegerType()),
])

# Bronze metadata columns appended to every event table.
BRONZE_META = StructType([
    StructField("_ingest_source", StringType()),      # kafka | file
    StructField("_kafka_partition", IntegerType()),
    StructField("_kafka_offset", LongType()),
    StructField("_file_name", StringType()),
    StructField("_raw", StringType()),                # original payload when it could not be parsed
    StructField("_ingested_at", TimestampType()),
])


def with_meta(schema: StructType) -> StructType:
    return StructType(schema.fields + BRONZE_META.fields)
