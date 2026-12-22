import os

DOMAIN = os.getenv("DOMAIN", "othu.test")
DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://postgres@127.0.0.1:5432/othu")
REDIS_URL = os.getenv("REDIS_URL", "redis://127.0.0.1:6379/0")
BLOB_DIR = os.getenv("BLOB_DIR", "/blobs")
XA_URL = os.getenv("XA_URL", "http://127.0.0.1:8095")
SECRET = os.getenv("SECRET", "doi-cai-nay-khi-chay-that").encode()

# Where to deliver mail for each outside domain. A real server looks up the
# domain's MX record in DNS; here the table plays that part.
MX = dict(
    item.split("=", 1)
    for item in os.getenv("MX_TABLE", "xa.test=127.0.0.1:2526").split(",")
    if "=" in item
)

PARTITIONS = int(os.getenv("PARTITIONS", "4"))
MAX_UPLOAD = int(os.getenv("MAX_UPLOAD", str(10 * 1024 * 1024)))
RCPT_PER_MIN = int(os.getenv("RCPT_PER_MIN", "30"))
SPAM_THRESHOLD = float(os.getenv("SPAM_THRESHOLD", "5"))
MAX_ATTEMPTS = int(os.getenv("MAX_ATTEMPTS", "6"))
BACKOFF_BASE_S = float(os.getenv("BACKOFF_BASE_S", "5"))
BACKOFF_MAX_S = float(os.getenv("BACKOFF_MAX_S", "300"))
SEED_USERS = int(os.getenv("SEED_USERS", "200"))
