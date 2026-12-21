"""Deterministic master data and the demand model shared by history generation and live streaming.

Everything here is derived from the seed, so a restarted simulator rebuilds identical master data.
All names are fictional.
"""
from __future__ import annotations

import random
from dataclasses import dataclass, field
from datetime import date, timedelta

# Category: (sales weight, target gross margin, (min price, max price), subcategory -> product nouns)
CATEGORIES: dict[str, tuple[float, float, tuple[float, float], dict[str, list[str]]]] = {
    "Home": (1.28, 0.41, (15, 220), {
        "Bedding": ["Linen sheet set", "Quilt cover", "Pillow pair", "Electric blanket"],
        "Bath": ["Bath towel", "Bath mat", "Hand towel set"],
        "Decor": ["Table lamp", "Throw cushion", "Wall mirror", "Scented candle"],
        "Storage": ["Storage basket", "Shoe rack", "Laundry hamper"]}),
    "Apparel": (1.11, 0.46, (12, 180), {
        "Womens": ["Linen shirt", "Midi dress", "Knit cardigan"],
        "Mens": ["Chino pant", "Polo shirt", "Winter jacket"],
        "Kids": ["Kids hoodie", "Kids pyjamas"],
        "Footwear": ["Running shoe", "Canvas sneaker", "Sandal"]}),
    "Electronics": (0.96, 0.22, (25, 900), {
        "Audio": ["Wireless earbuds", "Bluetooth speaker", "Soundbar"],
        "Small appliances": ["Air fryer", "Kettle", "Toaster", "Stick vacuum"],
        "Computing": ["Laptop sleeve", "Wireless mouse", "USB-C hub"],
        "Phones": ["Phone charger", "Power bank", "Phone case"]}),
    "Outdoor": (0.84, 0.39, (20, 450), {
        "Camping": ["Camping stove", "Dome tent", "Sleeping bag", "Camp chair"],
        "Garden": ["Garden hose", "Pruning shears", "Planter pot"],
        "BBQ": ["BBQ tool set", "Portable BBQ"],
        "Furniture": ["Outdoor setting", "Sun lounger"]}),
    "Beauty": (0.63, 0.48, (8, 95), {
        "Skincare": ["Face serum", "Moisturiser", "Sunscreen SPF50"],
        "Fragrance": ["Eau de parfum", "Body mist"],
        "Haircare": ["Shampoo", "Conditioner", "Hair dryer"],
        "Makeup": ["Lip tint", "Mascara"]}),
    "Toys": (0.45, 0.35, (10, 130), {
        "Games": ["Board game", "Jigsaw puzzle"],
        "Construction": ["Building blocks set", "Marble run"],
        "Outdoor play": ["Scooter", "Water blaster"]}),
    "Kitchen": (0.55, 0.40, (8, 250), {
        "Cookware": ["Frypan 28cm", "Saucepan set", "Cast iron pot"],
        "Tableware": ["Dinner set", "Glass tumbler set"],
        "Utensils": ["Knife block", "Utensil set"]}),
    "Sports": (0.50, 0.38, (12, 350), {
        "Fitness": ["Yoga mat", "Dumbbell pair", "Resistance bands"],
        "Cycling": ["Bike helmet", "Bike light set"],
        "Team sports": ["Football", "Cricket bat"]}),
}
CATEGORY_GROWTH = {"Home": 0.071, "Apparel": 0.038, "Electronics": 0.012, "Outdoor": 0.064,
                   "Beauty": -0.015, "Toys": 0.02, "Kitchen": 0.03, "Sports": 0.04}
VARIANTS = ["S", "M", "L", "XL", "Queen", "King", "5L", "Blue", "Black", "White", "Natural", "Twin pack", "40", "42", "44"]
BRANDS = ["Harbour & Co", "Coastline", "Kestrel", "Wattle Lane", "Southerly", "Ironbark", "Saltbush", "Lumen",
          "Tasman", "Driftwood", "Redgum", "Bluewren"]
