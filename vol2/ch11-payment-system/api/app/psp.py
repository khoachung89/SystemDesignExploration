"""Talking to the payment provider, and checking that a webhook is really from it."""
import hashlib
import hmac
import time

import httpx

from . import config

client = httpx.Client(base_url=config.PSP_URL, timeout=5.0,
                      headers={"Authorization": f"Bearer {config.PSP_API_KEY}"})


class PSPUnavailable(Exception):
    pass


def create_session(checkout: dict) -> dict:
    """Idempotent on merchant_ref = checkout id, so a retry after a timeout
    finds the session the first try may already have made."""
    try:
        r = client.post("/v1/sessions", json={
            "merchant_ref": str(checkout["id"]), "amount": checkout["amount"], "currency": checkout["currency"],
            "return_url": f"{config.PUBLIC_URL}/ket-qua/{checkout['id']}", "webhook_url": config.WEBHOOK_URL,
        })
    except httpx.HTTPError as e:
        raise PSPUnavailable(f"không gọi được cổng thanh toán: {e.__class__.__name__}") from e
    if r.status_code >= 400:  # 4xx too: count the try, so a refused checkout ends as 'failed'
        raise PSPUnavailable(f"cổng thanh toán trả {r.status_code}")
    return r.json()


def get_session(session_id: str) -> dict:
    r = client.get(f"/v1/sessions/{session_id}")
    r.raise_for_status()
    return r.json()


def refund(session_id: str, refund_id: str, amount: int) -> dict:
    r = client.post("/v1/refunds", json={"session_id": session_id, "merchant_ref": refund_id, "amount": amount})
    if r.status_code >= 500:
        raise PSPUnavailable(f"cổng thanh toán trả {r.status_code}")
    r.raise_for_status()
    return r.json()


def settlement(day: str) -> str:
    r = client.get(f"/v1/settlements/{day}")
    r.raise_for_status()
    return r.text


def verify(body: bytes, header: str, secret: str = config.PSP_WEBHOOK_SECRET, tolerance_s: int = 300) -> bool:
    """Header: t=<unix>,v1=<hex>. Rejects a bad MAC and a signature older than
    the tolerance, so a captured webhook can't be replayed later."""
    parts = dict(p.split("=", 1) for p in header.split(",") if "=" in p)
    try:
        ts = int(parts["t"])
    except (KeyError, ValueError):
        return False
    if abs(time.time() - ts) > tolerance_s:
        return False
    want = hmac.new(secret.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, parts.get("v1", ""))
