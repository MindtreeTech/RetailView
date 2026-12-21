"""Data quality thresholds (Data Analyst DQ catalogue). Great Expectations runs these in production;
locally they are evaluated by retailview_pipelines.dq with the same thresholds."""
from __future__ import annotations

PASS, WARN, FAIL = "PASS", "WARN", "FAIL"
EOD_TOLERANCE = 0.005          # store totals within 0.5% of POS end-of-day totals


def eod_reconciliation_status(platform_total: float, pos_total: float) -> str:
    """Flag the store and investigate when RetailView and POS end-of-day totals differ by more than 0.5%."""
    if pos_total == 0:
        return PASS if abs(platform_total) < 0.01 else FAIL
    return PASS if abs(platform_total - pos_total) / abs(pos_total) <= EOD_TOLERANCE else FAIL


def count_status(failed: int, on_failure: str = WARN) -> str:
    return PASS if failed == 0 else on_failure
