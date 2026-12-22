"""robots.txt rules per host, fetched once and cached in Redis for an hour."""
from __future__ import annotations

import json
from urllib.robotparser import RobotFileParser

USER_AGENT = "sd-ch09-crawler"


class Robots:
    def __init__(self, parser: RobotFileParser, delay_s: float | None):
        self.parser = parser
        self.delay_s = delay_s

    def allowed(self, url: str) -> bool:
        return self.parser.can_fetch(USER_AGENT, url)

    @classmethod
    def from_text(cls, text: str | None) -> "Robots":
        p = RobotFileParser()
        p.parse((text or "").splitlines())
        d = p.crawl_delay(USER_AGENT)
        return cls(p, float(d) if d is not None else None)


async def load(r, fetch_text, host: str, scheme: str = "http") -> tuple[Robots, bool]:
    """fetch_text(url) -> (status, text). A missing robots.txt means everything is allowed.
    Returns the rules and whether robots.txt was fetched just now (a cache miss)."""
    key = f"robots:{host}"
    cached = await r.get(key)
    if cached is not None:
        return Robots.from_text(json.loads(cached)), False
    status, text = await fetch_text(f"{scheme}://{host}/robots.txt")
    # 4xx: no rules. 5xx or network error: be careful and allow nothing for a while.
    body = text if status == 200 else ("" if status and 400 <= status < 500 else "User-agent: *\nDisallow: /\n")
    await r.set(key, json.dumps(body), ex=3600 if status and status < 500 else 60)
    return Robots.from_text(body), True
