"""Turn the many spellings of one URL into one, so the crawler sees it once.

    HTTP://Shop.Test:80/product/3?utm_source=x&b=2&a=1#reviews
    -> http://shop.test/product/3?a=1&b=2
"""
from __future__ import annotations

from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit

DEFAULT_PORTS = {"http": "80", "https": "443"}
# Query parameters that only track where a visitor came from.
TRACKING_PREFIXES = ("utm_",)
TRACKING_NAMES = {"fbclid", "gclid", "ref", "sessionid"}
MAX_URL_LENGTH = 300


def normalize(url: str, base: str | None = None) -> str | None:
    """Absolute, canonical form of url (resolved against base), or None if unusable."""
    url = url.strip()
    if not url or url.startswith(("javascript:", "mailto:", "tel:", "data:")):
        return None
    if base:
        url = urljoin(base, url)
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    if scheme not in DEFAULT_PORTS:
        return None
    host = (parts.hostname or "").lower().rstrip(".")
    if not host:
        return None
    port = parts.port
    netloc = host if port is None or str(port) == DEFAULT_PORTS[scheme] else f"{host}:{port}"
    path = parts.path or "/"
    # Collapse "/a/./b/../c" and duplicate slashes.
    segments: list[str] = []
    for seg in path.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if segments:
                segments.pop()
            continue
        segments.append(seg)
    path = "/" + "/".join(segments) + ("/" if path.endswith("/") and segments else "")
    query = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if not k.lower().startswith(TRACKING_PREFIXES) and k.lower() not in TRACKING_NAMES
    ]
    query.sort()
    out = urlunsplit((scheme, netloc, path, urlencode(query), ""))  # fragment dropped
    if len(out) > MAX_URL_LENGTH:
        return None
    return out


def host_of(url: str) -> str:
    return urlsplit(url).hostname or ""
