from app import seed
from app.config import CATEGORIES


def test_seed_is_deterministic_and_valid():
    a = list(seed.generate(2000))
    b = list(seed.generate(2000))
    assert a == b
    for name, cat, lat, lng, rating in a:
        assert cat in CATEGORIES
        assert 8 < lat < 24 and 102 < lng < 110
        assert 1.0 <= rating <= 5.0 and len(name) >= 3


def test_most_places_are_in_cities():
    near_hanoi = sum(1 for _, _, lat, lng, _ in seed.generate(10000) if abs(lat - 21.03) < 0.2 and abs(lng - 105.85) < 0.2)
    assert 2500 < near_hanoi < 4000
