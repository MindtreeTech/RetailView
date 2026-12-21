"""Supplier scorecard status (FR-7), rolling 90 days."""
from __future__ import annotations

PREFERRED, GOOD, WATCH, REVIEW = "PREFERRED", "GOOD", "WATCH", "REVIEW"
WINDOW_DAYS = 90


def supplier_status(fill_rate: float | None, on_time_rate: float | None, quality_return_rate: float | None) -> str:
    """PREFERRED fill >= 98% and on-time >= 95% and quality <= 1%; REVIEW fill < 92% or on-time < 87%;
    WATCH fill < 95% or on-time < 92% or quality > 2%; otherwise GOOD. Missing metrics count as neutral."""
    if fill_rate is None and on_time_rate is None:
        return GOOD
    fill = 1.0 if fill_rate is None else fill_rate
    on_time = 1.0 if on_time_rate is None else on_time_rate
    quality = 0.0 if quality_return_rate is None else quality_return_rate
    if fill >= 0.98 and on_time >= 0.95 and quality <= 0.01:
        return PREFERRED
    if fill < 0.92 or on_time < 0.87:
        return REVIEW
    if fill < 0.95 or on_time < 0.92 or quality > 0.02:
        return WATCH
    return GOOD
