from app import config, dag, media, signing


def test_signature_matches_go():
    # Vector produced by blobstore/internal/sign with secret "k".
    q = signing._mac("POST", "raw", "v/7/source.mp4", 1700000000, b"k")
    assert q == "ef97b86500c47ddd8edf7eb3c77cc994939953fdb933da9e2bda006b3e7d1b80"


def test_signature_check():
    q = dict(p.split("=") for p in signing.query("GET", "raw", "a", 60, now=1000, secret=b"s").split("&"))
    assert signing.check("GET", "raw", "a", q["exp"], q["sig"], now=1030, secret=b"s")
    assert not signing.check("GET", "raw", "a", q["exp"], q["sig"], now=1100, secret=b"s")
    assert not signing.check("PUT", "raw", "a", q["exp"], q["sig"], now=1030, secret=b"s")
    assert not signing.check("GET", "raw", "b", q["exp"], q["sig"], now=1030, secret=b"s")


def test_ladder_never_upscales():
    assert [h for h, _ in media.ladder_for(1080)] == [240, 360, 720]
    assert [h for h, _ in media.ladder_for(360)] == [240, 360]
    assert [h for h, _ in media.ladder_for(144)] == [240]


def test_graph_is_acyclic_and_complete():
    seen, order = set(), []

    def visit(n, stack=()):
        assert n not in stack, f"cycle at {n}"
        if n in seen:
            return
        for d in dag.GRAPH[n]:
            assert d in dag.GRAPH
            visit(d, stack + (n,))
        seen.add(n)
        order.append(n)

    for n in dag.GRAPH:
        visit(n)
    assert order[0] == "inspect" and order[-1] == "publish"
    assert set(dag.GRAPH["package"]) == {f"r{h}" for h, _ in config.LADDER}


def test_master_playlist():
    text = media.master_playlist([
        {"height": 720, "width": 1280, "avg_bps": 2_000_000, "peak_bps": 2_400_000},
        {"height": 240, "width": 426, "avg_bps": 380_000, "peak_bps": 450_000},
    ], True)
    lines = text.splitlines()
    assert lines[0] == "#EXTM3U"
    assert lines[3].startswith("#EXT-X-STREAM-INF:BANDWIDTH=495000,") and "RESOLUTION=426x240" in lines[3]
    assert lines[4] == "240p/index.m3u8" and lines[6] == "720p/index.m3u8"
