import os


def _int(name: str, default: int) -> int:
    return int(os.environ.get(name, default))


DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://video:video@localhost:5432/video")
REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
# Where the API and workers reach the object store directly.
BLOB_URL = os.environ.get("BLOB_URL", "http://localhost:9000").rstrip("/")
# What the browser uses for uploads (through nginx) and for playback (the CDN).
PUBLIC_STORAGE_PATH = os.environ.get("PUBLIC_STORAGE_PATH", "/storage")
PUBLIC_CDN_PATH = os.environ.get("PUBLIC_CDN_PATH", "/cdn")
SIGNING_SECRET = os.environ.get("SIGNING_SECRET", "dev-secret-change-me").encode()
RAW_BUCKET = os.environ.get("RAW_BUCKET", "raw")
OUT_BUCKET = os.environ.get("OUT_BUCKET", "processed")
API_URL = os.environ.get("API_URL", "http://localhost:8000").rstrip("/")

MAX_UPLOAD_MB = _int("MAX_UPLOAD_MB", 2048)
MAX_DURATION_S = _int("MAX_DURATION_S", 900)
PART_SIZE_MB = _int("PART_SIZE_MB", 5)
UPLOAD_LINK_MINUTES = _int("UPLOAD_LINK_MINUTES", 60)

STREAM = os.environ.get("TASK_STREAM", "tasks")
GROUP = os.environ.get("TASK_GROUP", "workers")
WORKER_SLOTS = _int("WORKER_SLOTS", 2)
MAX_ATTEMPTS = _int("MAX_ATTEMPTS", 3)
HEARTBEAT_S = _int("HEARTBEAT_S", 5)
STALE_S = _int("STALE_S", 30)
VIEW_FLUSH_S = _int("VIEW_FLUSH_S", 5)
SEED_DEMO = os.environ.get("SEED_DEMO", "1") == "1"
WORK_DIR = os.environ.get("WORK_DIR", "/tmp/video-work")
# Lets the demo show a failure and a retry: any task named here fails on its
# first attempt only. Empty in normal use.
FAIL_ONCE = set(filter(None, os.environ.get("FAIL_ONCE", "").split(",")))

# The renditions ladder: height, video kbit/s. Audio is 96 kbit/s AAC for all.
LADDER = [(240, 400), (360, 800), (720, 2500)]
SEGMENT_SECONDS = _int("SEGMENT_SECONDS", 4)
