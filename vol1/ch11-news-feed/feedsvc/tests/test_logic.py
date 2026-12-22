from feed import logic


def test_fanout_by_mode():
    assert logic.fanout_on_write("push", 10**6, 1000)
    assert not logic.fanout_on_write("pull", 3, 1000)
    assert logic.fanout_on_write("hybrid", 999, 1000)
    assert not logic.fanout_on_write("hybrid", 1000, 1000)
    assert logic.fanout_on_write("hybrid", 10**6, 0)  # threshold 0 = nobody is a celebrity


def test_split_followees():
    pushed, pulled = logic.split_followees("hybrid", {1: 5, 6: 20000, 3: 10}, 1000)
    assert pushed == [1, 3] and pulled == [6]
    assert logic.split_followees("pull", {1: 5, 2: 5}, 1000) == ([], [1, 2])


def test_merge_orders_dedupes_and_pages():
    a = [(300, 3), (100, 1)]
    b = [(300, 3), (200, 2), (50, 9)]
    assert logic.merge([a, b], 10) == [(300, 3), (200, 2), (100, 1), (50, 9)]
    assert logic.merge([a, b], 2) == [(300, 3), (200, 2)]
    assert logic.merge([a, b], 10, before=(200, 2)) == [(100, 1), (50, 9)]
    # same millisecond: the id breaks the tie, so no post is skipped across pages
    same = [(100, 8), (100, 7), (100, 6)]
    first = logic.merge([same], 2)
    assert logic.merge([same], 2, before=first[-1]) == [(100, 6)]


def test_cursor_roundtrip():
    assert logic.decode_cursor(logic.encode_cursor((123, 45))) == (123, 45)
    assert logic.decode_cursor("bad") is None and logic.decode_cursor(None) is None


def test_token():
    t = logic.sign(42, "s3cret")
    assert logic.verify(t, "s3cret") == 42
    assert logic.verify(t, "other") is None
    assert logic.verify("43." + t.split(".")[1], "s3cret") is None
    assert logic.verify("garbage", "s3cret") is None


def test_chunk_bounds_and_percentile():
    assert logic.chunk_bounds([1, 2, 3, 4, 5], 2) == [(1, 3), (3, 5), (5, None)]
    assert logic.chunk_bounds([], 2) == []
    assert logic.percentile([5, 1, 3], 50) == 3
    assert logic.percentile([], 95) == 0.0
