"""Live simulation loop: transactions, stock movements, footfall, replenishment, deliveries and periodic files."""
from __future__ import annotations

import logging
import math
import pickle
import random
import time
import uuid
import zlib
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from .catalog import (ARCHETYPES, FIRST_NAMES, LAST_NAMES, REGIONS, WEEKDAY_FACTOR, Catalog, Customer,
                      hourly_rate_factor, location_hour_weights)
from .config import Config
from .history import (CONSENT_HEADER, CUSTOMER_HEADER, DELIVERY_HEADER, EOD_HEADER, PO_HEADER, PRODUCT_HEADER,
                      OpenPoLine, PoNumbers, consent_rows, customer_rows, delivered_quantities, product_rows,
                      simulate_arrival)
from .sinks import EventSink, LandingWriter, file_ts, iso

log = logging.getLogger(__name__)
SYDNEY = ZoneInfo("Australia/Sydney")

DUPLICATE_RATE = 0.01
LATE_RATE = 0.02
OUT_OF_ORDER_RATE = 0.03
SHRINK_RATE = 0.003
MISCOUNT_RATE = 0.02
PLANNER_MISS_RATE = 0.3


@dataclass
class SimState:
    on_hand: dict[tuple[str, int], int] = field(default_factory=dict)
    open_lines: list[OpenPoLine] = field(default_factory=list)
    pending_transfers: list[tuple[datetime, str, int, int]] = field(default_factory=list)  # (arrives, product, location, qty)
    inflight: set[tuple[str, int]] = field(default_factory=set)
    numbers: PoNumbers = field(default_factory=PoNumbers)
    txn_seq: dict[int, int] = field(default_factory=dict)
    # date -> (location, category, channel) -> [net, cost, units, category transactions]
    day_agg: dict[str, dict[tuple[int, str, str], list[float]]] = field(default_factory=dict)
    # date -> location -> [net, transactions, visitors]
    loc_agg: dict[str, dict[int, list[float]]] = field(default_factory=dict)
    eod_written: set[str] = field(default_factory=set)
    price_overrides: dict[str, tuple[float, float]] = field(default_factory=dict)
    new_customers: list[Customer] = field(default_factory=list)
    consent_overrides: dict[str, bool] = field(default_factory=dict)
    pending_deliveries: list[list] = field(default_factory=list)
    pending_po_rows: list[list] = field(default_factory=list)
    last_files_at: float = 0.0
    last_traffic_slot: str = ""


