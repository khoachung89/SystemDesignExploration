import os

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://loidi:loidi@localhost:5432/loidi")
REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")
ROUTER_URL = os.getenv("ROUTER_URL", "http://localhost:8080")
TILES_URL = os.getenv("TILES_URL", "http://localhost:8090/routing")
GPS_STREAM = "gps"
GPS_MAXLEN = int(os.getenv("GPS_MAXLEN", "200000"))
TRAFFIC_GROUP = "traffic"
API_URL = os.getenv("API_URL", "http://localhost:8000")
