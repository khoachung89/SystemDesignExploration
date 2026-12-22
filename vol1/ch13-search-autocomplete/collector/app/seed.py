"""Made-up search history: a few thousand plausible queries with a long-tail
(Zipf-like) popularity, spread over the last week."""
import random
import time

from . import config, text

PLACES = ["hà nội", "hồ chí minh", "đà nẵng", "huế", "hội an", "nha trang", "đà lạt", "hạ long", "sa pa", "cần thơ",
          "phú quốc", "quy nhơn", "vũng tàu", "ninh bình", "hà giang", "hải phòng", "buôn ma thuột", "mộc châu"]
PLACE_TAILS = ["thời tiết", "du lịch", "khách sạn", "ăn gì", "vé máy bay", "homestay", "lịch trình 3 ngày", "đặc sản",
               "quán cà phê đẹp", "bản đồ", "chợ đêm", "giá vé xe khách"]
FOODS = ["phở bò", "bún chả", "bánh mì", "cơm tấm", "bún bò huế", "bánh xèo", "gỏi cuốn", "chè", "cà phê trứng",
         "bánh cuốn", "mì quảng", "cao lầu", "hủ tiếu", "xôi xéo", "nem rán"]
FOOD_TAILS = ["cách nấu", "ngon gần đây", "bao nhiêu calo", "công thức", "quán ngon"]
TECH = ["golang", "rust", "python", "react", "next.js", "postgresql", "redis", "kafka", "docker", "kubernetes",
        "typescript", "java", "javascript", "c#", ".net 9", "fastapi", "nginx", "grpc", "graphql", "terraform",
        "elasticsearch", "mongodb", "rabbitmq", "linux", "git"]
TECH_TAILS = ["tutorial", "là gì", "vs", "interview questions", "best practices", "performance", "tiếng việt",
              "cài đặt", "ví dụ", "docker compose", "connection pool", "goroutine", "async await", "index",
              "lỗi thường gặp", "khoá học", "roadmap 2027"]
MISC = ["lịch âm hôm nay", "tỷ giá usd", "giá vàng hôm nay", "kết quả xổ số", "dịch tiếng anh", "đổi đơn vị",
        "máy tính online", "giờ thế giới", "tra cứu mã bưu chính", "lịch nghỉ tết 2027", "đặt lịch khám",
        "học tiếng nhật", "học tiếng anh giao tiếp", "mẫu cv xin việc", "viết email xin nghỉ phép"]


def corpus(n: int, rnd: random.Random) -> list[str]:
    out: set[str] = set(MISC)
    for p in PLACES:
        out.add(p)
        for t in PLACE_TAILS:
            out.add(f"{p} {t}")
            out.add(f"{t} {p}")
    for f in FOODS:
        out.add(f)
        for t in FOOD_TAILS:
            out.add(f"{t} {f}" if t in ("cách nấu", "công thức") else f"{f} {t}")
    for a in TECH:
        out.add(a)
        for t in TECH_TAILS:
            out.add(f"{a} {t}")
        for b in rnd.sample(TECH, 6):
            if a != b:
                out.add(f"{a} vs {b}")
    base = sorted(out)
    # long tail: rare variants (as people actually type them), up to n in total
    extras = ["2026", "2027", "mới nhất", "cho người mới", "nâng cao", "pdf", "youtube", "reddit", "review",
              "miễn phí", "online", "ở đâu", "giá rẻ", "chi tiết", "hướng dẫn"]
    variants = [f"{q} {e}" for q in base for e in extras]
    rnd.shuffle(variants)
    tail = []
    for v in variants:
        if len(out) + len(tail) >= n:
            break
        if v not in out:
            tail.append(v)
    # popularity order: the short, common queries first (in random order),
    # then the long variants, which stay rare
    rnd.shuffle(base)
    return base + tail


def run(conn, n: int | None = None) -> int:
    n = n or config.SEED_QUERIES
    rnd = random.Random(13)
    qs = corpus(n, rnd)
    now_h = int(time.time() // 3600)
    hours = config.WINDOW_DAYS * 24
    rows: dict[tuple[str, int], int] = {}
    for rank, q in enumerate(qs, start=1):
        total = max(1, int(200_000 / rank ** 1.05))  # Zipf-ish: a few queries are huge, most are rare
        spread = min(total, 40)
        for _ in range(spread):
            h = now_h - rnd.randrange(hours)
            key = (text.display(q), h)
            rows[key] = rows.get(key, 0) + total // spread
    with conn.cursor() as cur, cur.copy("COPY query_counts (q, hour, n) FROM STDIN") as cp:
        for (q, h), c in rows.items():
            cp.write_row((q, h, c))
    return len(qs)
