"""Cuts the road network into routing tiles: small files, one per grid cell.

A route service then loads only the tiles a trip passes through, instead of
the whole country's graph. Each tile holds its own junctions and the road
segments that start at them. A segment that ends in another tile names that
tile, so the router knows which file to fetch next.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

from .city import City

TILE_DEG = 0.02  # about 2.2 km by 2.1 km here


def tile_of(lat: float, lng: float) -> str:
    return f"{math.floor(lat / TILE_DEG)}_{math.floor(lng / TILE_DEG)}"


def write_tiles(city: City, out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    tiles: dict[str, dict] = {}
    node_tile = {}
    for n in city.nodes:
        t = tile_of(n.lat, n.lng)
        node_tile[n.id] = t
        tiles.setdefault(t, {"tile": t, "nodes": [], "edges": []})["nodes"].append([n.id, n.lat, n.lng])
    edge_id = 0
    for e in city.edges:
        for a, b, forward in ((e.a, e.b, True), (e.b, e.a, False)):
            if e.oneway and not forward:
                continue
            # [edge id, from, to, to's tile, metres, km/h limit, class, name]
            tiles[node_tile[a]]["edges"].append([edge_id, a, b, node_tile[b], e.length, CLASS_SPEED[e.cls], e.cls, e.name])
            edge_id += 1
    for t, body in tiles.items():
        (out / f"{t}.json").write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")))
    lats = [n.lat for n in city.nodes]
    lngs = [n.lng for n in city.nodes]
    manifest = {
        "tile_deg": TILE_DEG,
        "tiles": sorted(tiles),
        "nodes": len(city.nodes),
        "edges": edge_id,
        "bbox": [min(lats), min(lngs), max(lats), max(lngs)],
        "river": city.river,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")))
    return manifest


from .city import CLASSES as CLASS_SPEED  # noqa: E402
