"""Spark transformations checked against the pure rules. Skipped when PySpark / Java are not available.
No Delta writes are needed, so this also runs on Windows without winutils."""
import random
from datetime import datetime, timedelta

import pytest

pyspark = pytest.importorskip("pyspark")
from pyspark.sql import SparkSession  # noqa: E402

from retailview_pipelines.rules import stock  # noqa: E402
from retailview_pipelines.silver_stream import compute_stock_state  # noqa: E402

T0 = datetime(2026, 12, 9, 0, 0)


@pytest.fixture(scope="module")
def spark():
    try:
        s = (SparkSession.builder.master("local[2]").appName("rv-tests")
             .config("spark.sql.session.timeZone", "UTC").config("spark.sql.shuffle.partitions", "2")
             .config("spark.ui.enabled", "false").getOrCreate())
    except Exception as exc:  # noqa: BLE001
        pytest.skip(f"Spark unavailable: {exc}")
    yield s
    s.stop()


def _random_batches(rng: random.Random, n_batches: int):
    clock = 0
    batches = []
    for _ in range(n_batches):
        batch = []
        for _ in range(rng.randint(1, 6)):
            clock += rng.randint(1, 5)
            t = clock - rng.randint(0, 12)          # late / out-of-order
            kind = rng.choices(["SALE", "RECEIPT", "COUNT"], [6, 2, 1])[0]
            qty = rng.randint(0, 60) if kind == "COUNT" else (-rng.randint(1, 3) if kind == "SALE" else rng.randint(5, 30))
            batch.append(stock.Movement(T0 + timedelta(minutes=t), kind, qty))
        batches.append(batch)
    return batches


def _state_df(spark, rows):
    if not rows:
        return spark.sql("SELECT * FROM VALUES ('x', 0, 0L, CAST(NULL AS TIMESTAMP), false, CAST(NULL AS TIMESTAMP), 0L) "
                         "AS t(product_id, location_id, on_hand, last_count_at, low_confidence, last_movement_at, last_batch_id) "
                         "WHERE false")
    p, l, on_hand, lc, low, lm, bid = rows[0]
    ts = lambda v: "CAST(NULL AS TIMESTAMP)" if v is None else f"TIMESTAMP '{v:%Y-%m-%d %H:%M:%S}'"
    return spark.sql(f"SELECT * FROM VALUES ('{p}', {l}, {on_hand}L, {ts(lc)}, {str(low).lower()}, {ts(lm)}, {bid}L) "
                     "AS t(product_id, location_id, on_hand, last_count_at, low_confidence, last_movement_at, last_batch_id)")


def test_spark_stock_state_matches_pure_rule(spark):
    rng = random.Random(7)
    for trial in range(15):
        batches = _random_batches(rng, 5)
        expected = None
        state_rows = []
        for batch_id, batch in enumerate(batches):
            expected = stock.apply_batch(expected, batch)
            # SQL VALUES instead of createDataFrame(list): no Python worker needed (works on Windows too).
            values = ", ".join(f"('P1', 1, TIMESTAMP '{m.event_time:%Y-%m-%d %H:%M:%S}', '{m.movement_type}', {m.quantity}L)"
                               for m in batch)
            b = spark.sql(f"SELECT * FROM VALUES {values} AS t(product_id, location_id, event_time, movement_type, quantity)")
            current = _state_df(spark, state_rows)
            new = compute_stock_state(b, current, batch_id).collect()[0]
            state_rows = [(new["product_id"], new["location_id"], new["on_hand"], new["last_count_at"],
                           new["low_confidence"], new["last_movement_at"], new["last_batch_id"])]
            assert new["on_hand"] == expected.on_hand, (trial, batch_id)
            assert bool(new["low_confidence"]) == expected.low_confidence, (trial, batch_id)
            assert new["last_count_at"] == expected.last_count_at
