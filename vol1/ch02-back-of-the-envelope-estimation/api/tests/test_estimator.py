import math

import pytest

from app import availability
from app.estimator import Scenario, estimate
from app.presets import PRESETS
from app.units import fmt_bytes, powers_of_two, round_sig


def step(e, key):
    return next(s for s in e.steps if s.key == key)


def simple(**kw):
    base = dict(daily_active_users=86_400, writes_per_user_per_day=1, reads_per_user_per_day=10,
                record_bytes=1000, response_bytes=100, peak_factor=2, retention_years=1,
                replication_factor=1, cache_hot_fraction=0.5, server_qps_capacity=10, target_utilization=0.5)
    base.update(kw)
    return Scenario(**base)


def test_qps_uses_86400_seconds():
    e = estimate(simple())
    assert step(e, "write_qps").value == pytest.approx(1)
    assert step(e, "read_qps").value == pytest.approx(10)
    assert step(e, "peak_read_qps").value == pytest.approx(20)


def test_storage_bandwidth_cache():
    e = estimate(simple(media_fraction=0.5, media_bytes=2000))
    # each write: 1000 B record + 0.5 * 2000 B media = 2000 B
    assert step(e, "bytes_per_write").value == pytest.approx(2000)
    assert step(e, "storage_per_day").value == pytest.approx(86_400 * 2000)
    assert step(e, "storage_total").value == pytest.approx(86_400 * 2000 * 365)
    assert step(e, "egress_bps").value == pytest.approx(10 * 100)
    assert step(e, "cache_bytes").value == pytest.approx(864_000 * 100 * 0.5)


def test_servers_have_a_floor_of_two_and_round_up():
    assert step(estimate(simple()), "app_servers").value == 5  # 22 / (10*0.5) = 4.4 -> 5
    tiny = simple(daily_active_users=10)
    assert step(estimate(tiny), "app_servers").value == 2


def test_napkin_is_close_but_not_equal():
    e = estimate(PRESETS["social-feed"])
    s = step(e, "write_qps")
    assert s.napkin_value != s.value
    assert abs(s.napkin_error_pct) < 50


def test_read_only_ratio_is_infinite_but_serialisable():
    e = estimate(simple(writes_per_user_per_day=0))
    r = step(e, "read_write_ratio")
    assert r.value == -1 and "∞" in r.display


@pytest.mark.parametrize("name", sorted(PRESETS))
def test_every_preset_runs(name):
    e = estimate(PRESETS[name])
    assert len(e.steps) == 16
    assert all(math.isfinite(s.value) for s in e.steps)


def test_units():
    assert round_sig(86_400) == 90_000
    assert round_sig(0.0234, 2) == 0.023
    assert fmt_bytes(1_500_000) == "1.5 MB"
    assert fmt_bytes(1_572_864, binary=True) == "1.5 MiB"
    rows = powers_of_two()
    assert rows[1]["exact"] == 1024 and rows[1]["binary_unit"] == "KiB"


def test_availability():
    three = availability.downtime(99.9)
    assert three["year"]["seconds"] == pytest.approx(365 * 86_400 * 0.001)
    # two components at 99.9% in series are worse than either alone
    assert availability.serial(99.9, 99.9) == pytest.approx(99.8001)
    # two redundant copies of a 99% component
    assert availability.parallel(99, 2) == pytest.approx(99.99)
    with pytest.raises(ValueError):
        availability.downtime(100)
