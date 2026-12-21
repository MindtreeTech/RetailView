"""Freshness rule: when a source (or one location of it) counts as delayed."""
from __future__ import annotations

STREAM_SOURCES = ("POS_SALES", "ONLINE_SALES", "STOCK", "TRAFFIC")
BATCH_SOURCES = ("ERP", "CRM", "SUPPLIER")
STREAM_LIMIT_MINUTES = 10
BATCH_LIMIT_MINUTES = 90


def limit_minutes(source: str) -> int:
    return STREAM_LIMIT_MINUTES if source in STREAM_SOURCES else BATCH_LIMIT_MINUTES


def is_delayed(source: str, delay_minutes: int | None) -> bool:
    """No data at all counts as delayed."""
    return delay_minutes is None or delay_minutes > limit_minutes(source)