class Engine:
    def __init__(self, cfg: Config, cat: Catalog, state: SimState, sink: EventSink, out: LandingWriter) -> None:
        self.cfg, self.cat, self.state, self.sink, self.out = cfg, cat, state, sink, out
        self.rng = random.Random(cfg.seed + int(time.time()))
        for pid, (cost, price) in state.price_overrides.items():
            if pid in cat.products:
                cat.products[pid].unit_cost, cat.products[pid].unit_price = cost, price
        for c in cat.customers:
            if c.customer_id in state.consent_overrides:
                c.consent_marketing = state.consent_overrides[c.customer_id]
        self.customers = cat.customers + state.new_customers
        self.sell = cat.selling_locations
        self.peak = max(hourly_rate_factor(self.sell, h) for h in range(24))
        self.hour_weights = {h: location_hour_weights(self.sell, h) for h in range(24)}
        self.ranged_selling = [(p, l.location_id) for l in self.sell for p in cat.ranging[l.location_id]]
        active = [c for c in self.customers if c.archetype != "AT_RISK"]
        self.active_customers = active
        self.customer_cum = self._cum([ARCHETYPES[c.archetype][1] for c in active])
        visits_per_day = sum(ARCHETYPES[c.archetype][1] for c in active) / 365
        self.attach_p = min(0.35, visits_per_day / max(1.0, cat.daily_txns))
        self.legacy_buffer: dict[int, list[dict]] = defaultdict(list)
        self.delayed: list[tuple[float, str, str, dict]] = []
        self.window_txns: dict[int, int] = defaultdict(int)
        log.info("engine ready: %d selling locations, %.0f txns/day expected, customer attach %.4f",
                 len(self.sell), cat.daily_txns, self.attach_p)

    @staticmethod
    def _cum(weights: list[float]) -> list[float]:
        acc, out = 0.0, []
        for w in weights:
            acc += w
            out.append(acc)
        return out

    # ------------------------------------------------------------------ start-up
    def opening_stock(self) -> None:
        """Opening balance: a COUNT for every ranged product/location, with a realistic spread of cover."""
        rng = self.rng
        now = datetime.now(timezone.utc)
        for loc_id, ids in self.cat.ranging.items():
            loc = self.cat.locations[loc_id]
            for pid in ids:
                rate = self.cat.demand.get((pid, loc_id), 0.0)
                if loc.type == "DC":
                    cover = rng.uniform(20, 60)
                else:
                    r = rng.random()
                    cover = 0 if r < 0.02 else rng.uniform(0.2, 2) if r < 0.06 else rng.uniform(2, 5) if r < 0.14 \
                        else rng.uniform(90, 200) if r < 0.19 else rng.uniform(10, 60)
                qty = 0 if cover == 0 else max(1, round(rate * cover))
                self.state.on_hand[(pid, loc_id)] = qty
                self._movement(now, loc_id, pid, "COUNT", qty, None, "OPENING")
        self.sink.flush()
        log.info("opening stock counts sent for %d product/locations", len(self.state.on_hand))

    # ------------------------------------------------------------------ events
    def _movement(self, ts: datetime, loc: int, pid: str, mtype: str, qty: int, po: str | None, ref: str | None) -> None:
        self.sink.send("stock-movements", str(loc), {
            "event_id": str(uuid.uuid4()), "event_time": iso(ts), "location_id": loc, "product_id": pid,
            "movement_type": mtype, "quantity": qty, "po_number": po, "reference": ref})

    def _emit_sale(self, event: dict, loc_id: int) -> None:
        if self.cat.locations[loc_id].is_legacy_pos:
            self.legacy_buffer[loc_id].append(event)
            return
        r = self.rng.random()
        if r < OUT_OF_ORDER_RATE:
            self.delayed.append((time.monotonic() + self.rng.uniform(2, 10), "pos-sales", str(loc_id), event))
        else:
            self.sink.send("pos-sales", str(loc_id), event)
        if self.rng.random() < DUPLICATE_RATE:
            self.sink.send("pos-sales", str(loc_id), event)

    def _pick_customer(self, online: bool) -> tuple[str | None, str | None, str | None]:
        rng = self.rng
        if online and rng.random() < 0.005:                  # guest checkout: identifiers that match nobody
            return None, f"guest{rng.randint(1, 10**9)}@example.net", None
        if not self.active_customers or rng.random() >= self.attach_p:
            return None, None, None
        c = rng.choices(self.active_customers, cum_weights=self.customer_cum)[0]
        if online:
            return (c.loyalty_id if rng.random() < 0.4 else None), c.email, (c.phone if rng.random() < 0.3 else None)
        if c.loyalty_id:
            return c.loyalty_id, None, None
        return None, None, c.phone                         # phone lookup at the register

    def transaction(self, now: datetime) -> None:
        rng, cat, st = self.rng, self.cat, self.state
        hour = now.astimezone(SYDNEY).hour
        loc = rng.choices(self.sell, weights=self.hour_weights[hour])[0]
        loc_id = loc.location_id
        online = loc.type == "ONLINE"
        event_time = now - timedelta(minutes=rng.uniform(5, 30)) if rng.random() < LATE_RATE else now
        st.txn_seq[loc_id] = st.txn_seq.get(loc_id, 0) + 1
        txn_id = f"T{loc_id}-{st.txn_seq[loc_id]:08d}"
        ranged = cat.ranging[loc_id]
        lines, movements = [], []

        if rng.random() < 0.02 and ranged:                    # return of a single item
            pid = rng.choice(ranged)
            p = cat.products[pid]
            lines.append({"line_no": 1, "product_id": pid, "quantity": -1, "unit_price": p.unit_price,
                          "discount": 0.0, "net_amount": -p.unit_price, "promotion_id": None})
            st.on_hand[(pid, loc_id)] = st.on_hand.get((pid, loc_id), 0) + 1
            movements.append((pid, "RETURN", 1))
            event_type = "RETURN"
        else:
            n_lines = min(6, 1 + _poisson(rng, 1.2))
            picks = dict.fromkeys(rng.choices(ranged, cum_weights=cat.range_cum_weights[loc_id], k=n_lines))
            for pid in picks:
                avail = st.on_hand.get((pid, loc_id), 0)
                if avail <= 0:
                    continue                                   # lost sale
                p = cat.products[pid]
                qty = min(avail, 1 if (r := rng.random()) < 0.8 else 2 if r < 0.95 else 3)
                promo = rng.choice(cat.promotions) if rng.random() < 0.1 and cat.promotions else None
                gross = p.unit_price * qty
                discount = round(gross * promo.discount_pct, 2) if promo else 0.0
                lines.append({"line_no": len(lines) + 1, "product_id": pid, "quantity": qty, "unit_price": p.unit_price,
                              "discount": discount, "net_amount": round(gross - discount, 2),
                              "promotion_id": promo.promotion_id if promo else None})
                st.on_hand[(pid, loc_id)] = avail - qty
                if rng.random() < SHRINK_RATE and avail - qty > 0:
                    st.on_hand[(pid, loc_id)] -= 1                # unrecorded shrink, found by the next count
                movements.append((pid, "SALE", -qty))
            event_type = "SALE"
        if not lines:
            return

        loyalty, email, phone = self._pick_customer(online)
        event = {"event_id": str(uuid.uuid4()), "event_type": event_type, "event_time": iso(event_time),
                 "source": "ONLINE" if online else "POS", "location_id": loc_id,
                 "channel": "ONLINE" if online else "STORE", "register_id": "WEB" if online else f"R{rng.randint(1, 8):02d}",
                 "transaction_id": txn_id, "loyalty_id": loyalty, "customer_email": email, "customer_phone": phone,
                 "lines": lines}
        self._emit_sale(event, loc_id)
        for pid, mtype, qty in movements:
            self._movement(event_time, loc_id, pid, mtype, qty, None, txn_id)
        self._aggregate(event, loc)

    def _aggregate(self, event: dict, loc) -> None:
        day = event["event_time"][:10]
        agg = self.state.day_agg.setdefault(day, {})
        cats = set()
        total = 0.0
        for ln in event["lines"]:
            p = self.cat.products[ln["product_id"]]
            row = agg.setdefault((loc.location_id, p.category, event["channel"]), [0.0, 0.0, 0, 0])
            row[0] += ln["net_amount"]
            row[1] += p.unit_cost * ln["quantity"]
            row[2] += ln["quantity"]
            cats.add(p.category)
            total += ln["net_amount"]
        loc_row = self.state.loc_agg.setdefault(day, {}).setdefault(loc.location_id, [0.0, 0, 0])
        loc_row[0] += total
        if event["event_type"] == "SALE":
            loc_row[1] += 1
            self.window_txns[loc.location_id] += 1
            for c in cats:
                agg[(loc.location_id, c, event["channel"])][3] += 1

    # ------------------------------------------------------------------ periodic work
    def release_delayed(self) -> None:
        now = time.monotonic()
        keep = []
        for due, topic, key, value in self.delayed:
            if due <= now:
                self.sink.send(topic, key, value)
            else:
                keep.append((due, topic, key, value))
        self.delayed = keep

    def traffic(self, now: datetime) -> None:
        slot = now.replace(minute=now.minute - now.minute % 15, second=0, microsecond=0)
        key = slot.isoformat()
        if key == self.state.last_traffic_slot:
            return
        if self.state.last_traffic_slot:
            day = slot.date().isoformat()
            for loc in self.sell:
                txns = self.window_txns.get(loc.location_id, 0)
                visitors = max(0, round(txns / max(0.01, loc.conversion) * self.rng.gauss(1, 0.05)))
                self.sink.send("store-traffic", str(loc.location_id), {
                    "event_id": str(uuid.uuid4()), "event_time": iso(slot), "location_id": loc.location_id,
                    "visitors": visitors})
                self.state.loc_agg.setdefault(day, {}).setdefault(loc.location_id, [0.0, 0, 0])[2] += visitors
        self.window_txns.clear()
        self.state.last_traffic_slot = key

    def flush_legacy(self, now: datetime) -> None:
        for loc_id, events in list(self.legacy_buffer.items()):
            if events:
                self.out.write_jsonl("pos_files", f"transactions_{loc_id}_{file_ts(now)}.jsonl", events)
        self.legacy_buffer.clear()

    def receipts_and_transfers(self, now: datetime) -> None:
        st, rng = self.state, self.rng
        today = now.date()
        remaining = []
        for line in st.open_lines:
            arrival_hour = 6 + zlib.crc32(f"{line.po_number}/{line.po_line}".encode()) % 12
            if line.arrives_on < today or (line.arrives_on == today and now.hour >= arrival_hour):
                delivered, returns = delivered_quantities(rng, self.cat, line.supplier_id, line.ordered_qty)
                key = (line.product_id, line.location_id)
                delivery_id = st.numbers.delivery()
                st.on_hand[key] = st.on_hand.get(key, 0) + delivered - returns
                if delivered:
                    self._movement(now, line.location_id, line.product_id, "RECEIPT", delivered, line.po_number, delivery_id)
                    if returns:
                        self._movement(now, line.location_id, line.product_id, "ADJUSTMENT", -returns, line.po_number, "QUALITY_RETURN")
                st.pending_deliveries.append([delivery_id, line.po_number, line.po_line,
                                              line.supplier_id, line.product_id, line.location_id, line.ordered_qty,
                                              delivered, line.due_date.isoformat(), today.isoformat(), returns])
                st.inflight.discard(key)
            else:
                remaining.append(line)
        st.open_lines = remaining

        keep = []
        for arrives, pid, loc_id, qty in st.pending_transfers:
            if arrives <= now:
                st.on_hand[(pid, loc_id)] = st.on_hand.get((pid, loc_id), 0) + qty
                self._movement(now, loc_id, pid, "TRANSFER_IN", qty, None, "DC_TRANSFER")
                st.inflight.discard((pid, loc_id))
            else:
                keep.append((arrives, pid, loc_id, qty))
        st.pending_transfers = keep

    def replenish(self, now: datetime) -> None:
        st, rng, cat = self.state, self.rng, self.cat
        today = now.date()
        new_pos: dict[tuple[str, int], tuple[str, list]] = {}
        for (pid, loc_id), rate in cat.demand.items():
            if rate <= 0 or (pid, loc_id) in st.inflight:
                continue
            loc = cat.locations[loc_id]
            on_hand = st.on_hand.get((pid, loc_id), 0)
            threshold, horizon = (14, 42) if loc.type == "DC" else (7, 21)
            if on_hand / rate >= threshold or rng.random() < PLANNER_MISS_RATE:
                continue
            need = max(6, math.ceil(horizon * rate - on_hand))
            if loc.type != "DC":
                dc = cat.dc_for(loc) if loc.type == "STORE" else 950
                if st.on_hand.get((pid, dc), 0) >= 2 * need and rng.random() < 0.6:
                    st.on_hand[(pid, dc)] -= need
                    self._movement(now, dc, pid, "TRANSFER_OUT", -need, None, "DC_TRANSFER")
                    st.pending_transfers.append((now + timedelta(hours=rng.uniform(4, 30)), pid, loc_id, need))
                    st.inflight.add((pid, loc_id))
                    continue
            p = cat.products[pid]
            sup = cat.suppliers[p.supplier_id]
            po_key = (p.supplier_id, loc_id)
            if po_key not in new_pos:
                new_pos[po_key] = (st.numbers.po(), [])
            po, lines = new_pos[po_key]
            due = today + timedelta(days=sup.lead_time_days)
            line_no = len(lines) + 1
            lines.append([po, line_no, p.supplier_id, pid, loc_id, need, today.isoformat(), due.isoformat(), "OPEN"])
            st.open_lines.append(OpenPoLine(po, line_no, p.supplier_id, pid, loc_id, need, today, due,
                                            simulate_arrival(rng, cat, p.supplier_id, due)))
            st.inflight.add((pid, loc_id))
        for _, lines in new_pos.values():
            st.pending_po_rows.extend(lines)

    def cycle_counts(self, now: datetime) -> None:
        rng, st = self.rng, self.state
        sample = rng.sample(self.ranged_selling, k=min(300, len(self.ranged_selling)))
        dcs = [(p, l.location_id) for l in self.cat.locations.values() if l.type == "DC" for p in rng.sample(self.cat.ranging[l.location_id], k=4)]
        for pid, loc_id in sample + dcs:
            qty = st.on_hand.get((pid, loc_id), 0)
            if rng.random() < MISCOUNT_RATE:
                qty = max(0, qty + rng.choice([-1, 1]) * rng.randint(3, 10))
            st.on_hand[(pid, loc_id)] = qty                       # the count becomes the system balance
            self._movement(now, loc_id, pid, "COUNT", qty, None, "CYCLE_COUNT")

    def hourly_files(self, now: datetime) -> None:
        rng, st, cat = self.rng, self.state, self.cat
        ts = file_ts(now)
        self.replenish(now)
        self.cycle_counts(now)
        # ERP: price and cost changes (drive SCD2), new purchase orders
        changed = rng.sample(sorted(cat.products), k=min(5, len(cat.products)))
        for pid in changed:
            p = cat.products[pid]
            p.unit_price = round(round(p.unit_price * rng.uniform(0.95, 1.08)) - 0.05, 2)
            p.unit_cost = round(p.unit_cost * rng.uniform(0.97, 1.05), 2)
            st.price_overrides[pid] = (p.unit_cost, p.unit_price)
        self.out.write_csv("erp", f"products_{ts}.csv", PRODUCT_HEADER, product_rows(cat, changed))
        if st.pending_po_rows:
            self.out.write_csv("erp", f"purchase_orders_{ts}.csv", PO_HEADER, st.pending_po_rows)
            st.pending_po_rows = []
        # CRM: new customers and consent changes
        n_new = max(1, self.cfg.customers // 2000)
        new = []
        start = len(self.customers)
        for i in range(n_new):
            num = start + i + 1
            first, last = rng.choice(FIRST_NAMES), rng.choice(LAST_NAMES)
            new.append(Customer(f"C{num:07d}", f"L{num:07d}" if rng.random() < 0.85 else None,
                                f"{first}.{last}{num}@example.com".lower(),
                                f"04{rng.randint(10_000_000, 99_999_999)}" if rng.random() < 0.7 else None,
                                first, last, rng.choices([r for r, _ in REGIONS], [w for _, w in REGIONS])[0],
                                now.date(), rng.choice(["LOYAL", "STYLE", "VALUE", "OCCASIONAL"]),
                                rng.random() < 0.71, rng.random() < 0.8))
        st.new_customers.extend(new)
        self.customers.extend(new)
        self.out.write_csv("crm", f"customers_{ts}.csv", CUSTOMER_HEADER, customer_rows(new))
        flips = rng.sample(self.customers, k=min(len(self.customers), max(1, self.cfg.customers // 1000)))
        for c in flips:
            c.consent_marketing = not c.consent_marketing
            st.consent_overrides[c.customer_id] = c.consent_marketing
        stamp = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        rows = list(consent_rows(new, now)) + [[c.customer_id, "MARKETING", int(c.consent_marketing), stamp] for c in flips]
        self.out.write_csv("crm", f"consent_{ts}.csv", CONSENT_HEADER, rows)
        # Supplier SFTP drop
        if st.pending_deliveries:
            self.out.write_csv("supplier", f"deliveries_{ts}.csv", DELIVERY_HEADER, st.pending_deliveries)
            st.pending_deliveries = []

    def end_of_day(self, now: datetime) -> None:
        """POS end-of-day totals for completed days (35 minutes after midnight UTC, so late events are in)."""
        st = self.state
        cutoff = (now - timedelta(minutes=35)).date()
        for day in sorted(d for d in st.day_agg if d < cutoff.isoformat() and d not in st.eod_written):
            locs = st.loc_agg.get(day, {})
            rows = [[loc, day, cat_, ch, round(v[0], 2), round(v[1], 2), int(v[2]), int(v[3]),
                     int(locs.get(loc, [0, 0, 0])[2]), int(locs.get(loc, [0, 0, 0])[1])]
                    for (loc, cat_, ch), v in sorted(st.day_agg[day].items())]
            self.out.write_csv("pos_eod", f"eod_{day}_{file_ts(now)}.csv", EOD_HEADER, rows)
            st.eod_written.add(day)
            del st.day_agg[day]
            st.loc_agg.pop(day, None)

    def save(self, path: Path) -> None:
        tmp = path.with_suffix(".tmp")
        with tmp.open("wb") as fh:
            pickle.dump(self.state, fh)
        tmp.replace(path)

    # ------------------------------------------------------------------ main loop
    def run(self, state_path: Path, run_seconds: int = 0) -> None:
        started = time.monotonic()
        last_tick = started
        carry = 0.0
        last_minute = last_legacy = started
        max_wd = max(WEEKDAY_FACTOR)
        while True:
            mono = time.monotonic()
            now = datetime.now(timezone.utc)
            local = now.astimezone(SYDNEY)
            rate = self.cfg.events_per_second * hourly_rate_factor(self.sell, local.hour) / self.peak \
                * WEEKDAY_FACTOR[local.weekday()] / max_wd
            carry += rate * (mono - last_tick)
            last_tick = mono
            n = int(carry)
            carry -= n
            for _ in range(n):
                self.transaction(now)
            self.release_delayed()
            self.traffic(now)
            if mono - last_legacy >= self.cfg.legacy_flush_seconds:
                self.flush_legacy(now)
                last_legacy = mono
            if mono - last_minute >= 60:
                self.receipts_and_transfers(now)
                self.end_of_day(now)
                self.save(state_path)
                last_minute = mono
                log.info("events sent: %d", self.sink.sent)
            if time.time() - self.state.last_files_at >= self.cfg.file_interval_seconds:
                self.state.last_files_at = time.time()
                self.hourly_files(now)
            if run_seconds and mono - started >= run_seconds:
                self.flush_legacy(now)
                self.sink.flush()
                self.save(state_path)
                return
            time.sleep(0.2)


def _poisson(rng: random.Random, lam: float) -> int:
    l_, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= l_:
            return k
        k += 1
