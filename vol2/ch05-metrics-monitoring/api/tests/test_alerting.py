from datetime import datetime, timedelta, timezone

from app import alerting, expo


def test_parse_exposition():
    text = '''# TYPE http_requests_total counter
http_requests_total{route="/cart",status="200"} 12
# TYPE lat histogram
lat_bucket{le="0.1"} 3
lat_bucket{le="+Inf"} 5
lat_sum 0.7
lat_count 5
# TYPE mem gauge
mem 1.5e+08
weird{a="x \\"quoted\\""} NaN
'''
    rows = expo.parse(text)
    assert rows[0] == ("http_requests_total", {"route": "/cart", "status": "200"}, "counter", 12.0)
    assert rows[1][2] == "counter" and rows[1][1] == {"le": "0.1"}  # histogram parts are counters
    assert rows[5] == ("mem", {}, "gauge", 1.5e8)
    assert rows[6][1] == {"a": 'x "quoted"'} and rows[6][3] != rows[6][3]


def test_state_machine_pending_firing_resolved():
    rule = {"for_s": 30}
    t0 = datetime(2026, 1, 1, tzinfo=timezone.utc)
    lab = {"job": "checkout"}
    fp = alerting.fingerprint(lab)
    # Over the threshold for the first time: pending, nobody is told.
    ups, dels, firing, resolved = alerting.step(rule, {fp: (lab, 0.2)}, {}, t0)
    assert ups[0]["state"] == "pending" and not firing
    cur = {fp: ups[0]}
    # 20 s later: still pending.
    ups, _, firing, _ = alerting.step(rule, {fp: (lab, 0.3)}, cur, t0 + timedelta(seconds=20))
    assert ups[0]["state"] == "pending" and not firing
    # 30 s after it started: firing.
    ups, _, firing, _ = alerting.step(rule, {fp: (lab, 0.3)}, cur, t0 + timedelta(seconds=30))
    assert ups[0]["state"] == "firing" and len(firing) == 1
    cur = {fp: ups[0]}
    # Back under the threshold: resolved and removed.
    ups, dels, firing, resolved = alerting.step(rule, {}, cur, t0 + timedelta(seconds=40))
    assert dels == [fp] and len(resolved) == 1


def test_flap_never_fires():
    rule = {"for_s": 30}
    t0 = datetime(2026, 1, 1, tzinfo=timezone.utc)
    lab = {"instance": "a"}
    fp = alerting.fingerprint(lab)
    ups, *_ = alerting.step(rule, {fp: (lab, 1)}, {}, t0)
    _, dels, _, resolved = alerting.step(rule, {}, {fp: ups[0]}, t0 + timedelta(seconds=10))
    assert dels == [fp] and resolved == []  # a pending alert ends quietly


def test_render_and_silence():
    assert alerting.render("{{job}}: {{value_pct}} lỗi", {"job": "search"}, 0.123) == "search: 12.3% lỗi"
    sil = [{"matchers": {"job": "search"}}]
    assert alerting.silenced_by({"job": "search", "instance": "s-1"}, sil)
    assert alerting.silenced_by({"job": "checkout"}, sil) is None
