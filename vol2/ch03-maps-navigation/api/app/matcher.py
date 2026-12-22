"""Map matching: which road segment is a GPS reading on?

Every directed segment goes into a grid of ~100 m cells. A reading looks in
its cell and the eight around it, and takes the closest segment that runs in
the same direction the car was moving. A real matcher looks at the whole
trace (hidden Markov model); this one looks at two readings at a time.
"""
from __future__ import annotations

import json
import math
import urllib.request
from dataclasses import dataclass

CELL = 0.001  # degrees, about 110 m north-south
M_LAT = 111_320.0


@dataclass(frozen=True)
class Seg:
    tile: str
    id: int
    a: tuple[float, float]
    b: tuple[float, float]
    limit: float
    name: str


def fetch_json(url: str):
    with urllib.request.urlopen(url, timeout=10) as resp:
        return json.load(resp)


class Matcher:
    def __init__(self, segs: list[Seg]):
        self.segs = segs
        self.grid: dict[tuple[int, int], list[Seg]] = {}
        for s in segs:
            la0, la1 = sorted((s.a[0], s.b[0]))
            ln0, ln1 = sorted((s.a[1], s.b[1]))
            for i in range(math.floor(la0 / CELL), math.floor(la1 / CELL) + 1):
                for j in range(math.floor(ln0 / CELL), math.floor(ln1 / CELL) + 1):
                    self.grid.setdefault((i, j), []).append(s)

    @classmethod
    def from_store(cls, base: str) -> "Matcher":
        manifest = fetch_json(f"{base}/manifest.json")
        tiles = {t: fetch_json(f"{base}/{t}.json") for t in manifest["tiles"]}
        pos = {}
        for body in tiles.values():
            for nid, lat, lng in body["nodes"]:
                pos[nid] = (lat, lng)
        segs = []
        for t, body in tiles.items():
            for eid, a, b, _to_tile, _len, limit, _cls, name in body["edges"]:
                segs.append(Seg(t, eid, pos[a], pos[b], limit, name))
        return cls(segs)

    def match(self, prev: tuple[float, float], cur: tuple[float, float], max_m: float = 35) -> Seg | None:
        mid = ((prev[0] + cur[0]) / 2, (prev[1] + cur[1]) / 2)
        kx = M_LAT * math.cos(math.radians(mid[0]))
        move = ((cur[1] - prev[1]) * kx, (cur[0] - prev[0]) * M_LAT)
        ci, cj = math.floor(mid[0] / CELL), math.floor(mid[1] / CELL)
        best, best_d = None, max_m
        for i in (ci - 1, ci, ci + 1):
            for j in (cj - 1, cj, cj + 1):
                for s in self.grid.get((i, j), ()):
                    ax, ay = (s.a[1] - mid[1]) * kx, (s.a[0] - mid[0]) * M_LAT
                    bx, by = (s.b[1] - mid[1]) * kx, (s.b[0] - mid[0]) * M_LAT
                    dx, dy = bx - ax, by - ay
                    if dx * move[0] + dy * move[1] <= 0:
                        continue  # the segment points the other way
                    L2 = dx * dx + dy * dy or 1e-9
                    t = max(0.0, min(1.0, -(ax * dx + ay * dy) / L2))
                    d = math.hypot(ax + t * dx, ay + t * dy)
                    if d < best_d:
                        best, best_d = s, d
        return best


def dist_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * 6_371_000 * math.asin(math.sqrt(h))
