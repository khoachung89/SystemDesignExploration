import os

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://gannhau:gannhau@localhost:5432/gannhau")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
SECRET = os.getenv("SIGNING_SECRET", "change-me-in-real-life")
SEED_USERS = int(os.getenv("SEED_USERS", "5000"))
DEMO_USERS = 20  # users 1..20 are the ones a person picks in the UI
SIM_ENABLED = os.getenv("SIM_ENABLED", "true") == "true"
HISTORY_STREAM = "loc:history"
HISTORY_GROUP = "history-writer"
HISTORY_DAYS = int(os.getenv("HISTORY_DAYS", "7"))
