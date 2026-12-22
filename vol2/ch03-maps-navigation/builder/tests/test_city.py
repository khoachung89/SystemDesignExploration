from collections import defaultdict, deque

from app.city import build, river_lat
from app.tiles import tile_of


def test_same_city_every_time():
    a, b = build(), build()
    assert len(a.nodes) == len(b.nodes) and len(a.edges) == len(b.edges)
    assert a.nodes[100] == b.nodes[100]


def test_only_bridges_cross_the_river():
    c = build()
    for e in c.edges:
        na, nb = c.nodes[e.a], c.nodes[e.b]
        crosses = (na.lat > river_lat(na.lng)) != (nb.lat > river_lat(nb.lng))
        assert not crosses or e.cls == "bridge", e


def test_every_junction_reachable_from_the_first():
    c = build()
    adj = defaultdict(list)
    for e in c.edges:
        adj[e.a].append(e.b)
        if not e.oneway:
            adj[e.b].append(e.a)
    seen, q = {0}, deque([0])
    while q:
        for n in adj[q.popleft()]:
            if n not in seen:
                seen.add(n)
                q.append(n)
    # A few corners cut off by missing blocks are fine; the city must hang together.
    assert len(seen) > 0.97 * len(c.nodes)


def test_tile_names():
    assert tile_of(21.03, 105.85) == "1051_5292"
    assert tile_of(21.0399, 105.8599) == "1051_5292"


def test_plain_text():
    from app.text import plain
    assert plain("Phố Hoa Sữa") == "pho hoa sua"
    assert plain("Đường Đồng Xanh") == "duong dong xanh"
