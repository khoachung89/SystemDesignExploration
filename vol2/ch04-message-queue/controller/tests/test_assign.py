from app.client import partition_for


def test_same_key_same_partition():
    assert {partition_for("kh0042", 6) for _ in range(20)} == {partition_for("kh0042", 6)}


def test_keys_spread():
    counts = [0] * 6
    for i in range(3000):
        counts[partition_for(f"kh{i:04d}", 6)] += 1
    assert min(counts) > 400 and max(counts) < 600
