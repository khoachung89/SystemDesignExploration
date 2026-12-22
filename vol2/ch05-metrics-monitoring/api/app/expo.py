"""Parser for the plain-text metrics format that the fleet exposes:

    # TYPE http_requests_total counter
    http_requests_total{route="/cart",status="200"} 1234
"""
import math
import re

_LINE = re.compile(r'^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{(.*)\})?\s+(\S+)(?:\s+(\d+))?$')
_LABEL = re.compile(r'\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*"((?:[^"\\]|\\.)*)"\s*,?')


def _labels(body: str) -> dict[str, str]:
    out, pos = {}, 0
    while pos < len(body):
        m = _LABEL.match(body, pos)
        if not m:
            raise ValueError(f"bad labels: {body!r}")
        out[m.group(1)] = m.group(2).replace('\\"', '"').replace("\\n", "\n").replace("\\\\", "\\")
        pos = m.end()
    return out


_SPECIAL = {"+Inf": math.inf, "-Inf": -math.inf, "NaN": math.nan}


def _value(s: str) -> float:
    return _SPECIAL[s] if s in _SPECIAL else float(s)


def parse(text: str) -> list[tuple[str, dict[str, str], str, float]]:
    """Returns (name, labels, type, value). Histogram parts are counters."""
    types: dict[str, str] = {}
    out = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            parts = line.split()
            if len(parts) >= 4 and parts[1] == "TYPE":
                types[parts[2]] = parts[3]
            continue
        m = _LINE.match(line)
        if not m:
            raise ValueError(f"bad line: {line!r}")
        name = m.group(1)
        val = _value(m.group(4))
        mtype = types.get(name)
        if mtype is None:
            for suffix in ("_bucket", "_sum", "_count"):
                base = name[: -len(suffix)] if name.endswith(suffix) else None
                if base and types.get(base) in ("histogram", "summary"):
                    mtype = "counter"
        out.append((name, _labels(m.group(3) or ""), mtype or "untyped", val))
    return out
