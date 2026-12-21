from datetime import date, datetime, timedelta, timezone

import pytest

from retailview_pipelines.rules import alerts, freshness, identity, quality, stock, suppliers

TODAY = date(2026, 12, 9)
NOW = datetime(2026, 12, 9, 10, 0, tzinfo=timezone.utc)


def snap(**kw) -> alerts.StockSnapshot:
    base = dict(product_id="P000001", location_id=214, location_type="STORE", on_hand=10, avg_daily_sales=5.0,
                expected_to_stock=True, unit_cost=20.0)
    base.update(kw)
    return alerts.StockSnapshot(**base)


# ---------------------------------------------------------------- alerts
class TestEvaluateAlert:
    def test_out_of_stock_is_priority_1(self):
        a = alerts.evaluate_alert(snap(on_hand=0), TODAY)
        assert a.issue == alerts.OUT_OF_STOCK and a.priority == 1 and a.days_left == 0

    def test_no_alert_when_nothing_sells_and_nothing_on_hand(self):
        assert alerts.evaluate_alert(snap(on_hand=0, avg_daily_sales=0), TODAY) is None

    def test_stock_out_risk_with_transfer_from_dc(self):
        a = alerts.evaluate_alert(snap(on_hand=4, avg_daily_sales=5, dc_name="Adelaide DC", dc_on_hand=500), TODAY)
        assert a.issue == alerts.STOCK_OUT_RISK and a.priority == 1
        assert a.action_type == alerts.TRANSFER and a.suggested_action == "Transfer 66 from Adelaide DC"

    def test_receipt_before_runout_downgrades_risk_to_low_no_action(self):
        a = alerts.evaluate_alert(snap(on_hand=8, avg_daily_sales=5, next_receipt_date=TODAY + timedelta(days=1),
                                       incoming_qty=50), TODAY)
        assert a.issue == alerts.LOW and a.priority == 2
        assert a.action_type == alerts.NO_ACTION and a.suggested_action == "No action; delivery due 10 Dec"

    def test_expedite_po_when_dc_cannot_cover(self):
        a = alerts.evaluate_alert(snap(on_hand=6, avg_daily_sales=2, dc_name="Perth DC", dc_on_hand=10,
                                       open_po_number="PO088213"), TODAY)
        assert a.issue == alerts.LOW
        assert a.action_type == alerts.EXPEDITE_PO and a.suggested_action == "Expedite PO PO088213"

    def test_reallocate_as_last_resort(self):
        a = alerts.evaluate_alert(snap(on_hand=12, avg_daily_sales=4, realloc_location_id=101,
                                       realloc_location_name="Bondi Junction"), TODAY)
        assert a.issue == alerts.LOW and a.suggested_action == "Reallocate from Bondi Junction"
        assert a.source_location_id == 101

    def test_overstock_value(self):
        a = alerts.evaluate_alert(snap(on_hand=146, avg_daily_sales=1.0, unit_cost=50), TODAY)
        assert a.issue == alerts.OVERSTOCK and a.priority == 3 and a.action_type == alerts.REVIEW_MARKDOWN
        assert a.overstock_value == pytest.approx((146 - 84) * 50)

    def test_healthy_cover_and_non_selling_locations_have_no_alert(self):
        assert alerts.evaluate_alert(snap(on_hand=100, avg_daily_sales=5), TODAY) is None
        assert alerts.evaluate_alert(snap(on_hand=0, location_type="DC"), TODAY) is None
        assert alerts.evaluate_alert(snap(on_hand=0, expected_to_stock=False), TODAY) is None


class TestReconcile:
    def cand(self, key_issue=alerts.LOW, product="P1"):
        return alerts.AlertCandidate(alerts.alert_key(product, 1, key_issue), product, 1, key_issue, 2, 3, 1.0, None,
                                     None, alerts.REALLOCATE, "x")

    def test_insert_update_close(self):
        c1, c2 = self.cand(product="P1"), self.cand(product="P2")
        existing = [alerts.ExistingAlert(10, c1.alert_key, "OPEN"), alerts.ExistingAlert(11, "P9|1|LOW", "OPEN")]
        ch = alerts.reconcile_alerts(existing, [c1, c2], NOW)
        assert [u[0] for u in ch.updates] == [10]
        assert [i.alert_key for i in ch.inserts] == [c2.alert_key]
        assert ch.closes == [11]

    def test_accepted_never_reopened_and_recent_dismissal_respected(self):
        c1, c2, c3 = self.cand(product="P1"), self.cand(product="P2"), self.cand(product="P3")
        existing = [alerts.ExistingAlert(1, c1.alert_key, "ACCEPTED"),
                    alerts.ExistingAlert(2, c2.alert_key, "DISMISSED", NOW - timedelta(hours=2)),
                    alerts.ExistingAlert(3, c3.alert_key, "DISMISSED", NOW - timedelta(hours=30))]
        ch = alerts.reconcile_alerts(existing, [c1, c2, c3], NOW)
        assert [i.alert_key for i in ch.inserts] == [c3.alert_key]
        assert not ch.updates and not ch.closes


