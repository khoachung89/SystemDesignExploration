from app.archiver import to_row


def test_to_row_keeps_raw_fields():
    f = {b"d": b'{"click_id":"c1","ad_id":"ad-01","user_id":"u1","ip":"1.2.3.4","country":"VN","ts":1000,"recv":1200}'}
    assert to_row(1, "5-0", f) == ("5-0", 1, "c1", "ad-01", "u1", "1.2.3.4", "VN", 1000, 1200)


def test_to_row_skips_garbage():
    assert to_row(0, "1-0", {b"d": b"not json"}) is None
    assert to_row(0, "1-0", {b"x": b"{}"}) is None
