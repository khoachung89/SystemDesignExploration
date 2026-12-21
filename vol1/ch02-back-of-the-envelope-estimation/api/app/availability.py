"""Turn an availability target ("three nines") into allowed downtime."""

from __future__ import annotations

from .units import fmt_duration

PERIODS = {
    "day": 86_400,
    "week": 7 * 86_400,
    "month": 30 * 86_400,
    "year": 365 * 86_400,
}


def downtime(availability_pct: float) -> dict:
    if not 0 < availability_pct < 100:
        raise ValueError("availability must be between 0 and 100 (exclusive)")
    unavailable = 1 - availability_pct / 100
    out = {"availability_pct": availability_pct}
    for name, seconds in PERIODS.items():
        s = seconds * unavailable
        out[name] = {"seconds": round(s, 3), "human": fmt_duration(s)}
    return out


def nines_table(max_nines: int = 6) -> list[dict]:
    rows = []
    for n in range(1, max_nines + 1):
        pct = 100 * (1 - 10**-n)
        rows.append({"nines": n, **downtime(pct)})
    return rows


def serial(*availabilities_pct: float) -> float:
    """Components that are ALL needed (A calls B calls C): multiply."""
    p = 1.0
    for a in availabilities_pct:
        p *= a / 100
    return p * 100


def parallel(availability_pct: float, copies: int) -> float:
    """Redundant copies where ONE is enough: fails only if all fail at once."""
    return (1 - (1 - availability_pct / 100) ** copies) * 100
