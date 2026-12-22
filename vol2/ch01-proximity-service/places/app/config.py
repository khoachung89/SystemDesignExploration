import os

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://quanhday:quanhday@localhost:5432/quanhday")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
SEED_COUNT = int(os.getenv("SEED_COUNT", "200000"))
STREAM = "places:events"
STREAM_MAXLEN = int(os.getenv("STREAM_MAXLEN", "200000"))
DETAIL_TTL_S = int(os.getenv("DETAIL_TTL_S", "300"))

CATEGORIES = {
    "an-uong": "Ăn uống",
    "ca-phe": "Cà phê",
    "khach-san": "Khách sạn",
    "cay-xang": "Cây xăng",
    "sieu-thi": "Siêu thị",
    "tiem-thuoc": "Tiệm thuốc",
}
