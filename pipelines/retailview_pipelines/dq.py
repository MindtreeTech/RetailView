"""Data quality checks (design section 6) written to ops.dq_result.

Production runs these as Great Expectations suites; locally the same checks and thresholds (rules.quality)
run in Spark so the local stack needs no extra service.

| Check                 | Example                                   | On failure                     |
|-----------------------|-------------------------------------------|--------------------------------|
| sales_vs_pos_eod      | Store totals match POS end-of-day totals  | Flag store and investigate     |
| stock_reconciliation  | Movements reconcile to stock counts       | Mark stock as low confidence   |
| valid_product         | Every sale has a valid product            | Use Unknown and report         |
| consent               | Marketing data has current consent        | Exclude the record             |
| freshness             | Stores send events within limits          | Show a delay warning           |
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone

from pyspark.sql import SparkSession, Window
from pyspark.sql import functions as F
from pyspark.sql.types import IntegerType, StringType, StructField, StructType, TimestampType

from .gold import utc_today
from .lake import Lake
from .rules import quality
from .silver_batch import UNKNOWN_PRODUCT
from .sqlserver import SqlServer

log = logging.getLogger(__name__)

RESULT_SCHEMA = StructType([
    StructField("run_id", StringType()), StructField("check_name", StringType()), StructField("entity", StringType()),
    StructField("status", StringType()), StructField("failed_count", IntegerType()), StructField("details", StringType()),
    StructField("checked_at", TimestampType()),
])


class DataQuality:
    def __init__(self, spark: SparkSession, lake: Lake, sql: SqlServer) -> None:
        self.spark, self.lake, self.sql = spark, lake, sql

    def run(self) -> None:
        self.run_id = uuid.uuid4().hex[:12]
        self.now = datetime.now(timezone.utc)
        self.rows: list[tuple] = []
        for check in (self.sales_vs_pos_eod, self.valid_product, self.stock_reconciliation, self.consent, self.freshness):
            try:
                check()
            except Exception:  # noqa: BLE001 - one failing check must not stop the others
                log.exception("DQ check %s failed to run", check.__name__)
        if self.rows:
            self.sql.append(self.spark.createDataFrame(self.rows, RESULT_SCHEMA), "ops.dq_result")
        log.info("DQ run %s: %d results, %d not passing", self.run_id, len(self.rows),
                 sum(1 for r in self.rows if r[3] != quality.PASS))

    def _add(self, check: str, entity: str, status: str, failed: int, details: str) -> None:
        self.rows.append((self.run_id, check, entity, status, int(failed), details[:1000], self.now))

    def sales_vs_pos_eod(self) -> None:
        if not (self.lake.exists("silver", "pos_eod") and self.lake.exists("gold", "location_hourly")):
            return
        since = utc_today() - timedelta(days=7)
        pos = (self.lake.read("silver", "pos_eod").where(F.col("sales_date") >= F.lit(since))
               .groupBy("location_id", "sales_date").agg(F.sum("net_sales").alias("pos_total")))
        plat = (self.lake.read("gold", "location_hourly").where(F.col("sales_date") >= F.lit(since))
                .groupBy("location_id", "sales_date").agg(F.sum("net_sales").alias("platform_total")))
        latest = (pos.join(plat, ["location_id", "sales_date"])
                  .withColumn("_max", F.max("sales_date").over(Window.partitionBy("location_id")))
                  .where(F.col("sales_date") == F.col("_max")).collect())
        for r in latest:
            status = quality.eod_reconciliation_status(float(r["platform_total"]), float(r["pos_total"]))
            self._add("sales_vs_pos_eod", f"location:{r['location_id']}", status, 0 if status == quality.PASS else 1,
                      f"{r['sales_date']}: RetailView {float(r['platform_total']):.2f} vs POS {float(r['pos_total']):.2f}")

    def valid_product(self) -> None:
        if not self.lake.exists("silver", "sales_lines"):
            return
        bad = (self.lake.read("silver", "sales_lines").where(F.col("sales_date") == F.lit(utc_today()))
               .where(F.col("product_id") == UNKNOWN_PRODUCT))
        n = bad.count()
        codes = [r[0] for r in bad.select("raw_product_id").distinct().limit(10).collect()]
        self._add("valid_product", "sales_line", quality.count_status(n), n,
                  "Lines mapped to Unknown product today" + (f"; codes: {', '.join(map(str, codes))}" if codes else ""))

    def stock_reconciliation(self) -> None:
        if not self.lake.exists("silver", "stock_state"):
            return
        by_loc = (self.lake.read("silver", "stock_state").where("low_confidence")
                  .groupBy("location_id").agg(F.count("*").alias("n")).collect())
        total = sum(r["n"] for r in by_loc)
        self._add("stock_reconciliation", "all", quality.count_status(total), total,
                  f"{total} product/locations marked low confidence after counts")
        for r in by_loc:
            self._add("stock_reconciliation", f"location:{r['location_id']}", quality.WARN, r["n"],
                      "Movements do not reconcile to the latest count")

    def consent(self) -> None:
        if not self.lake.exists("silver", "customer"):
            return
        raw_cols = {"email", "phone", "first_name", "last_name"} & set(self.lake.read("silver", "customer").columns)
        self._add("consent", "silver.customer", quality.FAIL if raw_cols else quality.PASS, len(raw_cols),
                  "Raw identifiers present: " + ", ".join(sorted(raw_cols)) if raw_cols else "Only tokens and hashes stored")
        published = self.sql.read("SELECT customer_token FROM stage.customer_token WHERE consent_marketing = 1")
        silver = self.lake.read("silver", "customer").select("customer_token", "consent_marketing")
        n = (published.join(silver, "customer_token", "left")
             .where(~F.coalesce(F.col("consent_marketing"), F.lit(False))).count())
        self._add("consent", "stage.customer_token", quality.count_status(n, quality.FAIL), n,
                  "Marketing-consented tokens without current consent (excluded at next publish)")

    def freshness(self) -> None:
        rows = self.sql.read("SELECT source, SUM(CAST(is_delayed AS INT)) AS delayed, COUNT(*) AS total "
                             "FROM ops.data_freshness WHERE location_id <> 0 OR source IN ('ERP','CRM','SUPPLIER') "
                             "GROUP BY source").collect()
        for r in rows:
            n = int(r["delayed"] or 0)
            self._add("freshness", f"source:{r['source']}", quality.count_status(n), n,
                      f"{n} of {r['total']} locations outside the freshness limit")
