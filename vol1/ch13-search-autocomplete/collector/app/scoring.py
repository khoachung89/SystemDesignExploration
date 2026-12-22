"""How popular is a query right now? Recent searches count more.

score = sum over hourly buckets of  count * 0.5 ** (age_hours / half_life)

With a 24 h half-life, 100 searches an hour ago weigh about 97, and the same
100 searches three days ago weigh about 12. A sudden burst therefore rises fast
and fades within days, while steady queries stay near the top.
"""
from bisect import bisect_right


def decay(age_hours: float, half_life_h: float) -> float:
    return 0.5 ** (max(age_hours, 0) / half_life_h)


def split_points(first_chars: list[str], shards: int) -> list[str]:
    """Split sorted first characters into `shards` ranges of similar size.

    Returns the start of each range; range i is [starts[i], starts[i+1]).
    A range never splits one first character, because the gateway routes by
    the first character only. starts[0] is "" so every key has a home.
    """
    if shards <= 1:
        return [""]
    if not first_chars:
        return [""] + [chr(0x10FFFF)] * (shards - 1)
    chars = sorted(first_chars)
    distinct = sorted(set(chars))
    starts = [""]
    for i in range(1, shards):
        target = chars[len(chars) * i // shards]
        # move the cut to the first distinct char >= target that is after the previous start
        idx = bisect_right(distinct, starts[-1]) if starts[-1] else 1
        candidates = [c for c in distinct[idx:] if c >= target]
        nxt = candidates[0] if candidates else None
        if nxt is None:
            # not enough distinct characters: give the remaining shards empty ranges
            nxt = chr(0x10FFFF)
        starts.append(nxt)
    return starts


def shard_of(key: str, starts: list[str]) -> int:
    first = key[:1]
    return max(bisect_right(starts, first) - 1, 0)
