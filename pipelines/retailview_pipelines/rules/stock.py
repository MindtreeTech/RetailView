"""Stock position from counts and movements, with count reconciliation (DQ: "Movements reconcile to stock counts").

Position = latest COUNT + signed movements after it. When a new count arrives, the movement-derived
expected balance is compared with the count; a large variance marks the position as low confidence until
the next count agrees. Movements older than the latest count are already reflected in it and are ignored.
The Spark job (silver_stream.update_stock_state) implements exactly this transition for micro-batches.
"""
from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
from typing import Iterable

VARIANCE_ABS = 2
VARIANCE_REL = 0.10


@dataclass(frozen=True)
class StockState:
    on_hand: int
    last_count_at: datetime | None
    low_confidence: bool
    last_movement_at: datetime | None = None


@dataclass(frozen=True)
class Movement:
    event_time: datetime
    movement_type: str
    quantity: int


def is_low_confidence(counted: int, expected: int | None) -> bool:
    if expected is None:
        return False
    return abs(counted - expected) > max(VARIANCE_ABS, VARIANCE_REL * abs(expected))


def apply_batch(state: StockState | None, movements: Iterable[Movement]) -> StockState:
    """Apply one micro-batch of movements for a single product/location."""
    batch = list(movements)
    last_count_at = state.last_count_at if state else None
    valid = [m for m in batch if m.movement_type != "COUNT" and (last_count_at is None or m.event_time > last_count_at)]
    counts = [m for m in batch if m.movement_type == "COUNT"]
    latest_count = max(counts, key=lambda m: m.event_time) if counts else None
    last_mv = max([m.event_time for m in batch], default=None)
    if state and state.last_movement_at and (last_mv is None or state.last_movement_at > last_mv):
        last_mv = state.last_movement_at

    if latest_count and (last_count_at is None or latest_count.event_time > last_count_at):
        pre = sum(m.quantity for m in valid if m.event_time <= latest_count.event_time)
        post = sum(m.quantity for m in valid if m.event_time > latest_count.event_time)
        expected = None if state is None else state.on_hand + pre
        return StockState(on_hand=latest_count.quantity + post, last_count_at=latest_count.event_time,
                          low_confidence=is_low_confidence(latest_count.quantity, expected), last_movement_at=last_mv)

    base = state or StockState(on_hand=0, last_count_at=None, low_confidence=False)
    return replace(base, on_hand=base.on_hand + sum(m.quantity for m in valid), last_movement_at=last_mv)
