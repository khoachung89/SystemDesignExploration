from app import scoring, text


def test_display_and_fold():
    assert text.display("  Hà   Nội ") == "hà nội"
    assert text.fold("Hà Nội") == "ha noi"
    assert text.fold("ĐÀ NẴNG") == "da nang"
    # combining marks are normalised first
    assert text.display("a\u0300") == "à"
    assert not text.valid("   ") and not text.valid("!!!") and text.valid("go 1.25")
    assert not text.valid("x" * 81)


def test_decay():
    assert scoring.decay(0, 24) == 1
    assert abs(scoring.decay(24, 24) - 0.5) < 1e-9
    assert scoring.decay(-5, 24) == 1


def test_split_points_balance_and_route():
    chars = ["a"] * 30 + ["b"] * 10 + ["h"] * 40 + ["t"] * 20
    starts = scoring.split_points(chars, 2)
    assert starts[0] == "" and len(starts) == 2
    left = sum(1 for c in chars if scoring.shard_of(c, starts) == 0)
    assert 30 <= left <= 70  # roughly balanced, never splits one letter
    assert scoring.shard_of("", starts) == 0
    assert scoring.shard_of("zzz", starts) == 1
    assert scoring.split_points(chars, 1) == [""]
    three = scoring.split_points(chars, 3)
    assert three == sorted(three) and len(three) == 3
