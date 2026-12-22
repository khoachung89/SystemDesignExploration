"""Builds a made-up city's road network, so the project needs no map download.

The city sits roughly where Hà Nội is, but its streets, names and river are
invented: a jittered grid of local streets, every sixth line an avenue, an
outer ring road, a river crossing from north-west to south-east that only
four bridges cross, a few one-way streets and some missing blocks.
Everything comes from a fixed random seed, so every run builds the same city.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

LAT0, LAT1 = 20.96, 21.10
LNG0, LNG1 = 105.76, 105.92
STEP_M = 260  # distance between neighbouring junctions
M_PER_DEG_LAT = 111_320.0


def m_per_deg_lng(lat: float) -> float:
    return M_PER_DEG_LAT * math.cos(math.radians(lat))


def dist_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Haversine distance in metres."""
    lat1, lng1, lat2, lng2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * 6_371_000 * math.asin(math.sqrt(h))


# Road classes: speed limit km/h and how the tile renderer draws them.
CLASSES = {"local": 30, "avenue": 50, "ring": 70, "bridge": 50}

FIRST = ["Hoa Sữa", "Bằng Lăng", "Phượng Vĩ", "Hoa Gạo", "Sấu", "Me", "Xoan", "Bàng", "Trúc", "Mai", "Đào", "Lựu",
         "Hồng Hà", "Sông Cầu", "Đồng Xanh", "Bãi Bồi", "Gò Đống", "Cầu Gỗ", "Cây Đa", "Giếng Nước", "Lò Gạch",
         "Lò Vôi", "Bến Đò", "Chợ Cũ", "Đình Làng", "Ao Sen", "Vườn Ổi", "Thợ Nhuộm", "Thợ Mộc", "Thợ Rèn",
         "Hàng Than", "Hàng Mây", "Hàng Thùng", "Hàng Giấy", "Nam Phố", "Bắc Phố", "Đông Tác", "Tây Hồ Mới",
         "Ngõ Trúc", "Bờ Đê"]


@dataclass
class Node:
    id: int
    lat: float
    lng: float


@dataclass
class Edge:
    a: int
    b: int
    cls: str
    name: str
    oneway: bool = False
    length: float = 0.0


@dataclass
class City:
    nodes: list[Node] = field(default_factory=list)
    edges: list[Edge] = field(default_factory=list)
    places: list[dict] = field(default_factory=list)
    river: list[tuple[float, float]] = field(default_factory=list)


def river_lat(lng: float) -> float:
    """The river: a gentle S-curve running from north-west to south-east."""
    t = (lng - LNG0) / (LNG1 - LNG0)
    return LAT1 - 0.03 - t * 0.08 + 0.012 * math.sin(t * math.pi * 2.2)


