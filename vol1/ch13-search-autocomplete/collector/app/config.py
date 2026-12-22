import os

DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://ac:ac@localhost:5432/ac")
REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379")
SHARDS = int(os.environ.get("SHARDS", "2"))            # how many suggest shards the snapshot is split for
HALF_LIFE_H = float(os.environ.get("HALF_LIFE_H", "24"))
WINDOW_DAYS = int(os.environ.get("WINDOW_DAYS", "7"))   # older counts are ignored (and pruned)
MIN_COUNT = int(os.environ.get("MIN_COUNT", "2"))       # one-off searches never become suggestions
MAX_QUERIES = int(os.environ.get("MAX_QUERIES", "50000"))
BUILD_SECONDS = int(os.environ.get("BUILD_SECONDS", "20"))
SEED_QUERIES = int(os.environ.get("SEED_QUERIES", "20000"))

STREAM = "queries"
GROUP = "agg"
