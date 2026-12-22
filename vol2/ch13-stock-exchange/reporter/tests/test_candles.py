from app.store import candle_updates, minute_of

NS = 1_797_900_000_000_000_000  # some instant; only minute boundaries matter


def trade(sym, price, qty, ns):
    return {"type": "trade", "symbol": sym, "price": price, "qty": qty, "ts": ns}


def test_candles_fold_in_order():
    m = NS - NS % 60_000_000_000
    evs = [trade("MAY", 25000, 5, m + 1), {"type": "accepted"}, trade("MAY", 25200, 1, m + 2),
           trade("MAY", 24900, 2, m + 3), trade("MAY", 25050, 4, m + 4), trade("GIO", 12000, 9, m + 5),
           trade("MAY", 25100, 1, m + 60_000_000_000)]
    c = candle_updates(evs)
    first = c[("MAY", minute_of(m))]
    assert first == {"open": 25000, "high": 25200, "low": 24900, "close": 25050, "volume": 12, "trades": 4}
    assert c[("GIO", minute_of(m))]["volume"] == 9
    assert c[("MAY", minute_of(m + 60_000_000_000))]["open"] == 25100
    assert len(c) == 3
