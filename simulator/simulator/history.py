"""Start-up files: master data, CRM, loyalty history, POS end-of-day backfill and purchase-order history."""
from __future__ import annotations

import logging
import math
import random
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone

from .catalog import ARCHETYPES, CATEGORIES, CATEGORY_GROWTH, RETURN_SHARE, WEEKDAY_FACTOR, Catalog, Location
from .sinks import LandingWriter, file_ts

log = logging.getLogger(__name__)

LOCATION_HEADER = ["location_id", "location_name", "location_type", "region", "format", "is_pilot", "is_legacy_pos"]
PRODUCT_HEADER = ["product_id", "product_name", "category", "subcategory", "brand", "supplier_id", "unit_cost", "unit_price"]
PO_HEADER = ["po_number", "po_line", "supplier_id", "product_id", "location_id", "ordered_qty", "order_date", "due_date", "status"]
DELIVERY_HEADER = ["delivery_id", "po_number", "po_line", "supplier_id", "product_id", "location_id", "ordered_qty",
                   "delivered_qty", "due_date", "delivered_date", "quality_return_qty"]
CUSTOMER_HEADER = ["customer_id", "loyalty_id", "email", "phone", "first_name", "last_name", "state", "joined_date"]
CONSENT_HEADER = ["customer_id", "consent_type", "granted", "updated_at"]
EOD_HEADER = ["location_id", "sales_date", "category", "channel", "net_sales", "cost_of_goods", "units", "transactions",
              "visitors_location", "transactions_location"]


@dataclass
class OpenPoLine:
    po_number: str
    po_line: int
    supplier_id: str
    product_id: str
    location_id: int
    ordered_qty: int
    order_date: date
    due_date: date
    arrives_on: date           # simulated actual delivery date (supplier reliability)


def product_rows(cat: Catalog, ids: list[str] | None = None):
    for p in (cat.products[i] for i in (ids or sorted(cat.products))):
        yield [p.product_id, p.name, p.category, p.subcategory, p.brand, p.supplier_id, f"{p.unit_cost:.2f}", f"{p.unit_price:.2f}"]


def customer_rows(customers):
    for c in customers:
        yield [c.customer_id, c.loyalty_id, c.email, c.phone, c.first_name, c.last_name, c.state, c.joined_date.isoformat()]


def consent_rows(customers, at: datetime):
    stamp = at.strftime("%Y-%m-%dT%H:%M:%SZ")
    for c in customers:
        yield [c.customer_id, "MARKETING", int(c.consent_marketing), stamp]
        yield [c.customer_id, "DATA_MATCHING", int(c.consent_matching), stamp]


def write_master_data(cat: Catalog, out: LandingWriter, now: datetime) -> None:
    ts = file_ts(now)
    out.write_csv("erp", f"locations_{ts}.csv", LOCATION_HEADER,
                  ([l.location_id, l.name, l.type, l.region, l.format, l.is_pilot, l.is_legacy_pos]
                   for l in sorted(cat.locations.values(), key=lambda x: x.location_id)))
    out.write_csv("erp", f"suppliers_{ts}.csv", ["supplier_id", "supplier_name", "category"],
                  ([s.supplier_id, s.name, s.category] for s in cat.suppliers.values()))
    out.write_csv("erp", f"products_{ts}.csv", PRODUCT_HEADER, product_rows(cat))
    out.write_csv("erp", f"ranging_{ts}.csv", ["product_id", "location_id"],
                  ([p, loc] for loc, ids in cat.ranging.items() for p in ids))
    out.write_csv("erp", f"promotions_{ts}.csv", ["promotion_id", "promotion_name", "start_date", "end_date", "discount_pct"],
                  ([p.promotion_id, p.name, p.start_date.isoformat(), p.end_date.isoformat(), p.discount_pct] for p in cat.promotions))
    out.write_csv("crm", f"customers_{ts}.csv", CUSTOMER_HEADER, customer_rows(cat.customers))
    out.write_csv("crm", f"consent_{ts}.csv", CONSENT_HEADER, consent_rows(cat.customers, now))


def expected_category_revenue(cat: Catalog) -> dict[int, dict[str, tuple[float, float, float]]]:
    """(location -> category -> (net sales, cost, units)) per average day, from the demand model."""
    out: dict[int, dict[str, list[float]]] = {}
    for (pid, loc), units in cat.demand.items():
        if cat.locations[loc].type == "DC":
            continue
        p = cat.products[pid]
        row = out.setdefault(loc, {}).setdefault(p.category, [0.0, 0.0, 0.0])
        net_price = p.unit_price * (1 - 0.1 * 0.2)       # 10% of lines on ~20% promotion
        row[0] += units * net_price * (1 - 2 * RETURN_SHARE)
        row[1] += units * p.unit_cost * (1 - 2 * RETURN_SHARE)
        row[2] += units * (1 - 2 * RETURN_SHARE)
    return {l: {c: tuple(v) for c, v in d.items()} for l, d in out.items()}


