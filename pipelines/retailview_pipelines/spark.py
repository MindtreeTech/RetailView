"""Spark session with Delta Lake, the Kafka connector and the SQL Server JDBC driver.

Jars are downloaded at image build time (scripts/fetch_jars.py) so the container needs no network at run time.
On Databricks the cluster provides Delta and Kafka; only the JDBC driver is attached as a library.
"""
from __future__ import annotations

import glob
import os

from pyspark.sql import SparkSession

from .config import Settings

PACKAGES = [
    "io.delta:delta-spark_2.13:4.0.1",
    "org.apache.spark:spark-sql-kafka-0-10_2.13:4.0.1",
    "com.microsoft.sqlserver:mssql-jdbc:12.10.1.jre11",
]


def on_databricks() -> bool:
    return "DATABRICKS_RUNTIME_VERSION" in os.environ


def build_session(s: Settings, app_name: str = "retailview-pipelines") -> SparkSession:
    if on_databricks():
        # The job cluster owns the session: Delta, Kafka and the SQL Server JDBC driver ship with the
        # Databricks Runtime, and cluster-level settings come from the bundle (pipelines/databricks.yml).
        spark = SparkSession.builder.getOrCreate()
        spark.conf.set("spark.sql.session.timeZone", "UTC")
        spark.conf.set("spark.scheduler.mode", "FAIR")
        return spark
    jars = sorted(glob.glob(os.path.join(s.jars_dir, "*.jar")))
    builder = (
        SparkSession.builder.appName(app_name)
        .master(os.environ.get("SPARK_MASTER", "local[*]"))
        .config("spark.sql.extensions", "io.delta.sql.DeltaSparkSessionExtension")
        .config("spark.sql.catalog.spark_catalog", "org.apache.spark.sql.delta.catalog.DeltaCatalog")
        .config("spark.sql.session.timeZone", "UTC")
        .config("spark.sql.shuffle.partitions", os.environ.get("SPARK_SHUFFLE_PARTITIONS", "8"))
        .config("spark.driver.memory", s.driver_memory)
        .config("spark.scheduler.mode", "FAIR")
        .config("spark.ui.port", "4040")
        .config("spark.sql.streaming.stateStore.providerClass",
                "org.apache.spark.sql.execution.streaming.state.RocksDBStateStoreProvider")
        .config("spark.databricks.delta.autoCompact.enabled", "true")
        .config("spark.databricks.delta.optimizeWrite.enabled", "true")
        .config("spark.databricks.delta.schema.autoMerge.enabled", "false")
        .config("spark.sql.adaptive.enabled", "true")
    )
    if jars:
        mssql = [j for j in jars if "mssql-jdbc" in os.path.basename(j)]
        others = [j for j in jars if j not in mssql]
        builder = builder.config("spark.jars", ",".join(others))
        # On the driver's system classpath so java.sql.DriverManager can find it for stored-procedure calls.
        builder = builder.config("spark.driver.extraClassPath", ":".join(mssql))
    else:  # developer machine: resolve from Maven
        builder = builder.config("spark.jars.packages", ",".join(PACKAGES))
    spark = builder.getOrCreate()
    spark.sparkContext.setLogLevel(os.environ.get("SPARK_LOG_LEVEL", "WARN"))
    return spark
