"""Delta Lake helpers: path-based tables (Unity Catalog tables in production) and a small watermark store."""
from __future__ import annotations

from datetime import datetime, timezone

from delta.tables import DeltaTable
from pyspark.sql import DataFrame, SparkSession
from pyspark.sql import functions as F
from pyspark.sql.types import StringType, StructField, StructType, TimestampType

from .config import Settings


class Lake:
    def __init__(self, spark: SparkSession, s: Settings) -> None:
        self.spark = spark
        self.s = s

    def path(self, layer: str, name: str) -> str:
        return self.s.path(layer, name)

    def exists(self, layer: str, name: str) -> bool:
        return DeltaTable.isDeltaTable(self.spark, self.path(layer, name))

    def read(self, layer: str, name: str) -> DataFrame:
        return self.spark.read.format("delta").load(self.path(layer, name))

    def read_or_empty(self, layer: str, name: str, schema: StructType) -> DataFrame:
        if self.exists(layer, name):
            return self.read(layer, name)
        return self.spark.createDataFrame([], schema)

    def ensure(self, layer: str, name: str, schema: StructType, partition_by: list[str] | None = None) -> None:
        if not self.exists(layer, name):
            w = self.spark.createDataFrame([], schema).write.format("delta").mode("overwrite")
            if partition_by:
                w = w.partitionBy(*partition_by)
            w.save(self.path(layer, name))

    def overwrite(self, df: DataFrame, layer: str, name: str, partition_by: list[str] | None = None) -> None:
        w = df.write.format("delta").mode("overwrite").option("overwriteSchema", "true")
        if partition_by:
            w = w.partitionBy(*partition_by)
        w.save(self.path(layer, name))

    def replace_where(self, df: DataFrame, layer: str, name: str, condition: str, partition_by: list[str]) -> None:
        if not self.exists(layer, name):
            df.write.format("delta").partitionBy(*partition_by).save(self.path(layer, name))
            return
        df.write.format("delta").mode("overwrite").option("replaceWhere", condition).save(self.path(layer, name))

    def append(self, df: DataFrame, layer: str, name: str, partition_by: list[str] | None = None) -> None:
        w = df.write.format("delta").mode("append")
        if partition_by and not self.exists(layer, name):
            w = w.partitionBy(*partition_by)
        w.save(self.path(layer, name))

    def merge_replace(self, df: DataFrame, layer: str, name: str, keys: list[str],
                      partition_by: list[str] | None = None) -> None:
        """Upsert rows by key (insert new keys, overwrite existing ones)."""
        if not self.exists(layer, name):
            self.append(df, layer, name, partition_by)
            return
        cond = " AND ".join(f"t.`{k}` = s.`{k}`" for k in keys)
        (DeltaTable.forPath(self.spark, self.path(layer, name)).alias("t")
         .merge(df.alias("s"), cond).whenMatchedUpdateAll().whenNotMatchedInsertAll().execute())

    # ------------------------------------------------------------------ watermarks
    _WM_SCHEMA = StructType([StructField("name", StringType()), StructField("value", StringType()),
                             StructField("updated_at", TimestampType())])

    def get_watermark(self, name: str) -> str | None:
        if not self.exists("_control", "watermarks"):
            return None
        rows = self.read("_control", "watermarks").where(F.col("name") == name).select("value").collect()
        return rows[0]["value"] if rows else None

    def set_watermark(self, name: str, value: str) -> None:
        df = self.spark.createDataFrame([(name, value, datetime.now(timezone.utc))], self._WM_SCHEMA)
        self.merge_replace(df, "_control", "watermarks", ["name"])
