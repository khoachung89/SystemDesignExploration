"""Command-line estimator.

    python -m app.cli                      # list presets
    python -m app.cli social-feed          # estimate a preset
    python -m app.cli chat --dau 2e6       # override the number of daily users
"""

from __future__ import annotations

import argparse

from .estimator import estimate
from .presets import PRESETS


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("preset", nargs="?", choices=sorted(PRESETS))
    ap.add_argument("--dau", type=float, help="override daily active users")
    args = ap.parse_args()
    if not args.preset:
        for k, v in PRESETS.items():
            print(f"{k:15} {v.name}")
        return
    s = PRESETS[args.preset]
    if args.dau:
        s = s.model_copy(update={"daily_active_users": args.dau})
    e = estimate(s)
    print(f"# {s.name}\n")
    w = max(len(st.label) for st in e.steps)
    for st in e.steps:
        print(f"{st.label:<{w}}  {st.display:>32}   napkin: {st.napkin_display:>24} ({st.napkin_error_pct:+.0f}%)")
        print(f"{'':<{w}}  = {st.formula}: {st.working}")
    print()
    for n in e.notes:
        print(f"- {n}")


if __name__ == "__main__":
    main()
