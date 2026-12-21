"""Publishing to Azure SQL (local: SQL Server): JDBC bulk writes to load.* tables, then publish procedures.

Spark JDBC cannot MERGE, so every publish is: overwrite (truncate) a load table, then call one of the
procedures from db/init/10_pipeline_load.sql inside the database.
"""
from __future__ import annotations

import logging
import time
from typing import Any, Sequence

from pyspark.sql import DataFrame, SparkSession

from .config import Settings

log = logging.getLogger(__name__)


class SqlServer:
    def __init__(self, spark: SparkSession, s: Settings) -> None:
        self.spark = spark
        self.s = s

    # ------------------------------------------------------------------ JDBC data frames
    def _writer(self, df: DataFrame, table: str):
        return (df.write.format("jdbc")
                .option("url", self.s.jdbc_url)
                .option("dbtable", table)
                .option("user", self.s.db_user)
                .option("password", self.s.db_password)
                .option("batchsize", "5000")
                .option("isolationLevel", "READ_COMMITTED"))

    def write_load(self, df: DataFrame, load_table: str) -> None:
        """Replace the contents of load.<load_table> (TRUNCATE keeps the table definition)."""
        self._writer(df, f"load.{load_table}").option("truncate", "true").mode("overwrite").save()

    def append(self, df: DataFrame, table: str) -> None:
        self._writer(df, table).mode("append").save()

    def read(self, query: str) -> DataFrame:
        return (self.spark.read.format("jdbc")
                .option("url", self.s.jdbc_url)
                .option("query", query)
                .option("user", self.s.db_user)
                .option("password", self.s.db_password)
                .load())

    # ------------------------------------------------------------------ statements via the JVM driver
    def execute(self, sql: str, params: Sequence[Any] = ()) -> None:
        jvm = self.spark.sparkContext._jvm  # noqa: SLF001 - documented py4j access
        conn = jvm.java.sql.DriverManager.getConnection(self.s.jdbc_url, self.s.db_user, self.s.db_password)
        try:
            stmt = conn.prepareStatement(sql)
            stmt.setQueryTimeout(600)
            for i, p in enumerate(params, start=1):
                if p is None:
                    stmt.setNull(i, jvm.java.sql.Types.NVARCHAR)
                elif isinstance(p, bool):
                    stmt.setBoolean(i, p)
                elif isinstance(p, int):
                    stmt.setLong(i, p)
                else:
                    stmt.setString(i, str(p))
            stmt.execute()
            stmt.close()
        finally:
            conn.close()

    def wait_ready(self, timeout_seconds: int = 600) -> None:
        deadline = time.time() + timeout_seconds
        while True:
            try:
                self.execute("SELECT 1 FROM load.stock_alert_change WHERE 1 = 0")
                log.info("SQL Server is ready")
                return
            except Exception as exc:  # noqa: BLE001 - keep waiting while db-init runs
                if time.time() > deadline:
                    raise
                log.info("waiting for SQL Server: %s", str(exc).splitlines()[0][:200])
                time.sleep(10)

    # ------------------------------------------------------------------ publish patterns
    def replace(self, df: DataFrame, target: str, load_table: str) -> None:
        """Replace a whole table atomically: target is 'schema.table'."""
        schema, table = target.split(".")
        self.write_load(df, load_table)
        self.execute("EXEC load.usp_replace @target_schema = ?, @target_table = ?, @source_table = ?",
                     [schema, table, load_table])

    def upsert(self, df: DataFrame, target: str, load_table: str, keys: Sequence[str],
               matched_condition: str | None = None) -> None:
        schema, table = target.split(".")
        self.write_load(df, load_table)
        self.execute("EXEC load.usp_upsert @target_schema = ?, @target_table = ?, @source_table = ?, "
                     "@key_columns = ?, @matched_condition = ?",
                     [schema, table, load_table, ",".join(keys), matched_condition])

    def append_new(self, df: DataFrame, target: str, load_table: str, keys: Sequence[str]) -> None:
        schema, table = target.split(".")
        self.write_load(df, load_table)
        self.execute("EXEC load.usp_append_new @target_schema = ?, @target_table = ?, @source_table = ?, @key_columns = ?",
                     [schema, table, load_table, ",".join(keys)])
