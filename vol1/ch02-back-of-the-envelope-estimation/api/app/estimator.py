"""The estimation engine.

Takes a handful of assumptions about a system (how many people use it daily,
what they do, how big the data is) and derives the numbers a design
discussion needs: requests per second, storage, bandwidth, cache size and a
first guess at the number of servers.

Every result carries the formula and the substituted numbers, so the UI can
show the working, the way you would on a whiteboard. Each result is computed
twice:
  - exact:  the inputs as given, 86,400 seconds per day
  - napkin: every input rounded to one significant digit, 10^5 seconds a day
The gap between the two shows how much precision you lose by rounding hard,
which is usually far less than the uncertainty in the assumptions themselves.
"""

from __future__ import annotations

import math

from pydantic import BaseModel, Field

from .units import (
    NAPKIN_SECONDS_PER_DAY,
    SECONDS_PER_DAY,
    fmt_bits_per_second,
    fmt_bytes,
    fmt_count,
    round_sig,
)


class Scenario(BaseModel):
    """Assumptions. Every field has a unit in its name or description."""

    name: str = Field("Hệ thống của tôi", max_length=80)
    daily_active_users: float = Field(..., gt=0, description="người dùng hoạt động mỗi ngày")
    writes_per_user_per_day: float = Field(..., ge=0, description="lượt ghi (đăng bài, gửi tin...)")
    reads_per_user_per_day: float = Field(..., ge=0, description="lượt đọc (xem feed, mở link...)")
    peak_factor: float = Field(3, ge=1, le=50, description="giờ cao điểm gấp bao nhiêu lần trung bình")
    record_bytes: float = Field(..., ge=0, description="kích thước bản ghi văn bản/metadata mỗi lượt ghi")
    media_fraction: float = Field(0, ge=0, le=1, description="tỉ lệ lượt ghi có kèm media")
    media_bytes: float = Field(0, ge=0, description="kích thước trung bình một file media")
    response_bytes: float = Field(..., ge=0, description="dữ liệu trả về cho mỗi lượt đọc")
    retention_years: float = Field(5, gt=0, le=100)
    replication_factor: int = Field(3, ge=1, le=10, description="số bản sao dữ liệu")
    cache_hot_fraction: float = Field(0.2, ge=0, le=1, description="phần dữ liệu đọc trong ngày cần nằm trong cache")
    server_qps_capacity: float = Field(1000, gt=0, description="QPS một app server chịu được")
    target_utilization: float = Field(0.6, gt=0, le=1, description="chạy server ở mức tải này để còn dư địa")


class Step(BaseModel):
    key: str
    label: str
    formula: str
    working: str  # the formula with numbers substituted
    value: float
    display: str
    napkin_value: float
    napkin_display: str
    napkin_error_pct: float


class Estimate(BaseModel):
    scenario: Scenario
    steps: list[Step]
    summary: dict[str, str]
    notes: list[str]


def _napkin(s: Scenario) -> Scenario:
    """Round every numeric assumption to one significant digit."""
    data = s.model_dump()
    for k, v in data.items():
        if isinstance(v, float) and k not in ("media_fraction", "cache_hot_fraction", "target_utilization"):
            data[k] = round_sig(v, 1)
    return Scenario(**data)


def _compute(s: Scenario, seconds_per_day: float) -> dict[str, float]:
    writes_day = s.daily_active_users * s.writes_per_user_per_day
    reads_day = s.daily_active_users * s.reads_per_user_per_day
    write_qps = writes_day / seconds_per_day
    read_qps = reads_day / seconds_per_day
    bytes_per_write = s.record_bytes + s.media_fraction * s.media_bytes
    storage_day = writes_day * bytes_per_write
    storage_total = storage_day * 365 * s.retention_years * s.replication_factor
    peak_qps = (write_qps + read_qps) * s.peak_factor
    servers = max(2, math.ceil(peak_qps / (s.server_qps_capacity * s.target_utilization)))
    return {
        "writes_per_day": writes_day,
        "reads_per_day": reads_day,
        "write_qps": write_qps,
        "read_qps": read_qps,
        "peak_write_qps": write_qps * s.peak_factor,
        "peak_read_qps": read_qps * s.peak_factor,
        "read_write_ratio": (reads_day / writes_day) if writes_day else math.inf,
        "bytes_per_write": bytes_per_write,
        "storage_per_day": storage_day,
        "storage_per_year": storage_day * 365,
        "storage_total": storage_total,
        "ingress_bps": storage_day / seconds_per_day,
        "egress_bps": read_qps * s.response_bytes,
        "peak_egress_bps": read_qps * s.response_bytes * s.peak_factor,
        "cache_bytes": reads_day * s.response_bytes * s.cache_hot_fraction,
        "app_servers": servers,
    }


def _display(key: str, v: float) -> str:
    if key in ("storage_per_day", "storage_per_year", "storage_total", "cache_bytes", "bytes_per_write"):
        return fmt_bytes(v)
    if key in ("ingress_bps", "egress_bps", "peak_egress_bps"):
        return f"{fmt_bytes(v)}/s ≈ {fmt_bits_per_second(v)}"
    if key.endswith("qps"):
        return f"{v:,.0f} req/s" if v >= 10 else f"{v:,.2f} req/s"
    if key == "read_write_ratio":
        return "∞ (chỉ đọc)" if math.isinf(v) else f"{v:,.1f} : 1"
    if key == "app_servers":
        return f"{int(v)} máy"
    return fmt_count(v)


