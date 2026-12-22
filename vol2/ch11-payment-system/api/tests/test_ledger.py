import hashlib
import hmac
import time

from app import ledger, psp


def test_split_adds_up_exactly():
    orders = [{"seller_id": "a", "amount": 185000}, {"seller_id": "b", "amount": 333333}]
    lines, commission = ledger.seller_split(orders)
    assert sum(c for _, _, c in lines) + commission == 518333


def test_partial_split_adds_up_to_the_share():
    orders = [{"seller_id": "a", "amount": 100001}, {"seller_id": "b", "amount": 200002}, {"seller_id": "c", "amount": 3}]
    lines, commission = ledger.seller_split(orders, 1, 3)
    assert sum(c for _, _, c in lines) + commission == 300006 // 3


def test_signature_checks_mac_and_age():
    body = b'{"event_id":"ev_1"}'
    t = int(time.time())
    mac = hmac.new(b"s", f"{t}.".encode() + body, hashlib.sha256).hexdigest()
    assert psp.verify(body, f"t={t},v1={mac}", "s")
    assert not psp.verify(body + b" ", f"t={t},v1={mac}", "s")
    old = t - 3600
    mac_old = hmac.new(b"s", f"{old}.".encode() + body, hashlib.sha256).hexdigest()
    assert not psp.verify(body, f"t={old},v1={mac_old}", "s")
    assert not psp.verify(body, "garbage", "s")
