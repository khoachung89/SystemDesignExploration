"""Measure, don't memorise.

Estimates lean on rough orders of magnitude: memory is much faster than disk,
a network round trip costs far more than a function call, and so on. Instead
of copying a table of numbers, this module measures a set of operations on
the machine it runs on and reports the median and 99th percentile. Run it on
your laptop, in Docker and in the cloud, and compare.

Python adds its own overhead to every call (roughly tens of nanoseconds per
operation), so the fastest probes show the interpreter more than the
hardware. The orders of magnitude between groups still come through clearly.
"""

from __future__ import annotations

import hashlib
import json
import os
import random
import statistics
import tempfile
import time
import zlib
from collections.abc import Callable
from dataclasses import dataclass

import psycopg
import redis

FILE_SIZE = 64 * 1024 * 1024
BLOCK = 4096
BENCH_ROWS = 100_000


@dataclass
class Probe:
    key: str
    group: str
    label: str
    expected: str  # rough band, in this repo's own words
    iterations: int
    fn: Callable[[], object]


def _timeit(fn: Callable[[], object], iterations: int) -> dict:
    fn()  # warm up: first call pays for connections, caches, imports
    samples = []
    for _ in range(iterations):
        t0 = time.perf_counter_ns()
        fn()
        samples.append(time.perf_counter_ns() - t0)
    samples.sort()
    p99 = samples[min(len(samples) - 1, int(len(samples) * 0.99))]
    return {
        "iterations": iterations,
        "p50_ns": int(statistics.median(samples)),
        "p99_ns": int(p99),
        "mean_ns": int(statistics.fmean(samples)),
    }


def prepare_database(database_url: str) -> None:
    """Create and fill the lookup table once (idempotent)."""
    with psycopg.connect(database_url, autocommit=True) as c:
        c.execute(
            "CREATE TABLE IF NOT EXISTS bench_items (id INT PRIMARY KEY, payload TEXT NOT NULL)"
        )
        n = c.execute("SELECT count(*) FROM bench_items").fetchone()[0]
        if n < BENCH_ROWS:
            c.execute("TRUNCATE bench_items")
            c.execute(
                "INSERT INTO bench_items SELECT g, md5(g::text) || repeat('x', 100) "
                "FROM generate_series(1, %s) g",
                (BENCH_ROWS,),
            )
            c.execute("ANALYZE bench_items")
        c.execute("CREATE TABLE IF NOT EXISTS bench_writes (id BIGSERIAL PRIMARY KEY, v TEXT)")


def run(database_url: str, redis_url: str, scale: float = 1.0) -> dict:
    """Run every probe. `scale` shrinks iteration counts (tests use 0.05)."""
    it = lambda n: max(5, int(n * scale))  # noqa: E731

    prepare_database(database_url)
    pg = psycopg.connect(database_url, autocommit=True)
    r = redis.Redis.from_url(redis_url, socket_timeout=3)
    r.set("bench:1k", os.urandom(1024))

    tmpdir = tempfile.mkdtemp(prefix="bench-")
    big_path = os.path.join(tmpdir, "big.bin")
    with open(big_path, "wb") as f:
        for _ in range(FILE_SIZE // (1024 * 1024)):
            f.write(os.urandom(1024 * 1024))
    big = open(big_path, "rb")
    sync_path = os.path.join(tmpdir, "sync.bin")
    sync_fd = os.open(sync_path, os.O_WRONLY | os.O_CREAT)

    table = {i: i * 2 for i in range(100_000)}
    one_kb = os.urandom(1024)
    sixty_four_kb = json.dumps([{"id": i, "name": f"user{i}"} for i in range(2000)]).encode()[: 64 * 1024]

    def random_read():
        big.seek(random.randrange(0, FILE_SIZE - BLOCK))
        big.read(BLOCK)

    def fsync_write():
        os.pwrite(sync_fd, one_kb * 4, 0)
        os.fsync(sync_fd)

    probes = [
        Probe("dict", "CPU & RAM", "Tra dict trong RAM (100k phần tử)", "~0,1–1 µs trong Python (bản thân RAM ~100 ns)", it(200_000),
              lambda: table[random.randrange(100_000)]),
        Probe("sha256", "CPU & RAM", "SHA-256 của 1 KB", "~1 µs", it(50_000),
              lambda: hashlib.sha256(one_kb).digest()),
        Probe("zlib", "CPU & RAM", "Nén zlib 64 KB", "~0,1–1 ms", it(500),
              lambda: zlib.compress(sixty_four_kb)),
        Probe("file_read", "Đĩa", "Đọc ngẫu nhiên 4 KB từ file 64 MB (thường trúng page cache)", "~1–10 µs; đĩa thật thì ~0,1 ms (SSD) tới ~10 ms (HDD)",
              it(20_000), random_read),
        Probe("fsync", "Đĩa", "Ghi 4 KB rồi fsync (ép xuống đĩa thật)", "~0,02–10 ms tuỳ loại đĩa", it(200),
              fsync_write),
        Probe("redis_ping", "Mạng & dịch vụ", "Redis PING (1 vòng mạng)", "~50–500 µs trong cùng máy/mạng nội bộ", it(5000), r.ping),
        Probe("redis_get", "Mạng & dịch vụ", "Redis GET 1 KB", "~50–500 µs", it(5000),
              lambda: r.get("bench:1k")),
        Probe("pg_select1", "Mạng & dịch vụ", "PostgreSQL SELECT 1", "~50 µs – 1 ms", it(3000),
              lambda: pg.execute("SELECT 1").fetchone()),
        Probe("pg_pk", "Mạng & dịch vụ", "PostgreSQL tìm theo khoá chính (100k dòng)", "~50 µs – 1 ms", it(3000),
              lambda: pg.execute("SELECT payload FROM bench_items WHERE id = %s",
                                 (random.randint(1, BENCH_ROWS),)).fetchone()),
        Probe("pg_insert", "Mạng & dịch vụ", "PostgreSQL INSERT + commit (ghi WAL xuống đĩa)", "~0,1–10 ms", it(500),
              lambda: pg.execute("INSERT INTO bench_writes (v) VALUES ('x')")),
        Probe("pg_scan", "Mạng & dịch vụ", "PostgreSQL quét toàn bảng 100k dòng", "~5–50 ms: không có index là phải đọc hết", it(30),
              lambda: pg.execute("SELECT count(*) FROM bench_items WHERE payload LIKE '%%zz%%'").fetchone()),
    ]

    results = []
    started = time.perf_counter()
    try:
        for p in probes:
            try:
                m = _timeit(p.fn, p.iterations)
                results.append({"key": p.key, "group": p.group, "label": p.label, "expected": p.expected, **m})
            except Exception as e:  # one broken probe must not hide the rest
                results.append({"key": p.key, "group": p.group, "label": p.label, "expected": p.expected,
                                "error": str(e)})
    finally:
        big.close()
        os.close(sync_fd)
        for path in (big_path, sync_path):
            os.remove(path)
        os.rmdir(tmpdir)
        pg.execute("TRUNCATE bench_writes")
        pg.close()
        r.close()

    return {
        "host": os.uname().nodename,
        "duration_seconds": round(time.perf_counter() - started, 2),
        "results": results,
    }
