"""Client side of the object store: what the workers and the seeder use."""
import os
from pathlib import Path

import httpx

from . import config, signing

_client = httpx.Client(timeout=httpx.Timeout(60, connect=5))


def _url(method: str, bucket: str, key: str, ttl: int = 600) -> str:
    return f"{config.BLOB_URL}/b/{bucket}/{key}?{signing.query(method, bucket, key, ttl)}"


def download(bucket: str, key: str, dest: Path) -> int:
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    with _client.stream("GET", _url("GET", bucket, key)) as r:
        r.raise_for_status()
        with open(tmp, "wb") as f:
            for chunk in r.iter_bytes(1 << 20):
                f.write(chunk)
    os.replace(tmp, dest)
    return dest.stat().st_size


def upload_file(bucket: str, key: str, path: Path) -> None:
    with open(path, "rb") as f:
        r = _client.put(_url("PUT", bucket, key), content=f)
    r.raise_for_status()


def upload_dir(bucket: str, prefix: str, folder: Path) -> list[str]:
    """Upload every file in folder; playlists last so a reader that sees a
    playlist can always fetch the segments it lists."""
    files = sorted(p for p in folder.iterdir() if p.is_file())
    files.sort(key=lambda p: p.suffix == ".m3u8")
    keys = []
    for p in files:
        key = f"{prefix}/{p.name}"
        upload_file(bucket, key, p)
        keys.append(key)
    return keys


def put_bytes(bucket: str, key: str, data: bytes) -> None:
    r = _client.put(_url("PUT", bucket, key), content=data)
    r.raise_for_status()


def delete(bucket: str, key: str) -> None:
    r = _client.delete(_url("DELETE", bucket, key))
    if r.status_code not in (204, 404):
        r.raise_for_status()


def multipart_upload(bucket: str, key: str, path: Path, part_size: int) -> dict:
    """The same resumable flow the browser uses, for the demo seeder."""
    start = f"{config.BLOB_URL}/uploads/{bucket}/{key}?{signing.query('POST', bucket, key, 600)}"
    r = _client.post(start)
    r.raise_for_status()
    uid = r.json()["upload_id"]
    n = 0
    with open(path, "rb") as f:
        while chunk := f.read(part_size):
            n += 1
            _client.put(f"{config.BLOB_URL}/uploads/{uid}/parts/{n}", content=chunk).raise_for_status()
    r = _client.post(f"{config.BLOB_URL}/uploads/{uid}/complete", json={"parts": n})
    r.raise_for_status()
    return r.json()
