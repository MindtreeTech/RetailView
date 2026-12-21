from datetime import date

from simulator.catalog import CATEGORIES, ONLINE_ID, build_catalog
from simulator.history import expected_category_revenue


def _cat(seed: int = 42):
    return build_catalog(stores=12, products=300, suppliers=10, customers=1500, events_per_second=20,
                         seed=seed, today=date(2026, 12, 1))


def test_catalog_is_deterministic():
    a, b = _cat(), _cat()
    assert [p.name for p in a.products.values()] == [p.name for p in b.products.values()]
    assert [c.email for c in a.customers] == [c.email for c in b.customers]


def test_identifiers_follow_contract():
    cat = _cat()
    assert cat.locations[101].region == "NSW" and cat.locations[101].is_pilot
    assert cat.locations[ONLINE_ID].type == "ONLINE"
    assert {950, 951, 952, 953, 954} <= set(cat.locations)
    assert all(p.product_id.startswith("P") and len(p.product_id) == 7 for p in cat.products.values())
    assert {p.category for p in cat.products.values()} == set(CATEGORIES)
    assert any(l.is_legacy_pos for l in cat.locations.values())
    assert all(c.email.endswith("@example.com") for c in cat.customers)


def test_category_revenue_follows_weights():
    cat = _cat()
    rev = expected_category_revenue(cat)
    totals = {c: sum(loc.get(c, (0, 0, 0))[0] for loc in rev.values()) for c in CATEGORIES}
    assert max(totals, key=totals.get) in ("Home", "Apparel")
    assert totals["Home"] > totals["Beauty"]


def test_online_share_is_about_27_percent():
    cat = _cat()
    rev = expected_category_revenue(cat)
    online = sum(v[0] for v in rev[ONLINE_ID].values())
    total = sum(v[0] for loc in rev.values() for v in loc.values())
    assert 0.18 < online / total < 0.36
