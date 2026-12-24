"""Runs the real Lua scripts against fakeredis: pip install "fakeredis[lua]"."""
import asyncio

import pytest

fakeredis = pytest.importorskip("fakeredis")
pytest.importorskip("lupa")

from crawl.frontier import MAX_TRIES, Frontier  # noqa: E402

A, B = "http://slow.test/a", "http://slow.test/b"


def run(scenario):
    async def go():
        r = fakeredis.FakeAsyncRedis()
        await scenario(Frontier(r), r)
    asyncio.run(go())


def test_shallow_first_and_one_worker_per_host():
    async def s(f, r):
        await f.push("slow.test", B, 10)
        await f.push("slow.test", A, 0)
        host, url, token = await f.take()
        assert (host, url) == ("slow.test", A)
        assert (await f.take())[0] is None  # host is leased
        assert await f.release(host, 0, token)
        assert (await f.take())[1] == B
    run(s)


def test_url_of_a_dead_worker_is_handed_out_again():
    async def s(f, r):
        await f.push("slow.test", A, 0)
        _, _, dead = await f.take(lease_ms=30)  # never released: the worker died
        await asyncio.sleep(0.05)
        host, url, token = await f.take()
        assert url == A
        assert not await f.release(host, 0, dead)  # it was only slow, but lost the host
        assert (await f.take())[0] is None
        assert await f.release(host, 0, token)
        assert await f.take() == (None, -1, None)
        await f.push("slow.test", B, 0)  # the host still works afterwards
        assert (await f.take())[1] == B
    run(s)


def test_a_url_that_kills_workers_does_not_block_its_host():
    async def s(f, r):
        await f.push("slow.test", A, 0)
        await f.push("slow.test", B, 10)
        seen = []
        for _ in range(MAX_TRIES + 1):
            seen.append((await f.take(lease_ms=10))[1])
            await asyncio.sleep(0.03)
        assert seen == [A] * MAX_TRIES + [B]
        assert int(await r.hget("stats", "gave_up")) == 1
    run(s)
