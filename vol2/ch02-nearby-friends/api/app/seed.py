"""Deterministic made-up people and friendships, mostly around Hà Nội.

Users 1..20 are demo users in central Hà Nội with many friends among the
users the simulator moves (21 upward), so the map is lively right away.
"""
import math
import random

FAMILY = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Vũ", "Đặng", "Bùi", "Đỗ", "Ngô", "Dương", "Lý"]
GIVEN = [
    "An", "Bình", "Châu", "Dũng", "Giang", "Hà", "Hải", "Hằng", "Hiếu", "Hoa", "Huy", "Khánh",
    "Lan", "Linh", "Long", "Mai", "Minh", "Nam", "Ngọc", "Nhung", "Phong", "Phương", "Quân",
    "Quỳnh", "Sơn", "Tâm", "Thảo", "Thắng", "Trang", "Trung", "Tú", "Tuấn", "Vân", "Việt", "Yến",
]
CENTRES = [  # (lat, lng, spread in km, share)
    (21.0285, 105.8542, 4.0, 0.70),  # Hà Nội
    (10.7769, 106.7009, 5.0, 0.20),  # TP HCM
    (16.0544, 108.2022, 3.0, 0.10),  # Đà Nẵng
]
HANOI = CENTRES[0]


def _around(rng: random.Random, lat: float, lng: float, km: float) -> tuple[float, float]:
    dy = rng.gauss(0, km) / 111.32
    dx = rng.gauss(0, km) / (111.32 * math.cos(math.radians(lat)))
    return round(lat + dy, 6), round(lng + dx, 6)


def users(n: int, demo: int, seed: int = 7):
    rng = random.Random(seed)
    for uid in range(1, n + 1):
        name = f"{rng.choice(FAMILY)} {rng.choice(GIVEN)}"
        if uid <= demo:
            lat, lng = _around(rng, HANOI[0], HANOI[1], 1.5)
        else:
            r, acc = rng.random(), 0.0
            for lat0, lng0, km, share in CENTRES:
                acc += share
                if r <= acc:
                    lat, lng = _around(rng, lat0, lng0, km)
                    break
        yield uid, name, lat, lng


def friendships(n: int, demo: int, seed: int = 11):
    """Pairs (a, b) with a < b. Demo users get 60 friends among the first
    ~800 simulated users; everyone else gets a handful of random friends."""
    rng = random.Random(seed)
    pairs: set[tuple[int, int]] = set()
    pool = list(range(demo + 1, min(n, demo + 800) + 1))
    for uid in range(1, demo + 1):
        for f in rng.sample(pool, min(60, len(pool))):
            pairs.add((min(uid, f), max(uid, f)))
        for f in rng.sample(range(1, demo + 1), 3):  # demo users know each other a bit
            if f != uid:
                pairs.add((min(uid, f), max(uid, f)))
    for uid in range(demo + 1, n + 1):
        for _ in range(rng.randint(3, 15)):
            f = rng.randint(demo + 1, n)
            if f != uid:
                pairs.add((min(uid, f), max(uid, f)))
    return sorted(pairs)