def write_eod_history(cat: Catalog, out: LandingWriter, today: date, days: int, seed: int) -> None:
    rng = random.Random(seed + 7)
    base = expected_category_revenue(cat)
    mean_wf = sum(WEEKDAY_FACTOR) / 7
    for back in range(days, 0, -1):
        d = today - timedelta(days=back)
        wf = WEEKDAY_FACTOR[d.weekday()] / mean_wf
        rows = []
        for loc_id, cats in sorted(base.items()):
            loc: Location = cat.locations[loc_id]
            loc_noise = rng.gauss(1, 0.04)
            cat_rows = []
            for c, (net, cost, units) in cats.items():
                g = 0.6 * CATEGORY_GROWTH[c] + 0.6 * loc.growth
                f = wf * loc_noise * rng.gauss(1, 0.05) / (1 + g) ** (back / 365)
                n_net = net * f
                n_units = max(0, round(units * f))
                cat_rows.append([loc_id, d.isoformat(), c, "ONLINE" if loc.type == "ONLINE" else "STORE",
                                 round(n_net, 2), round(cost * f * rng.gauss(1, 0.02), 2), n_units,
                                 max(0, round(n_units / 1.25 * 0.92))])
            loc_net = sum(r[4] for r in cat_rows)
            loc_txn = max(1, round(loc_net / _avg_basket(cat, loc_id)))
            visitors = round(loc_txn / max(0.01, loc.conversion * rng.gauss(1, 0.05)))
            rows.extend(r + [visitors, loc_txn] for r in cat_rows)
        out.write_csv("pos_eod", f"eod_{d.isoformat()}_{file_ts()}.csv", EOD_HEADER, rows)
    log.info("EOD history written for %d days", days)


_BASKET_CACHE: dict[int, float] = {}


def _avg_basket(cat: Catalog, loc_id: int) -> float:
    """Expected net value per transaction at a location (lines x units x demand-weighted price)."""
    if loc_id not in _BASKET_CACHE:
        units = sum(u for (p, l), u in cat.demand.items() if l == loc_id)
        value = sum(u * cat.products[p].unit_price for (p, l), u in cat.demand.items() if l == loc_id)
        avg_price = value / units if units else 50.0
        _BASKET_CACHE[loc_id] = avg_price * 2.2 * 1.25 * 0.98
    return _BASKET_CACHE[loc_id]


def write_loyalty_history(cat: Catalog, out: LandingWriter, today: date, days: int, seed: int) -> None:
    rng = random.Random(seed + 11)
    stores_by_state: dict[str, list[int]] = {}
    for l in cat.locations.values():
        if l.type == "STORE":
            stores_by_state.setdefault(l.region, []).append(l.location_id)
    all_stores = [l for ls in stores_by_state.values() for l in ls]
    cats = list(CATEGORIES)
    rows = []
    txn = 0
    for c in cat.customers:
        if not c.loyalty_id:
            continue
        _, visits_per_year, basket, preferred = ARCHETYPES[c.archetype]
        stop_back = rng.randint(130, 300) if c.archetype == "AT_RISK" else 0
        start_back = min(days, (today - c.joined_date).days)
        if stop_back >= start_back:
            continue                       # lapsed before the history window starts
        n = _poisson(rng, visits_per_year * start_back / 365 * (1.15 if c.archetype in ("LOYAL", "STYLE") else 1.0))
        for _ in range(n):
            back = rng.randint(max(1, stop_back), max(1, start_back))
            if c.archetype in ("LOYAL", "STYLE") and rng.random() < 0.25:
                back = rng.randint(1, max(1, min(start_back, 180)))     # growing: more recent visits
            d = today - timedelta(days=back)
            loc = 900 if rng.random() < 0.25 else rng.choice(stores_by_state.get(c.state) or all_stores)
            txn += 1
            amount = basket * rng.lognormvariate(0, 0.35)
            n_cat = 1 if rng.random() < 0.6 else 2
            chosen = rng.sample(preferred, k=min(n_cat, len(preferred))) if rng.random() < 0.75 else rng.sample(cats, k=n_cat)
            for i, cname in enumerate(chosen):
                share = 1.0 if len(chosen) == 1 else (0.6 if i == 0 else 0.4)
                rows.append([c.loyalty_id, f"LH{txn:09d}", d.isoformat(), loc, cname, round(amount * share, 2)])
    out.write_csv("crm", f"loyalty_history_{file_ts()}.csv",
                  ["loyalty_id", "transaction_id", "txn_date", "location_id", "category", "net_amount"], rows)


