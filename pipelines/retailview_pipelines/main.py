"""Pipeline driver: streaming queries plus a batch loop in one Spark application.

Streaming (always on):  Kafka -> Bronze; Bronze -> Silver -> Gold -> ops read models (sales < 5 min, stock < 15 min).
Batch (every BATCH_INTERVAL_SECONDS): landing files -> Bronze -> Silver master data -> ops/stage reference data,
POS end-of-day history, 28-day sales rates, full stock positions, stock alerts, supplier scorecard, freshness,
stage increments for dbt; DQ every DQ_INTERVAL_SECONDS.

On Databricks the same functions run as separate Jobs (streaming job + scheduled batch job).
"""
from __future__ import annotations

import logging
import sys
import time
from typing import Callable

from pyspark.sql.streaming import StreamingQuery

from .alerts_job import run_alert_job
from .bronze import EVENT_TABLES, ensure_event_tables, ingest_landing_files, start_kafka_stream
from .config import Settings
from .dq import DataQuality
from .gold import Gold
from .lake import Lake
from .publish import Publisher
from .silver_batch import SilverBatch
from .silver_stream import SilverStreams
from .spark import build_session
from .sqlserver import SqlServer

log = logging.getLogger("retailview_pipelines")


class Supervisor:
    """Keeps streaming queries running; restarts a failed query with back-off (it resumes from its checkpoint)."""

    def __init__(self) -> None:
        self.starters: dict[str, Callable[[], StreamingQuery]] = {}
        self.queries: dict[str, StreamingQuery] = {}
        self.next_retry: dict[str, float] = {}
        self.failures: dict[str, int] = {}

    def add(self, name: str, starter: Callable[[], StreamingQuery]) -> None:
        self.starters[name] = starter
        self._start(name)

    def _start(self, name: str) -> None:
        try:
            self.queries[name] = self.starters[name]()
            log.info("stream %s running", name)
        except Exception:  # noqa: BLE001
            log.exception("could not start stream %s", name)
            self._schedule_retry(name)

    def _schedule_retry(self, name: str) -> None:
        self.failures[name] = self.failures.get(name, 0) + 1
        self.next_retry[name] = time.time() + min(300, 15 * 2 ** min(self.failures[name], 4))

    def check(self) -> None:
        for name in self.starters:
            q = self.queries.get(name)
            if q is not None and q.isActive:
                if q.lastProgress and q.lastProgress.get("numInputRows", 0):
                    self.failures[name] = 0
                continue
            if q is not None and name not in self.next_retry:
                log.error("stream %s stopped: %s", name, q.exception())
                self.queries.pop(name)
                self._schedule_retry(name)
            if time.time() >= self.next_retry.get(name, 0):
                self.next_retry.pop(name, None)
                self._start(name)


def step(name: str, fn: Callable[[], object]) -> None:
    started = time.time()
    try:
        fn()
        log.info("step %s done in %.1fs", name, time.time() - started)
    except Exception:  # noqa: BLE001 - one failing step must not stop the loop
        log.exception("step %s failed", name)


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s", stream=sys.stdout)
    for noisy in ("py4j", "pyspark"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    s = Settings.from_env()
    if not s.tokenisation_key:
        log.error("TOKENISATION_KEY is required")
        return 2

    spark = build_session(s)
    lake, sql = Lake(spark, s), SqlServer(spark, s)
    sql.wait_ready()
    gold = Gold(spark, s, lake, sql)
    silver = SilverBatch(spark, s, lake)
    publisher = Publisher(spark, lake, sql, gold, s.tokenisation_key)
    dq = DataQuality(spark, lake, sql)
    streams = SilverStreams(spark, s, lake, gold)

    ensure_event_tables(lake)
    sup = Supervisor()
    for topic, (table, _) in EVENT_TABLES.items():
        sup.add(f"bronze_{table}", lambda t=topic: start_kafka_stream(spark, s, lake, t))

    first_run, silver_started = True, False
    last_dq = last_snapshot = last_optimize = 0.0
    while True:
        cycle = time.time()
        changed: dict[str, int] = {}
        step("ingest landing files", lambda: changed.update(ingest_landing_files(spark, s, lake)))
        rebuilt: set[str] = set()
        step("silver master data", lambda: rebuilt.update(silver.run(set(changed), first_run)))
        step("publish reference data", lambda: publisher.publish_reference(rebuilt))
        first_run = False

        if not silver_started:
            if lake.exists("silver", "product_scd2"):
                streams.prepare()
                for name, starter in streams.starters().items():
                    sup.add(name, starter)
                silver_started = True
            else:
                log.info("waiting for product master data before starting silver streams")
                sup.check()
                time.sleep(15)
                continue

        step("publish POS end-of-day history", gold.publish_eod)
        step("refresh product daily sales", gold.refresh_product_daily)
        step("refresh 28-day sales rates", gold.refresh_sales_rate)
        if lake.exists("silver", "stock_state"):
            positions = gold.stock_positions().cache()
            step("publish stock positions", lambda: gold.publish_stock_positions(positions, "batch"))
            if time.time() - last_snapshot >= s.stock_snapshot_interval_seconds:
                step("publish stock snapshot", lambda: publisher.publish_stock_snapshot(positions))
                last_snapshot = time.time()
            positions.unpersist()
        step("stock alert job", lambda: run_alert_job(spark, lake, gold, sql))
        step("supplier scorecard", gold.publish_supplier_summary)
        step("data freshness", gold.publish_freshness)
        step("stage sales increment", publisher.publish_sales_increment)
        step("purge hourly read model", lambda: sql.execute("EXEC load.usp_purge_sales_summary @keep_days = 8"))
        if time.time() - last_dq >= s.dq_interval_seconds:
            step("data quality", dq.run)
            last_dq = time.time()
        if time.time() - last_optimize >= 3600:
            for table in ("sales_lines", "stock_movements"):
                if lake.exists("silver", table):
                    step(f"optimize silver/{table}", lambda t=table: spark.sql(f"OPTIMIZE delta.`{lake.path('silver', t)}`"))
            last_optimize = time.time()

        sup.check()
        elapsed = time.time() - cycle
        log.info("batch cycle finished in %.0fs", elapsed)
        wait = max(10.0, s.batch_interval_seconds - elapsed)
        end = time.time() + wait
        while time.time() < end:
            time.sleep(min(15.0, end - time.time()))
            sup.check()


if __name__ == "__main__":
    sys.exit(main())
