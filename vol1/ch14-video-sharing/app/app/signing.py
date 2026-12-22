"""Presigned URLs, matching blobstore/internal/sign in Go byte for byte."""
import hashlib
import hmac
import time
from urllib.parse import urlencode

from . import config


def _mac(method: str, bucket: str, key: str, exp: int, secret: bytes) -> str:
    msg = f"{method}\n{bucket}\n{key}\n{exp}".encode()
    return hmac.new(secret, msg, hashlib.sha256).hexdigest()


def query(method: str, bucket: str, key: str, ttl_s: int, now: float | None = None,
          secret: bytes | None = None) -> str:
    exp = int((now if now is not None else time.time()) + ttl_s)
    sig = _mac(method, bucket, key, exp, secret or config.SIGNING_SECRET)
    return urlencode({"exp": exp, "sig": sig})


def check(method: str, bucket: str, key: str, exp: str, sig: str, now: float | None = None,
          secret: bytes | None = None) -> bool:
    try:
        e = int(exp)
    except (TypeError, ValueError):
        return False
    if (now if now is not None else time.time()) > e:
        return False
    want = _mac(method, bucket, key, e, secret or config.SIGNING_SECRET)
    return hmac.compare_digest(want, sig or "")
