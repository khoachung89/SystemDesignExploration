from app import seed, token


def test_seed_is_deterministic_and_demo_users_are_in_hanoi():
    a = list(seed.users(300, 20))
    assert a == list(seed.users(300, 20))
    for uid, _, lat, lng in a[:20]:
        assert 20.9 < lat < 21.15 and 105.7 < lng < 106.0, (uid, lat, lng)


def test_friendships_are_ordered_unique_and_demo_users_have_many():
    pairs = seed.friendships(2000, 20)
    assert len(pairs) == len(set(pairs))
    assert all(a < b for a, b in pairs)
    deg = {}
    for a, b in pairs:
        deg[a] = deg.get(a, 0) + 1
        deg[b] = deg.get(b, 0) + 1
    assert all(deg[u] >= 60 for u in range(1, 21))


def test_token_round_trip_and_tamper():
    t = token.make(42, "s")
    assert token.read(t, "s") == 42
    assert token.read(t, "x") is None
    assert token.read(t.replace("42.", "43.", 1), "s") is None
    assert token.read("junk", "s") is None
