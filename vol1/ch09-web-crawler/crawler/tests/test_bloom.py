from crawl.bloom import Bloom


class FakeRedis:
    def register_script(self, _):
        return None


def test_positions_are_stable_and_in_range():
    b = Bloom(FakeRedis(), bits=1 << 20, hashes=7)
    p1 = b.positions("http://blog.test/post/1")
    assert p1 == b.positions("http://blog.test/post/1")
    assert len(p1) == 7 and all(0 <= x < (1 << 20) for x in p1)
    assert p1 != b.positions("http://blog.test/post/2")


def test_false_positive_rate_grows_with_items():
    b = Bloom(FakeRedis())
    assert b.false_positive_rate(1_000) < 1e-12
    assert b.false_positive_rate(1_000_000) < 0.01
    assert b.false_positive_rate(10_000_000) > b.false_positive_rate(1_000_000)