def _poisson(rng: random.Random, lam: float) -> int:
    if lam <= 0:
        return 0
    if lam > 50:
        return max(0, round(rng.gauss(lam, math.sqrt(lam))))
    l_, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= l_:
            return k
        k += 1


class PoNumbers:
    def __init__(self, next_po: int = 1, next_delivery: int = 1) -> None:
        self.next_po = next_po
        self.next_delivery = next_delivery

    def po(self) -> str:
        v = f"PO{self.next_po:06d}"
        self.next_po += 1
        return v

    def delivery(self) -> str:
        v = f"D{self.next_delivery:07d}"
        self.next_delivery += 1
        return v


def simulate_arrival(rng: random.Random, cat: Catalog, supplier_id: str, due: date) -> date:
    s = cat.suppliers[supplier_id]
    if rng.random() < s.on_time:
        return due - timedelta(days=rng.randint(0, 2))
    return due + timedelta(days=rng.randint(1, 6))


def delivered_quantities(rng: random.Random, cat: Catalog, supplier_id: str, ordered: int) -> tuple[int, int]:
    s = cat.suppliers[supplier_id]
    # Short-shipped lines happen with a probability that gives the supplier's average fill rate.
    short = rng.random() < min(1.0, (1 - s.fill_rate) * 4.4)
    fill = rng.uniform(0.6, 0.95) if short else 1.0
    delivered = max(0, min(ordered, round(ordered * fill)))
    returns = sum(1 for _ in range(delivered) if rng.random() < s.quality_returns) if delivered < 500 else round(delivered * s.quality_returns)
    return delivered, returns


def write_po_history(cat: Catalog, out: LandingWriter, today: date, numbers: PoNumbers, seed: int,
                     days: int = 180) -> list[OpenPoLine]:
    """Purchase orders for the last `days` days; those not yet arrived stay open for the live loop."""
    rng = random.Random(seed + 13)
    by_supplier: dict[str, list[str]] = {}
    for p in cat.products.values():
        by_supplier.setdefault(p.supplier_id, []).append(p.product_id)
    targets = [l for l in cat.locations.values() if l.type in ("DC", "STORE")]
    po_rows, deliveries, open_lines = [], [], []
    per_day = max(5, len(cat.locations) // 2)
    for back in range(days, -1, -1):
        order_date = today - timedelta(days=back)
        for _ in range(per_day):
            sid = rng.choice(list(cat.suppliers))
            loc = rng.choice([t for t in targets if t.type == "DC"]) if rng.random() < 0.7 else rng.choice(targets)
            ranged = set(cat.ranging[loc.location_id])
            items = [p for p in by_supplier.get(sid, []) if p in ranged]
            if not items:
                continue
            po = numbers.po()
            due = order_date + timedelta(days=cat.suppliers[sid].lead_time_days)
            cancelled = rng.random() < 0.01
            for line, pid in enumerate(rng.sample(items, k=min(len(items), rng.randint(1, 5))), start=1):
                qty = max(6, round(cat.demand.get((pid, loc.location_id), 1.0) * (42 if loc.type == "DC" else 21)))
                po_rows.append([po, line, sid, pid, loc.location_id, qty, order_date.isoformat(), due.isoformat(),
                                "CANCELLED" if cancelled else "OPEN"])
                if cancelled:
                    continue
                arrives = simulate_arrival(rng, cat, sid, due)
                if arrives < today:
                    delivered, returns = delivered_quantities(rng, cat, sid, qty)
                    deliveries.append([numbers.delivery(), po, line, sid, pid, loc.location_id, qty, delivered,
                                       due.isoformat(), arrives.isoformat(), returns])
                else:
                    open_lines.append(OpenPoLine(po, line, sid, pid, loc.location_id, qty, order_date, due, arrives))
    ts = file_ts()
    out.write_csv("erp", f"purchase_orders_{ts}.csv", PO_HEADER, po_rows)
    out.write_csv("supplier", f"deliveries_{ts}.csv", DELIVERY_HEADER, deliveries)
    return open_lines


def start_of_day(d: date) -> datetime:
    return datetime.combine(d, time(0), tzinfo=timezone.utc)
