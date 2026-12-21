"""Stock alert rules (FR-4, FR-5). The platform suggests actions; people decide. No orders are created."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Iterable

SELLING_TYPES = ("STORE", "ONLINE")
OUT_OF_STOCK, STOCK_OUT_RISK, LOW, OVERSTOCK = "OUT_OF_STOCK", "STOCK_OUT_RISK", "LOW", "OVERSTOCK"
TRANSFER, EXPEDITE_PO, REALLOCATE, NO_ACTION, REVIEW_MARKDOWN = "TRANSFER", "EXPEDITE_PO", "REALLOCATE", "NO_ACTION", "REVIEW_MARKDOWN"

RISK_COVER_DAYS = 2
LOW_COVER_DAYS = 5
OVERSTOCK_COVER_DAYS = 84          # 12 weeks
TARGET_COVER_DAYS = 14             # transfer quantity tops the location up to two weeks of cover
DISMISS_QUIET_HOURS = 24


@dataclass(frozen=True)
class StockSnapshot:
    product_id: str
    location_id: int
    location_type: str
    on_hand: int
    avg_daily_sales: float
    expected_to_stock: bool
    unit_cost: float | None = None
    next_receipt_date: date | None = None
    incoming_qty: int | None = None
    open_po_number: str | None = None
    dc_name: str | None = None              # region DC (any DC with most stock for ONLINE)
    dc_on_hand: int = 0
    realloc_location_id: int | None = None  # location with most cover in the region, excluding this one
    realloc_location_name: str | None = None


@dataclass(frozen=True)
class AlertCandidate:
    alert_key: str
    product_id: str
    location_id: int
    issue: str
    priority: int
    on_hand: int
    days_left: float | None
    incoming_qty: int | None
    incoming_date: date | None
    action_type: str
    suggested_action: str
    source_location_id: int | None = None
    po_number: str | None = None
    overstock_value: float | None = None


@dataclass(frozen=True)
class ExistingAlert:
    alert_id: int
    alert_key: str
    status: str                     # OPEN | ACCEPTED | DISMISSED | DONE | CLOSED
    decided_at: datetime | None = None


@dataclass
class AlertChanges:
    inserts: list[AlertCandidate] = field(default_factory=list)
    updates: list[tuple[int, AlertCandidate]] = field(default_factory=list)
    closes: list[int] = field(default_factory=list)


def alert_key(product_id: str, location_id: int, issue: str) -> str:
    return f"{product_id}|{location_id}|{issue}"


def days_of_cover(on_hand: int, avg_daily_sales: float) -> float | None:
    return None if avg_daily_sales <= 0 else max(0.0, on_hand / avg_daily_sales)


def evaluate_alert(s: StockSnapshot, today: date) -> AlertCandidate | None:
    """Apply the contract alert rules to one product/location. Returns None when no alert is needed."""
    if s.location_type not in SELLING_TYPES or not s.expected_to_stock:
        return None
    avg = s.avg_daily_sales
    cover = days_of_cover(s.on_hand, avg)
    receipt_before_runout = (
        s.next_receipt_date is not None and cover is not None and (s.next_receipt_date - today).days <= cover
    )

    if s.on_hand <= 0 and avg > 0:
        issue, priority = OUT_OF_STOCK, 1
    elif cover is not None and cover < RISK_COVER_DAYS and not receipt_before_runout:
        issue, priority = STOCK_OUT_RISK, 1
    elif cover is not None and cover < LOW_COVER_DAYS:
        issue, priority = LOW, 2
    elif cover is not None and cover > OVERSTOCK_COVER_DAYS:
        issue, priority = OVERSTOCK, 3
    else:
        return None

    days_left = 0.0 if issue == OUT_OF_STOCK else round(cover, 2) if cover is not None else None
    common = dict(alert_key=alert_key(s.product_id, s.location_id, issue), product_id=s.product_id,
                  location_id=s.location_id, issue=issue, priority=priority, on_hand=s.on_hand, days_left=days_left,
                  incoming_qty=s.incoming_qty, incoming_date=s.next_receipt_date)

    if issue == OVERSTOCK:
        excess = s.on_hand - OVERSTOCK_COVER_DAYS * avg
        value = round(excess * s.unit_cost, 2) if s.unit_cost is not None else None
        return AlertCandidate(**common, action_type=REVIEW_MARKDOWN, suggested_action="Review markdown", overstock_value=value)

    if issue == LOW and receipt_before_runout:
        return AlertCandidate(**common, action_type=NO_ACTION,
                              suggested_action=f"No action; delivery due {s.next_receipt_date.day} {s.next_receipt_date:%b}")

    needed = max(1, math.ceil(TARGET_COVER_DAYS * avg - s.on_hand))
    if s.dc_name and s.dc_on_hand >= 2 * needed:
        return AlertCandidate(**common, action_type=TRANSFER, suggested_action=f"Transfer {needed} from {s.dc_name}")
    if s.open_po_number:
        return AlertCandidate(**common, action_type=EXPEDITE_PO, suggested_action=f"Expedite PO {s.open_po_number}",
                              po_number=s.open_po_number)
    if s.realloc_location_name:
        return AlertCandidate(**common, action_type=REALLOCATE,
                              suggested_action=f"Reallocate from {s.realloc_location_name}",
                              source_location_id=s.realloc_location_id)
    return AlertCandidate(**common, action_type=REALLOCATE, suggested_action="Reallocate from another location")


def reconcile_alerts(existing: Iterable[ExistingAlert], candidates: Iterable[AlertCandidate], now: datetime) -> AlertChanges:
    """Upsert OPEN alerts by key, close OPEN alerts whose condition cleared, and never reopen a key that is
    ACCEPTED or was DISMISSED in the last 24 hours."""
    changes = AlertChanges()
    open_by_key: dict[str, ExistingAlert] = {}
    blocked: set[str] = set()
    quiet_since = now - timedelta(hours=DISMISS_QUIET_HOURS)
    for e in existing:
        if e.status == "OPEN":
            open_by_key[e.alert_key] = e
        elif e.status == "ACCEPTED":
            blocked.add(e.alert_key)
        elif e.status == "DISMISSED" and e.decided_at is not None and e.decided_at >= quiet_since:
            blocked.add(e.alert_key)

    seen: set[str] = set()
    for c in candidates:
        if c.alert_key in seen:
            continue
        seen.add(c.alert_key)
        if c.alert_key in open_by_key:
            changes.updates.append((open_by_key[c.alert_key].alert_id, c))
        elif c.alert_key not in blocked:
            changes.inserts.append(c)
    changes.closes = [e.alert_id for k, e in open_by_key.items() if k not in seen]
    return changes