def estimate(s: Scenario) -> Estimate:
    exact = _compute(s, SECONDS_PER_DAY)
    n = _napkin(s)
    napkin = _compute(n, NAPKIN_SECONDS_PER_DAY)

    dau = fmt_count(s.daily_active_users)
    spec = [
        ("writes_per_day", "Lượt ghi mỗi ngày", "DAU × ghi/người",
         f"{dau} × {s.writes_per_user_per_day:g}"),
        ("reads_per_day", "Lượt đọc mỗi ngày", "DAU × đọc/người",
         f"{dau} × {s.reads_per_user_per_day:g}"),
        ("write_qps", "QPS ghi trung bình", "ghi/ngày ÷ 86.400 s",
         f"{fmt_count(exact['writes_per_day'])} ÷ 86.400"),
        ("peak_write_qps", "QPS ghi giờ cao điểm", "QPS ghi × hệ số cao điểm",
         f"{exact['write_qps']:,.0f} × {s.peak_factor:g}"),
        ("read_qps", "QPS đọc trung bình", "đọc/ngày ÷ 86.400 s",
         f"{fmt_count(exact['reads_per_day'])} ÷ 86.400"),
        ("peak_read_qps", "QPS đọc giờ cao điểm", "QPS đọc × hệ số cao điểm",
         f"{exact['read_qps']:,.0f} × {s.peak_factor:g}"),
        ("read_write_ratio", "Tỉ lệ đọc : ghi", "đọc/ngày ÷ ghi/ngày",
         f"{s.reads_per_user_per_day:g} ÷ {s.writes_per_user_per_day:g}"),
        ("bytes_per_write", "Dung lượng trung bình mỗi lượt ghi", "bản ghi + tỉ lệ media × cỡ media",
         f"{fmt_bytes(s.record_bytes)} + {s.media_fraction:g} × {fmt_bytes(s.media_bytes)}"),
        ("storage_per_day", "Dữ liệu mới mỗi ngày", "ghi/ngày × dung lượng mỗi lượt ghi",
         f"{fmt_count(exact['writes_per_day'])} × {fmt_bytes(exact['bytes_per_write'])}"),
        ("storage_per_year", "Dữ liệu mới mỗi năm", "dữ liệu/ngày × 365",
         f"{fmt_bytes(exact['storage_per_day'])} × 365"),
        ("storage_total", "Tổng lưu trữ (kể cả bản sao)", "dữ liệu/năm × số năm × số bản sao",
         f"{fmt_bytes(exact['storage_per_year'])} × {s.retention_years:g} × {s.replication_factor}"),
        ("ingress_bps", "Băng thông vào (ghi)", "dữ liệu/ngày ÷ 86.400 s",
         f"{fmt_bytes(exact['storage_per_day'])} ÷ 86.400"),
        ("egress_bps", "Băng thông ra trung bình (đọc)", "QPS đọc × dữ liệu mỗi lượt đọc",
         f"{exact['read_qps']:,.0f} × {fmt_bytes(s.response_bytes)}"),
        ("peak_egress_bps", "Băng thông ra giờ cao điểm", "băng thông ra × hệ số cao điểm",
         f"{fmt_bytes(exact['egress_bps'])}/s × {s.peak_factor:g}"),
        ("cache_bytes", "Bộ nhớ cache cho dữ liệu nóng", "đọc/ngày × dữ liệu mỗi lượt đọc × phần nóng",
         f"{fmt_count(exact['reads_per_day'])} × {fmt_bytes(s.response_bytes)} × {s.cache_hot_fraction:g}"),
        ("app_servers", "Số app server (tối thiểu 2)", "QPS cao điểm ÷ (QPS/máy × mức tải mục tiêu)",
         f"{exact['peak_write_qps'] + exact['peak_read_qps']:,.0f} ÷ ({s.server_qps_capacity:,.0f} × {s.target_utilization:g})"),
    ]

    steps = []
    for key, label, formula, working in spec:
        v, nv = exact[key], napkin[key]
        if math.isinf(v) or v == 0:
            err = 0.0
        else:
            err = round((nv - v) / v * 100, 1)
        steps.append(
            Step(
                key=key, label=label, formula=formula, working=working,
                value=v if math.isfinite(v) else -1, display=_display(key, v),
                napkin_value=nv if math.isfinite(nv) else -1, napkin_display=_display(key, nv),
                napkin_error_pct=err,
            )
        )

    notes = [
        "Một ngày có 86.400 giây; làm tròn thành 10^5 giúp chia nhẩm dễ, sai khoảng 16%.",
        "Cache ước lượng theo lưu lượng đọc trong ngày, chưa trừ phần trùng lặp, nên thường là cận trên.",
        "Số server chỉ tính tầng ứng dụng, chưa gồm database, cache, hàng đợi.",
    ]
    if exact["read_write_ratio"] > 10:
        notes.append("Đọc nhiều hơn ghi trên 10 lần: cache và read replica sẽ có lợi lớn.")
    if exact["peak_egress_bps"] * 8 > 1e9:
        notes.append("Băng thông ra cao điểm vượt 1 Gbps: nên đưa nội dung tĩnh/media qua CDN.")
    if exact["storage_total"] > 1e15:
        notes.append("Tổng lưu trữ vượt 1 PB: cần object storage và chia dữ liệu (sharding).")

    summary = {
        "QPS cao điểm": _display("peak_read_qps", exact["peak_read_qps"] + exact["peak_write_qps"]),
        "Lưu trữ tổng": _display("storage_total", exact["storage_total"]),
        "Băng thông ra cao điểm": fmt_bits_per_second(exact["peak_egress_bps"]),
        "Cache": _display("cache_bytes", exact["cache_bytes"]),
        "App server": _display("app_servers", exact["app_servers"]),
    }
    return Estimate(scenario=s, steps=steps, summary=summary, notes=notes)
