"""Synthetic places so the map has something to search.

Names and positions are made up: most places cluster around a few
Vietnamese city centres (dense cores, thinner edges), the rest are spread
thinly across the country. Generation is seeded, so every run is the same.
"""
import io
import math
import random

from .config import CATEGORIES

CITIES = [  # (name, lat, lng, share, spread_km)
    ("Hà Nội", 21.0285, 105.8542, 0.34, 6.0),
    ("TP HCM", 10.7769, 106.7009, 0.36, 7.0),
    ("Đà Nẵng", 16.0544, 108.2022, 0.10, 4.0),
    ("Hải Phòng", 20.8449, 106.6881, 0.07, 4.0),
    ("Cần Thơ", 10.0452, 105.7469, 0.05, 3.5),
]
WORDS = {
    "an-uong": ["Quán", "Bếp", "Nhà hàng", "Lẩu", "Bún", "Cơm"],
    "ca-phe": ["Cà phê", "Trà", "Góc", "Hiên"],
    "khach-san": ["Khách sạn", "Nhà nghỉ", "Homestay"],
    "cay-xang": ["Cây xăng", "Trạm nhiên liệu"],
    "sieu-thi": ["Siêu thị", "Cửa hàng tiện lợi", "Chợ mini"],
    "tiem-thuoc": ["Nhà thuốc", "Quầy thuốc"],
}
TAILS = ["Mây", "Gió", "Sen", "Lúa", "Phố", "Ngõ", "Sông", "Nắng", "Đồi", "Bến", "Cầu", "Hồ", "Lá", "Hạt", "Muối"]
CAT_WEIGHTS = [("an-uong", 40), ("ca-phe", 25), ("khach-san", 8), ("cay-xang", 6), ("sieu-thi", 12), ("tiem-thuoc", 9)]


def generate(n: int, seed: int = 15):
    rnd = random.Random(seed)
    cats = [c for c, w in CAT_WEIGHTS for _ in range(w)]
    for i in range(n):
        r = rnd.random()
        acc = 0.0
        city = None
        for c in CITIES:
            acc += c[3]
            if r < acc:
                city = c
                break
        if city:
            # Distance from the centre: mostly close, with a long tail.
            d_km = abs(rnd.gauss(0, city[4])) * (1 if rnd.random() < 0.8 else 2.5)
            ang = rnd.uniform(0, 2 * math.pi)
            lat = city[1] + (d_km / 111.32) * math.sin(ang)
            lng = city[2] + (d_km / (111.32 * math.cos(math.radians(city[1])))) * math.cos(ang)
        else:  # countryside, roughly inside Vietnam's latitude range
            lat = rnd.uniform(8.8, 23.3)
            lng = rnd.uniform(102.3, 109.4) if lat > 17 else rnd.uniform(104.5, 109.3)
        cat = rnd.choice(cats)
        name = f"{rnd.choice(WORDS[cat])} {rnd.choice(TAILS)} {rnd.randint(1, 999)}"
        rating = round(min(5.0, max(1.0, rnd.gauss(4.0, 0.6))), 1)
        yield name, cat, round(lat, 6), round(lng, 6), rating


def copy_rows(n: int) -> io.StringIO:
    buf = io.StringIO()
    for name, cat, lat, lng, rating in generate(n):
        buf.write(f"{name}\t{cat}\t{lat}\t{lng}\t{rating}\n")
    buf.seek(0)
    return buf


assert set(CATEGORIES) == {c for c, _ in CAT_WEIGHTS}
