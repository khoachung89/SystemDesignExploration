from crawl.robots import Robots


def test_rules_and_delay():
    r = Robots.from_text("User-agent: *\nDisallow: /cart/\nDisallow: /search\nCrawl-delay: 1\n")
    assert r.allowed("http://shop.test/product/1")
    assert not r.allowed("http://shop.test/cart/add?id=1")
    assert not r.allowed("http://shop.test/search?q=x")
    assert r.delay_s == 1.0


def test_missing_robots_allows_all():
    r = Robots.from_text("")
    assert r.allowed("http://x.test/anything")
    assert r.delay_s is None
