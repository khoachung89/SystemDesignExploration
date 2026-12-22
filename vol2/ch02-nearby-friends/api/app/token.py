"""Demo session tokens "uid.exp.sig". The gateway checks them with the same secret."""
import hashlib
import hmac
import time


def make(uid: int, secret: str, ttl_s: int = 86_400) -> str:
    exp = int(time.time()) + ttl_s
    sig = hmac.new(secret.encode(), f"{uid}.{exp}".encode(), hashlib.sha256).hexdigest()
    return f"{uid}.{exp}.{sig}"


def read(token: str, secret: str) -> int | None:
    try:
        uid, exp, sig = token.split(".")
    except ValueError:
        return None
    want = hmac.new(secret.encode(), f"{uid}.{exp}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, want) or int(exp) < time.time():
        return None
    return int(uid) if uid.isdigit() and int(uid) > 0 else None
