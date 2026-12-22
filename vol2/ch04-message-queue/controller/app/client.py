"""A small client for the broker cluster: a producer and a group consumer.

Both ask the controller for metadata (who leads which partition) and go
straight to the leading broker. When a broker says "not leader" or stops
answering, they refresh the metadata and try again.
"""
import time
import zlib
from typing import Callable, Iterable

import httpx

RETRYABLE = {421, 503, 504}


class Cluster:
    def __init__(self, controller: str):
        self.controller = controller.rstrip("/")
        self.http = httpx.Client(timeout=8)
        self.leaders: dict[tuple[str, int], str] = {}
        self.counts: dict[str, int] = {}
        self.refreshed = 0.0

    def refresh(self, force: bool = False) -> None:
        if not force and time.time() - self.refreshed < 0.5:
            return
        md = self.http.get(f"{self.controller}/v1/metadata").json()
        urls = {b["id"]: b["url"] for b in md["brokers"]}
        self.leaders, self.counts = {}, {}
        for p in md["partitions"]:
            self.counts[p["topic"]] = self.counts.get(p["topic"], 0) + 1
            if p["leader"] in urls:
                self.leaders[(p["topic"], p["partition"])] = urls[p["leader"]]
        self.refreshed = time.time()

    def leader(self, topic: str, partition: int) -> str | None:
        if (topic, partition) not in self.leaders:
            self.refresh()
        return self.leaders.get((topic, partition))

    def partitions(self, topic: str) -> int:
        if topic not in self.counts:
            self.refresh(force=True)
        return self.counts.get(topic, 0)


def partition_for(key: str, n: int) -> int:
    """Same key, same partition: that is what keeps one customer's events in order."""
    return zlib.crc32(key.encode()) % n


class Producer:
    def __init__(self, controller: str, attempts: int = 8):
        self.cluster = Cluster(controller)
        self.attempts = attempts
        self.retries = 0

    def send(self, topic: str, records: Iterable[tuple[str, str]], acks: str = "all") -> dict[int, int]:
        """Sends (key, value) pairs. Returns {partition: first offset}. Raises after all attempts fail."""
        n = self.cluster.partitions(topic)
        if n == 0:
            raise RuntimeError(f"unknown topic {topic}")
        groups: dict[int, list[dict]] = {}
        for k, v in records:
            groups.setdefault(partition_for(k, n), []).append({"key": k, "value": v})
        return {p: self._send_one(topic, p, recs, acks) for p, recs in groups.items()}

    def _send_one(self, topic: str, p: int, recs: list[dict], acks: str) -> int:
        delay = 0.1
        for attempt in range(self.attempts):
            url = self.cluster.leader(topic, p)
            try:
                if url is None:
                    raise httpx.ConnectError("no leader")
                r = self.cluster.http.post(f"{url}/v1/produce/{topic}/{p}", params={"acks": acks}, json={"records": recs})
                if r.status_code == 200:
                    return r.json()["base_offset"]
                if r.status_code not in RETRYABLE:
                    raise RuntimeError(f"produce {topic}-{p}: {r.status_code} {r.text}")
            except httpx.HTTPError:
                pass
            # A retry after 504 can write the records twice: at-least-once delivery.
            self.retries += 1
            time.sleep(delay)
            delay = min(delay * 2, 2.0)
            self.cluster.refresh(force=True)
        raise RuntimeError(f"produce {topic}-{p}: gave up after {self.attempts} attempts")


class GroupConsumer:
    """Joins a group, reads the partitions it is given, commits after handling each batch.

    handle(partition, records) must be safe to call twice for the same record:
    after a crash or rebalance, records since the last commit are read again.
    """

    def __init__(self, controller: str, group: str, topic: str, member: str,
                 handle: Callable[[int, list[dict]], None], max_bytes: int = 256 * 1024):
        self.cluster = Cluster(controller)
        self.group, self.topic, self.member = group, topic, member
        self.handle, self.max_bytes = handle, max_bytes
        self.generation = -1
        self.positions: dict[int, int] = {}
        self.next_join = 0.0
        self.http = httpx.Client(timeout=8)
        self.rebalances = 0

    def _join(self) -> None:
        r = self.http.post(f"{self.cluster.controller}/v1/groups/{self.group}/join",
                           json={"member": self.member, "topic": self.topic}).json()
        if r["generation"] != self.generation:
            self.generation = r["generation"]
            self.positions = {int(p): int(o) for p, o in r["offsets"].items()}
            self.rebalances += 1
        self.next_join = time.time() + 3

    def _commit(self, p: int, offset: int) -> bool:
        r = self.http.post(f"{self.cluster.controller}/v1/groups/{self.group}/commit",
                           json={"member": self.member, "generation": self.generation, "topic": self.topic,
                                 "offsets": {str(p): offset}})
        if r.status_code == 409:
            self.next_join = 0  # someone else owns it now; rejoin at once
            return False
        return r.status_code == 200

    def poll_once(self, wait_ms: int = 300) -> int:
        if time.time() >= self.next_join:
            self._join()
        got = 0
        for p in list(self.positions):
            url = self.cluster.leader(self.topic, p)
            if not url:
                self.cluster.refresh(force=True)
                continue
            try:
                r = self.http.get(f"{url}/v1/fetch/{self.topic}/{p}",
                                  params={"offset": self.positions[p], "max_bytes": self.max_bytes,
                                          "wait_ms": wait_ms // max(1, len(self.positions))})
            except httpx.HTTPError:
                self.cluster.refresh(force=True)
                continue
            if r.status_code == 416:
                self.positions[p] = r.json()["start"]  # our offset was deleted by retention
                continue
            if r.status_code != 200:
                self.cluster.refresh(force=True)
                continue
            recs = r.json()["records"]
            if not recs:
                continue
            self.handle(p, recs)
            nxt = recs[-1]["offset"] + 1
            if self._commit(p, nxt) and p in self.positions:
                self.positions[p] = nxt
            got += len(recs)
        return got

    def leave(self) -> None:
        try:
            self.http.post(f"{self.cluster.controller}/v1/groups/{self.group}/leave",
                           json={"member": self.member, "topic": self.topic})
        except httpx.HTTPError:
            pass
