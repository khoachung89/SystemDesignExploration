"""Number and unit helpers for napkin math.

Two families of units are easy to mix up:
  - decimal (SI):  1 KB = 1,000 B,  1 MB = 10^6 B, ... (disk vendors, network)
  - binary (IEC):  1 KiB = 1,024 B, 1 MiB = 2^20 B, ... (RAM, most OS tools)
At 1 PB the gap is already ~11%. For estimates either is fine, as long as you
say which one you use. This module formats in decimal units by default.
"""

from __future__ import annotations

import math

DECIMAL_UNITS = ["B", "KB", "MB", "GB", "TB", "PB", "EB"]
BINARY_UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"]
COUNT_SUFFIXES = [(1e12, "nghìn tỷ"), (1e9, "tỷ"), (1e6, "triệu"), (1e3, "nghìn")]

SECONDS_PER_DAY = 86_400
NAPKIN_SECONDS_PER_DAY = 100_000  # 10^5: 16% off, but trivial to divide by


def round_sig(x: float, digits: int = 1) -> float:
    """Round to `digits` significant digits: 86_400 -> 90_000 (1 digit)."""
    if x == 0 or not math.isfinite(x):
        return x
    return round(x, -int(math.floor(math.log10(abs(x)))) + (digits - 1))


def fmt_bytes(n: float, binary: bool = False) -> str:
    base = 1024 if binary else 1000
    units = BINARY_UNITS if binary else DECIMAL_UNITS
    i = 0
    while abs(n) >= base and i < len(units) - 1:
        n /= base
        i += 1
    return f"{n:,.1f} {units[i]}" if i else f"{n:,.0f} B"


def fmt_bits_per_second(bytes_per_second: float) -> str:
    bits = bytes_per_second * 8
    for factor, unit in [(1e12, "Tbps"), (1e9, "Gbps"), (1e6, "Mbps"), (1e3, "Kbps")]:
        if bits >= factor:
            return f"{bits / factor:,.1f} {unit}"
    return f"{bits:,.0f} bps"


def fmt_count(n: float) -> str:
    for factor, word in COUNT_SUFFIXES:
        if abs(n) >= factor:
            return f"{n / factor:,.1f} {word}"
    return f"{n:,.1f}" if n != int(n) else f"{int(n):,}"


def fmt_duration(seconds: float) -> str:
    if seconds >= 86_400:
        return f"{seconds / 86_400:,.1f} ngày"
    if seconds >= 3600:
        return f"{seconds / 3600:,.1f} giờ"
    if seconds >= 60:
        return f"{seconds / 60:,.1f} phút"
    if seconds >= 1:
        return f"{seconds:,.1f} giây"
    if seconds >= 1e-3:
        return f"{seconds * 1e3:,.1f} ms"
    if seconds >= 1e-6:
        return f"{seconds * 1e6:,.1f} µs"
    return f"{seconds * 1e9:,.0f} ns"


def powers_of_two(max_exp: int = 60, step: int = 10) -> list[dict]:
    """Rows for a 2^n cheat sheet, computed rather than memorised."""
    rows = []
    for exp in range(0, max_exp + 1, step):
        value = 2**exp
        rows.append(
            {
                "exponent": exp,
                "exact": value,
                "approx_decimal": f"~10^{round(exp * math.log10(2))}",
                "binary_unit": BINARY_UNITS[exp // 10] if exp // 10 < len(BINARY_UNITS) else "",
                "decimal_unit": DECIMAL_UNITS[exp // 10] if exp // 10 < len(DECIMAL_UNITS) else "",
                "error_vs_decimal_pct": round((value / 10 ** (3 * (exp // 10)) - 1) * 100, 1),
            }
        )
    return rows