SUPPLIER_PREFIX = ["Southern Cross", "Banksia", "Harbourside", "Outback", "Coral Coast", "Eureka", "Tidewater",
                   "Murray", "Pacific Rim", "Sunburnt", "Gondwana", "Bellbird", "Lyrebird", "Stringybark"]

REGIONS = [("NSW", 0.32), ("VIC", 0.26), ("QLD", 0.20), ("WA", 0.10), ("SA", 0.07), ("TAS", 0.025), ("ACT", 0.025)]
SUBURBS = {
    "NSW": ["Bondi Junction", "Parramatta", "Chatswood", "Penrith", "Castle Hill", "Miranda", "Hornsby", "Liverpool",
            "Burwood", "Macquarie Park", "Newcastle", "Wollongong", "Blacktown", "Hurstville"],
    "VIC": ["Chadstone", "Doncaster", "Highpoint", "Southland", "Fountain Gate", "Geelong", "Ringwood", "Epping",
            "Werribee", "Box Hill", "Ballarat"],
    "QLD": ["Chermside", "Carindale", "Indooroopilly", "Robina", "Toowoomba", "Cairns", "Townsville", "North Lakes",
            "Garden City"],
    "WA": ["Morley", "Joondalup", "Booragoon", "Karrinyup", "Midland", "Rockingham"],
    "SA": ["Marion", "Tea Tree Plaza", "Westfield West Lakes", "Elizabeth", "Burnside"],
    "TAS": ["Hobart", "Launceston", "Glenorchy"],
    "ACT": ["Belconnen", "Woden", "Tuggeranong"],
}
DCS = [(950, "Sydney DC", "NSW"), (951, "Melbourne DC", "VIC"), (952, "Brisbane DC", "QLD"),
       (953, "Adelaide DC", "SA"), (954, "Perth DC", "WA")]
REGION_DC = {"NSW": 950, "ACT": 950, "VIC": 951, "TAS": 951, "QLD": 952, "SA": 953, "WA": 954}
ONLINE_ID = 900

FORMATS = [("SUPERSTORE", 0.2, 1.6, 0.95), ("STANDARD", 0.5, 1.0, 0.75), ("COMPACT", 0.3, 0.6, 0.5)]  # name, share, sales weight, range share

# Sydney-time hourly demand profiles (index = local hour).
STORE_PROFILE = [0.01, 0.005, 0.005, 0.005, 0.005, 0.01, 0.03, 0.12, 0.45, 0.75, 0.9, 1.0,
                 1.0, 0.95, 0.9, 0.85, 0.85, 0.8, 0.7, 0.55, 0.4, 0.2, 0.05, 0.02]
ONLINE_PROFILE = [0.25, 0.15, 0.1, 0.08, 0.08, 0.12, 0.25, 0.45, 0.6, 0.7, 0.75, 0.8,
                  0.85, 0.8, 0.75, 0.75, 0.8, 0.85, 0.95, 1.0, 1.0, 0.9, 0.7, 0.45]
WEEKDAY_FACTOR = [0.9, 0.88, 0.92, 0.98, 1.08, 1.2, 1.05]   # Monday..Sunday
LINES_PER_TXN = 2.2      # 1 + Poisson(1.2)
UNITS_PER_LINE = 1.25    # 1: 80%, 2: 15%, 3: 5%
RETURN_SHARE = 0.02
PROMO_SHARE = 0.10
ONLINE_REVENUE_SHARE = 0.27

ARCHETYPES = {  # name: (share, visits per year, basket, preferred categories)
    "LOYAL": (0.15, 14, 75.0, ["Home", "Kitchen", "Toys"]),
    "STYLE": (0.15, 8, 72.0, ["Apparel", "Beauty"]),
    "VALUE": (0.28, 6, 42.0, ["Home", "Kitchen", "Beauty"]),
    "OCCASIONAL": (0.24, 2, 110.0, ["Electronics", "Toys", "Outdoor"]),
    "AT_RISK": (0.18, 4, 60.0, ["Apparel", "Home"]),
}
FIRST_NAMES = ["Olivia", "Jack", "Charlotte", "Noah", "Amelia", "William", "Isla", "Oliver", "Mia", "Leo", "Ava",
               "Henry", "Grace", "Thomas", "Chloe", "Lucas", "Zoe", "Ethan", "Ruby", "Lachlan", "Aria", "Harrison"]