def build(seed: int = 7) -> City:
    rnd = random.Random(seed)
    city = City()
    mid_lat = (LAT0 + LAT1) / 2
    dlat = STEP_M / M_PER_DEG_LAT
    dlng = STEP_M / m_per_deg_lng(mid_lat)
    rows = int((LAT1 - LAT0) / dlat)
    cols = int((LNG1 - LNG0) / dlng)
    grid: dict[tuple[int, int], int] = {}
    centre = (mid_lat, (LNG0 + LNG1) / 2)
    radius_m = dist_m(centre, (LAT0, centre[1])) * 0.98

    def north(lat: float, lng: float) -> bool:
        return lat > river_lat(lng)

    for r in range(rows + 1):
        for c in range(cols + 1):
            lat = LAT0 + r * dlat + rnd.uniform(-0.25, 0.25) * dlat * (r % 6 != 0)
            lng = LNG0 + c * dlng + rnd.uniform(-0.25, 0.25) * dlng * (c % 6 != 0)
            if dist_m(centre, (lat, lng)) > radius_m:
                continue  # the city is round: nothing outside the ring road
            if abs(lat - river_lat(lng)) < dlat * 0.45:
                continue  # in the water
            grid[(r, c)] = len(city.nodes)
            city.nodes.append(Node(len(city.nodes), round(lat, 6), round(lng, 6)))

    row_name = {r: f"Phố {FIRST[(r * 7) % len(FIRST)]}" for r in range(rows + 1)}
    col_name = {c: f"Đường {FIRST[(c * 11 + 3) % len(FIRST)]}" for c in range(cols + 1)}

    def add(a: int, b: int, cls: str, name: str, oneway: bool = False) -> None:
        na, nb = city.nodes[a], city.nodes[b]
        city.edges.append(Edge(a, b, cls, name, oneway, round(dist_m((na.lat, na.lng), (nb.lat, nb.lng)), 1)))

    for (r, c), a in grid.items():
        for dr, dc in ((0, 1), (1, 0)):
            b = grid.get((r + dr, c + dc))
            if b is None:
                continue
            na, nb = city.nodes[a], city.nodes[b]
            if north(na.lat, na.lng) != north(nb.lat, nb.lng):
                continue  # only bridges cross the river
            avenue = (r % 6 == 0) if dr == 0 else (c % 6 == 0)
            if not avenue and rnd.random() < 0.06:
                continue  # a missing block
            name = (f"Đại lộ {FIRST[(r * 5) % len(FIRST)]}" if avenue else row_name[r]) if dr == 0 else \
                   (f"Đại lộ {FIRST[(c * 13 + 1) % len(FIRST)]}" if avenue else col_name[c])
            oneway = not avenue and rnd.random() < 0.05
            add(a, b, "avenue" if avenue else "local", name, oneway)

    # Four bridges, each on an avenue column, joining the nearest junctions on each bank.
    for i, frac in enumerate((0.2, 0.42, 0.63, 0.85)):
        c = round(cols * frac / 6) * 6
        bank = [(r, a) for (r, cc), a in grid.items() if cc == c]
        bank.sort()
        for (r1, a1), (r2, a2) in zip(bank, bank[1:]):
            n1, n2 = city.nodes[a1], city.nodes[a2]
            if north(n1.lat, n1.lng) != north(n2.lat, n2.lng):
                add(a1, a2, "bridge", f"Cầu {['Gỗ', 'Đá', 'Sắt', 'Mây'][i]}")
                break

    # Ring road: for 96 points on a circle just inside the edge of town, the
    # nearest junction; joined in a loop.
    ring: list[int] = []
    for k in range(96):
        ang = 2 * math.pi * k / 96
        ty = centre[0] + math.sin(ang) * radius_m * 0.93 / M_PER_DEG_LAT
        tx = centre[1] + math.cos(ang) * radius_m * 0.93 / m_per_deg_lng(mid_lat)
        best = min(city.nodes, key=lambda n: dist_m((n.lat, n.lng), (ty, tx)))
        if not ring or ring[-1] != best.id:
            ring.append(best.id)
    for a, b in zip(ring, ring[1:] + ring[:1]):
        if a == b:
            continue
        na, nb = city.nodes[a], city.nodes[b]
        if north(na.lat, na.lng) != north(nb.lat, nb.lng):
            add(a, b, "bridge", "Cầu Vành Đai")
        else:
            add(a, b, "ring", "Vành đai Ngoài")

    kinds = [("Chợ", 30), ("Trường", 60), ("Bệnh viện", 12), ("Công viên", 20), ("Ga", 4), ("Nhà văn hoá", 40),
             ("Bưu điện", 25), ("Sân vận động", 3), ("Thư viện", 10), ("Bến xe", 4)]
    for kind, n in kinds:
        for _ in range(n):
            node = rnd.choice(city.nodes)
            word = rnd.choice([w for w in FIRST if kind.split()[0] not in w])  # no "Chợ Chợ Cũ"
            city.places.append({"name": f"{kind} {word}", "kind": kind, "lat": node.lat, "lng": node.lng})
    city.river = [(round(river_lat(LNG0 + i * (LNG1 - LNG0) / 80), 6), round(LNG0 + i * (LNG1 - LNG0) / 80, 6)) for i in range(81)]
    return city
