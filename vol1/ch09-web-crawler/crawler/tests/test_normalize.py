from crawl.normalize import normalize


def test_same_page_many_spellings():
    want = "http://shop.test/product/3?a=1&b=2"
    for raw in [
        "HTTP://SHOP.TEST:80/product/3?b=2&a=1",
        "http://shop.test/product/3?a=1&b=2#reviews",
        "http://shop.test/product/./x/../3?utm_source=mail&a=1&b=2",
        "http://shop.test//product//3?b=2&a=1&utm_campaign=y",
    ]:
        assert normalize(raw) == want, raw


def test_relative_and_rejects():
    assert normalize("/post/2", "http://blog.test/post/1") == "http://blog.test/post/2"
    assert normalize("../x", "http://blog.test/a/b/") == "http://blog.test/a/x"
    assert normalize("javascript:alert(1)") is None
    assert normalize("mailto:a@b.c") is None
    assert normalize("ftp://x.test/file") is None
    assert normalize("http://x.test/" + "a" * 400) is None
    assert normalize("http://x.test:8080/") == "http://x.test:8080/"
