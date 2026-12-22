from app.matcher import Matcher, Seg
from app.text import plain


def grid():
    # Two parallel one-way segments 50 m apart, pointing opposite ways.
    east = Seg("t", 1, (21.0, 105.80), (21.0, 105.81), 50, "east")
    west = Seg("t", 2, (21.00045, 105.81), (21.00045, 105.80), 50, "west")
    return Matcher([east, west])


def test_picks_segment_in_direction_of_travel():
    m = grid()
    # Driving east, closer to the west-bound lane: still matched to east.
    assert m.match((21.0003, 105.802), (21.0003, 105.803)).name == "east"
    # Driving west at the same spot: matched to west.
    assert m.match((21.0003, 105.803), (21.0003, 105.802)).name == "west"


def test_far_away_reading_matches_nothing():
    assert grid().match((21.01, 105.802), (21.01, 105.803)) is None


def test_plain():
    assert plain("Cầu Đá") == "cau da"