LAST_NAMES = ["Smith", "Jones", "Williams", "Brown", "Wilson", "Taylor", "Nguyen", "Johnson", "Martin", "White",
              "Anderson", "Walker", "Thompson", "Kelly", "Harris", "Ryan", "Lee", "King", "Patel", "Chen"]


@dataclass
class Location:
    location_id: int
    name: str
    type: str          # STORE | ONLINE | DC
    region: str
    format: str
    is_pilot: bool = False
    is_legacy_pos: bool = False
    weight: float = 0.0            # share of company revenue (selling locations)
    growth: float = 0.0            # sales growth vs last year
    conversion: float = 0.2


@dataclass
class Supplier:
    supplier_id: str
    name: str
    category: str
    fill_rate: float
    on_time: float
    quality_returns: float
    lead_time_days: int


@dataclass
class Product:
    product_id: str
    name: str
    category: str
    subcategory: str
    brand: str
    supplier_id: str
    unit_cost: float
    unit_price: float
    unit_share: float = 0.0        # share of company unit demand


@dataclass
class Customer:
    customer_id: str
    loyalty_id: str | None
    email: str
    phone: str | None
    first_name: str
    last_name: str
    state: str
    joined_date: date
    archetype: str
    consent_marketing: bool
    consent_matching: bool


@dataclass
class Promotion:
    promotion_id: str
    name: str
    start_date: date
    end_date: date
    discount_pct: float


@dataclass
class Catalog:
    locations: dict[int, Location]
    suppliers: dict[str, Supplier]
    products: dict[str, Product]
    ranging: dict[int, list[str]]                  # location -> ranged product ids
    range_cum_weights: dict[int, list[float]]      # cumulative unit-demand weights aligned with ranging
    customers: list[Customer]
    promotions: list[Promotion]
    daily_txns: float                              # average transactions per day, all locations
    demand: dict[tuple[str, int], float] = field(default_factory=dict)   # (product, location) -> units per day

    @property
    def selling_locations(self) -> list[Location]:
        return [l for l in self.locations.values() if l.type in ("STORE", "ONLINE")]

    def dc_for(self, location: Location) -> int:
        return REGION_DC.get(location.region, 950)


def _profile(loc_type: str) -> list[float]:
    return ONLINE_PROFILE if loc_type == "ONLINE" else STORE_PROFILE


def hourly_rate_factor(locations: list[Location], hour: int) -> float:
    """Relative company transaction rate at a Sydney hour."""
    return sum(l.weight * _profile(l.type)[hour] for l in locations)


def location_hour_weights(locations: list[Location], hour: int) -> list[float]:
    return [l.weight * _profile(l.type)[hour] for l in locations]


