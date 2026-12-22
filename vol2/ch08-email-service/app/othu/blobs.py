"""Content-addressed file store. A file is named by the SHA-256 of its bytes,
so the same attachment sent to 200 people is kept on disk once."""
import hashlib
import os
import secrets

from . import config


def path_for(key: str) -> str:
    return os.path.join(config.BLOB_DIR, key[:2], key)


def put(data: bytes) -> str:
    key = hashlib.sha256(data).hexdigest()
    path = path_for(key)
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.tmp-{secrets.token_hex(4)}"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)  # readers never see half a file
    return key


def get(key: str) -> bytes:
    if len(key) != 64 or any(c not in "0123456789abcdef" for c in key):
        raise FileNotFoundError(key)
    with open(path_for(key), "rb") as f:
        return f.read()


def disk_usage() -> tuple[int, int]:
    files = size = 0
    for root, _, names in os.walk(config.BLOB_DIR):
        for n in names:
            if ".tmp-" in n:
                continue
            files += 1
            size += os.path.getsize(os.path.join(root, n))
    return files, size