# ---------------------------------------------------------------- suppliers
@pytest.mark.parametrize("fill,on_time,quality_,expected", [
    (0.982, 0.964, 0.008, suppliers.PREFERRED),
    (0.968, 0.941, 0.014, suppliers.GOOD),
    (0.934, 0.892, 0.021, suppliers.WATCH),
    (0.907, 0.845, 0.019, suppliers.REVIEW),
    (0.97, 0.95, 0.025, suppliers.WATCH),
    (None, None, None, suppliers.GOOD),
])
def test_supplier_status(fill, on_time, quality_, expected):
    assert suppliers.supplier_status(fill, on_time, quality_) == expected


# ---------------------------------------------------------------- freshness and DQ
def test_freshness_limits():
    assert not freshness.is_delayed("POS_SALES", 10) and freshness.is_delayed("POS_SALES", 11)
    assert not freshness.is_delayed("ERP", 90) and freshness.is_delayed("ERP", 91)
    assert freshness.is_delayed("STOCK", None)


def test_eod_reconciliation():
    assert quality.eod_reconciliation_status(1000.0, 1004.0) == quality.PASS
    assert quality.eod_reconciliation_status(1000.0, 1010.0) == quality.FAIL
    assert quality.count_status(0) == quality.PASS and quality.count_status(3) == quality.WARN


# ---------------------------------------------------------------- identity
KEY = "test-key"


def crm(cid, loyalty=None, email=None, phone=None, consent=True):
    return identity.CrmCustomer(cid, loyalty, identity.hash_email(KEY, email), identity.hash_phone(KEY, phone), consent)


def test_normalisation_and_hash_is_keyed():
    assert identity.normalise_email("  Olivia.Smith@Example.com ") == "olivia.smith@example.com"
    assert identity.normalise_phone("0412 345 678") == "61412345678"
    assert identity.hash_email(KEY, "A@b.com") == identity.hash_email(KEY, "a@B.com ")
    assert identity.hash_email(KEY, "a@b.com") != identity.hash_email("other", "a@b.com")


def test_identity_resolution_is_consent_first():
    idx = identity.IdentityIndex(KEY, [
        crm("C1", loyalty="L1", email="one@x.com"),
        crm("C2", email="two@x.com", consent=True),
        crm("C3", email="three@x.com", consent=False),
        crm("C4", email="family@x.com"), crm("C5", email="family@x.com"),
        crm("C6", phone="0400000006"),
    ])
    tok, m = idx.resolve("L1", None, None)
    assert m == identity.LOYALTY_ID and tok == identity.customer_token(KEY, "C1")
    assert idx.resolve(None, identity.hash_email(KEY, "two@x.com"), None)[1] == identity.HASHED_EMAIL
    no_consent = idx.resolve(None, identity.hash_email(KEY, "three@x.com"), None)
    assert no_consent[1] == identity.UNMATCHED and no_consent[0] != identity.customer_token(KEY, "C3")
    ambiguous = idx.resolve(None, identity.hash_email(KEY, "family@x.com"), None)
    assert ambiguous[1] == identity.UNMATCHED
    assert idx.resolve(None, None, identity.hash_phone(KEY, "0400 000 006"))[1] == identity.HASHED_PHONE
    assert idx.resolve(None, None, None) == (None, identity.UNMATCHED)


# ---------------------------------------------------------------- stock state
T0 = datetime(2026, 12, 9, 0, 0, tzinfo=timezone.utc)


def mv(minutes, mtype, qty):
    return stock.Movement(T0 + timedelta(minutes=minutes), mtype, qty)


def test_stock_count_then_movements():
    s = stock.apply_batch(None, [mv(0, "COUNT", 50), mv(5, "SALE", -2), mv(6, "RECEIPT", 10)])
    assert s.on_hand == 58 and not s.low_confidence and s.last_count_at == T0


def test_movements_before_latest_count_are_ignored_and_variance_flags_low_confidence():
    s = stock.apply_batch(None, [mv(0, "COUNT", 50)])
    s = stock.apply_batch(s, [mv(10, "SALE", -5)])
    assert s.on_hand == 45
    s = stock.apply_batch(s, [mv(20, "COUNT", 30), mv(15, "SALE", -1), mv(25, "SALE", -2)])
    # expected at count = 45 - 1 = 44, counted 30 -> variance 14 > max(2, 4.4)
    assert s.on_hand == 28 and s.low_confidence
    s = stock.apply_batch(s, [mv(19, "SALE", -3)])          # late movement before the count: already counted
    assert s.on_hand == 28
    s = stock.apply_batch(s, [mv(40, "COUNT", 28)])
    assert not s.low_confidence


def test_small_variance_is_tolerated():
    s = stock.apply_batch(None, [mv(0, "COUNT", 100), mv(1, "SALE", -10)])
    s = stock.apply_batch(s, [mv(2, "COUNT", 82)])           # expected 90, |8| <= 9
    assert not s.low_confidence
