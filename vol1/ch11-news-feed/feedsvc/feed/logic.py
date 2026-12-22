"""Pure decisions behind the feed, kept free of I/O so they are easy to test."""
from __future__ import annotations

import base64
import hashlib
import hmac
import heapq
from typing import Iterable

MODES = ("push", "pull", "hybrid")
SENTINEL = "-"  # member with score 0 that marks "this cached list exists"


def is_celebrity(followers: int, threshold: int) -> bool:
    return threshold > 0 and followers >= threshold


def fanout_on_write(mode: str, followers: int, threshold: int) -> bool:
    """Should a new post from this author be copied into followers' feeds now?"""
    if mode == "push":
        return True
    if mode == "pull":
        return False
    return not is_celebrity(followers, threshold)


def split_followees(mode: str, followees: dict[int, int], threshold: int) -> tuple[list[int], list[int]]:
    """Split who someone follows into (pushed, pulled).

    Pushed authors already write into the reader's cached feed; pulled
    authors are read from their own recent-posts list at read time.
    """
    pushed, pulled = [], []
    for uid, followers in followees.items():
        (pushed if fanout_on_write(mode, followers, threshold) else pulled).append(uid)
    return sorted(pushed), sorted(pulled)


Item = tuple[int, int]  # (score in ms, post id)


def merge(sources: Iterable[list[Item]], limit: int, before: Item | None = None) -> list[Item]:
    """Merge lists that are each sorted newest first; drop duplicates.

    `before` is an exclusive cursor (score, id): only older items come back.
    """
    out: list[Item] = []
    seen: set[int] = set()
    for item in heapq.merge(*sources, key=lambda it: (-it[0], -it[1])):
        if before is not None and (item[0], item[1]) >= before:
            continue
        if item[1] in seen:
            continue
        seen.add(item[1])
        out.append(item)
        if len(out) >= limit:
            break
    return out


def encode_cursor(item: Item) -> str:
    return f"{item[0]}:{item[1]}"


def decode_cursor(raw: str | None) -> Item | None:
    if not raw:
        return None
    try:
        score, pid = raw.split(":", 1)
        return int(score), int(pid)
    except ValueError:
        return None


def sign(user_id: int, secret: str) -> str:
    mac = hmac.new(secret.encode(), str(user_id).encode(), hashlib.sha256).digest()[:16]
    return f"{user_id}.{base64.urlsafe_b64encode(mac).decode().rstrip('=')}"


def verify(token: str, secret: str) -> int | None:
    try:
        uid_s, _ = token.split(".", 1)
        uid = int(uid_s)
    except ValueError:
        return None
    return uid if hmac.compare_digest(sign(uid, secret), token) else None


def chunk_bounds(sorted_ids: list[int], size: int) -> list[tuple[int, int | None]]:
    """Cut a sorted id list into [lo, hi) ranges of `size` ids (hi None = open)."""
    lows = sorted_ids[::size]
    return [(lo, lows[i + 1] if i + 1 < len(lows) else None) for i, lo in enumerate(lows)]


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    k = min(len(s) - 1, max(0, round(p / 100 * (len(s) - 1))))
    return s[k]