def build_catalog(*, stores: int, products: int, suppliers: int, customers: int,
                  events_per_second: float, seed: int, today: date) -> Catalog:
    rng = random.Random(seed)

    # ---------------------------------------------------------------- locations
    locs: dict[int, Location] = {}
    used: set[str] = set()
    regions = [r for r, _ in REGIONS]
    reg_w = [w for _, w in REGIONS]
    for i in range(stores):
        loc_id = 101 + i
        region = "NSW" if i == 0 else rng.choices(regions, reg_w)[0]
        names = [s for s in SUBURBS[region] if s not in used] or SUBURBS[region]
        suburb = rng.choice(names)
        name = suburb if suburb not in used else f"{suburb} {loc_id}"
        used.add(suburb)
        fmt, _, sw, _ = rng.choices(FORMATS, [f[1] for f in FORMATS])[0]
        locs[loc_id] = Location(
            location_id=loc_id, name=name, type="STORE", region=region, format=fmt,
            is_legacy_pos=(i % 10 == 7), weight=sw * rng.uniform(0.85, 1.15),
            growth=rng.gauss(0.03, 0.045), conversion=rng.uniform(0.16, 0.25))
    pilots = [101] + rng.sample([l for l in locs if l != 101 and not locs[l].is_legacy_pos], k=min(5, max(0, stores - 1)))
    for p in pilots:
        locs[p].is_pilot = True
    store_total = sum(l.weight for l in locs.values())
    online_weight = ONLINE_REVENUE_SHARE / (1 - ONLINE_REVENUE_SHARE) * store_total
    locs[ONLINE_ID] = Location(ONLINE_ID, "Online", "ONLINE", "NATIONAL", "ONLINE", weight=online_weight,
                               growth=0.115, conversion=0.034)
    for dc_id, dc_name, dc_region in DCS:
        locs[dc_id] = Location(dc_id, dc_name, "DC", dc_region, "DC")
    total_w = sum(l.weight for l in locs.values())
    for l in locs.values():
        l.weight = l.weight / total_w if total_w else 0.0

    # ---------------------------------------------------------------- suppliers
    cats = list(CATEGORIES)
    cat_w = [CATEGORIES[c][0] for c in cats]
    sups: dict[str, Supplier] = {}
    sup_by_cat: dict[str, list[str]] = {c: [] for c in cats}
    for i in range(suppliers):
        cat = cats[i] if i < len(cats) else rng.choices(cats, cat_w)[0]
        sid = f"SUP{i + 1:03d}"
        quality = rng.random()
        if quality < 0.15:      # weak suppliers end up on Watch / Review
            fill, on_time, qr = rng.uniform(0.86, 0.94), rng.uniform(0.80, 0.90), rng.uniform(0.015, 0.03)
        elif quality < 0.55:
            fill, on_time, qr = rng.uniform(0.95, 0.985), rng.uniform(0.91, 0.96), rng.uniform(0.006, 0.016)
        else:
            fill, on_time, qr = rng.uniform(0.975, 0.997), rng.uniform(0.94, 0.99), rng.uniform(0.002, 0.01)
        sups[sid] = Supplier(sid, f"{SUPPLIER_PREFIX[i % len(SUPPLIER_PREFIX)]} {cat}" + (f" {i // len(SUPPLIER_PREFIX) + 1}" if i >= len(SUPPLIER_PREFIX) else ""),
                             cat, fill, on_time, qr, rng.randint(7, 26))
        sup_by_cat[cat].append(sid)

    # ---------------------------------------------------------------- products
    prods: dict[str, Product] = {}
    counts = {c: max(1, round(products * CATEGORIES[c][0] / sum(cat_w))) for c in cats}
    pid = 0
    for cat in cats:
        weight, margin, (pmin, pmax), subs = CATEGORIES[cat]
        n = counts[cat]
        pops = [1 / (r + 1) ** 0.9 for r in range(n)]
        rng.shuffle(pops)
        pop_total = sum(pops)
        items = []
        for k in range(n):
            pid += 1
            sub = rng.choice(list(subs))
            noun = rng.choice(subs[sub])
            price = round(min(pmax, max(pmin, rng.lognormvariate(0, 0.6) * (pmin + pmax) / 4)), 0) - 0.05
            cost = round(price * (1 - margin) * rng.uniform(0.9, 1.1), 2)
            items.append(Product(f"P{pid:06d}", f"{noun} {rng.choice(VARIANTS)}", cat, sub, rng.choice(BRANDS),
                                 rng.choice(sup_by_cat[cat] or list(sups)), cost, price))
        # unit share so that category revenue share follows the category weight
        cat_share = weight / sum(cat_w)
        for k, p in enumerate(items):
            # revenue share of the category = cat_share; units are revenue / price
            p.unit_share = cat_share * (pops[k] / pop_total) / p.unit_price
            prods[p.product_id] = p
    share_total = sum(p.unit_share for p in prods.values())
    for p in prods.values():
        p.unit_share /= share_total

    # ---------------------------------------------------------------- ranging + demand
    sell = [l for l in locs.values() if l.type in ("STORE", "ONLINE")]
    plist = sorted(prods.values(), key=lambda p: -p.unit_share)
    ranging: dict[int, list[str]] = {}
    for l in locs.values():
        if l.type in ("ONLINE", "DC"):
            ranging[l.location_id] = [p.product_id for p in plist]
            continue
        share = next(f[3] for f in FORMATS if f[0] == l.format)
        chosen = [p.product_id for i, p in enumerate(plist) if rng.random() < min(1.0, share * (1.25 if i < len(plist) * 0.3 else 0.9))]
        ranging[l.location_id] = chosen

    # transactions per day: average over the week of the hourly profile
    peak = max(hourly_rate_factor(sell, h) for h in range(24))
    day_factor = sum(hourly_rate_factor(sell, h) for h in range(24)) / peak * 3600
    daily_txns = events_per_second * day_factor * (sum(WEEKDAY_FACTOR) / 7) / max(WEEKDAY_FACTOR)
    units_per_day = daily_txns * LINES_PER_TXN * UNITS_PER_LINE

    demand: dict[tuple[str, int], float] = {}
    cum_weights: dict[int, list[float]] = {}
    sell_w = sum(l.weight * sum(_profile(l.type)) for l in sell)
    for l in sell:
        ids = ranging[l.location_id]
        loc_units = units_per_day * l.weight * sum(_profile(l.type)) / sell_w
        tot = sum(prods[i].unit_share for i in ids)
        acc, cum = 0.0, []
        for i in ids:
            acc += prods[i].unit_share
            cum.append(acc)
            demand[(i, l.location_id)] = loc_units * prods[i].unit_share / tot
        cum_weights[l.location_id] = cum
    for dc_id, _, dc_region in DCS:          # DCs replenish their region's stores
        served = [l for l in sell if l.type == "STORE" and REGION_DC.get(l.region) == dc_id]
        if dc_id == 950:
            served.append(locs[ONLINE_ID])
        for pid_ in ranging[dc_id]:
            demand[(pid_, dc_id)] = sum(demand.get((pid_, s.location_id), 0.0) for s in served)
    cum_weights.update({l.location_id: [] for l in locs.values() if l.type == "DC"})

    # ---------------------------------------------------------------- customers
    custs: list[Customer] = []
    states = [r for r, _ in REGIONS]
    arch_names = list(ARCHETYPES)
    arch_w = [ARCHETYPES[a][0] for a in arch_names]
    for i in range(customers):
        first, last = rng.choice(FIRST_NAMES), rng.choice(LAST_NAMES)
        email = f"{first}.{last}{i}@example.com".lower()
        if custs and rng.random() < 0.005:   # shared household email -> ambiguous match
            email = rng.choice(custs).email
        custs.append(Customer(
            customer_id=f"C{i + 1:07d}",
            loyalty_id=f"L{i + 1:07d}" if rng.random() < 0.85 else None,
            email=email,
            phone=f"04{rng.randint(10_000_000, 99_999_999)}" if rng.random() < 0.7 else None,
            first_name=first, last_name=last, state=rng.choices(states, reg_w)[0],
            joined_date=today - timedelta(days=rng.randint(30, 2500)),
            archetype=rng.choices(arch_names, arch_w)[0],
            consent_marketing=rng.random() < 0.71, consent_matching=rng.random() < 0.80))

    promos = []
    for i in range(30):
        start = today - timedelta(days=rng.randint(-20, 380))
        promos.append(Promotion(f"PR{i + 1:03d}", f"{rng.choice(cats)} {rng.choice(['sale', 'clearance', 'bonus buy', 'members deal'])}",
                                start, start + timedelta(days=rng.randint(7, 28)), round(rng.choice([0.1, 0.15, 0.2, 0.25, 0.3]), 2)))

    return Catalog(locations=locs, suppliers=sups, products=prods, ranging=ranging, range_cum_weights=cum_weights,
                   customers=custs, promotions=promos, daily_txns=daily_txns, demand=demand)
