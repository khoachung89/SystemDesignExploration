"""PostgreSQL: the source of truth for users, the follow graph, posts and likes."""
from __future__ import annotations

from psycopg_pool import AsyncConnectionPool
from psycopg.rows import dict_row

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id      bigint PRIMARY KEY,
    name    text NOT NULL,
    handle  text NOT NULL UNIQUE,
    color   text NOT NULL DEFAULT '#64748b',
    is_bot  boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS follows (
    follower  bigint NOT NULL REFERENCES users(id),
    followee  bigint NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (follower, followee),
    CHECK (follower <> followee)
);
-- "who follows X" is what fanout reads, page by page in id order
CREATE INDEX IF NOT EXISTS follows_by_followee ON follows (followee, follower);
CREATE TABLE IF NOT EXISTS posts (
    id          bigserial PRIMARY KEY,
    author_id   bigint NOT NULL REFERENCES users(id),
    body        text NOT NULL,
    like_count  int NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS posts_by_author ON posts (author_id, created_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS likes (
    post_id  bigint NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id  bigint NOT NULL REFERENCES users(id),
    PRIMARY KEY (post_id, user_id)
);
"""

NAMED = [
    (1, "An", "an", "#2563eb"),
    (2, "Bình", "binh", "#16a34a"),
    (3, "Chi", "chi", "#db2777"),
    (4, "Dũng", "dung", "#ea580c"),
    (5, "Mai", "mai", "#7c3aed"),      # follows 500 bots: shows what pulling costs
    (6, "Sao Hạng A", "sao", "#ca8a04"),  # followed by every bot: the celebrity
]
CELEB = 6
HEAVY_READER = 5
BOT_BASE = 1000
BOT_AUTHORS = 500  # bots 1001..1500 each wrote one post and Mai follows them

SEED_POSTS = [
    (1, "Chào cả nhà, mình vừa chuyển sang đội hạ tầng.", 300),
    (2, "Có ai đi cà phê sáng thứ bảy không?", 260),
    (3, "Ảnh hoàng hôn ở Hồ Tây hôm qua đẹp lắm.", 240),
    (4, "Đang đọc lại về consistent hashing, hay thật.", 200),
    (6, "Cảm ơn mọi người đã đến buổi biểu diễn tối qua!", 180),
    (1, "Mẹo: đặt chỉ mục đúng cột thì truy vấn nhanh hẳn.", 150),
    (6, "Tuần sau mình ra bài hát mới nhé.", 120),
    (2, "Cuối tuần này chạy bộ 10 km.", 90),
    (5, "Theo dõi nhiều người quá, feed của mình chạy hơi chậm.", 60),
    (3, "Hôm nay thử nấu phở bò.", 30),
]


def make_pool() -> AsyncConnectionPool:
    return AsyncConnectionPool(
        config.database_url(), min_size=1, max_size=10, open=False,
        kwargs={"row_factory": dict_row, "autocommit": True},
    )


async def init(pool: AsyncConnectionPool, force_reseed: bool = False) -> bool:
    """Create the schema and seed it once. Returns True if it seeded now."""
    async with pool.connection() as c:
        await c.execute("SELECT pg_advisory_lock(1111)")
        try:
            await c.execute(SCHEMA)
            if force_reseed:
                await c.execute("TRUNCATE likes, posts, follows, users RESTART IDENTITY CASCADE")
            row = await (await c.execute("SELECT count(*) AS n FROM users")).fetchone()
            if row["n"] > 0:
                return False
            async with c.transaction():  # all or nothing, so a failed seed is retried cleanly
                await seed(c)
            return True
        finally:
            await c.execute("SELECT pg_advisory_unlock(1111)")


async def seed(c) -> None:
    bots = config.seed_bots()
    for uid, name, handle, color in NAMED:
        await c.execute("INSERT INTO users (id, name, handle, color) VALUES (%s,%s,%s,%s)", (uid, name, handle, color))
    await c.execute(
        "INSERT INTO users (id, name, handle, is_bot) "
        "SELECT g, 'bot-' || (g - %s), 'bot' || (g - %s), true FROM generate_series(%s::int, %s::int) g",
        (BOT_BASE, BOT_BASE, BOT_BASE + 1, BOT_BASE + bots),
    )
    # the named people follow each other and the celebrity
    for a, *_ in NAMED[:5]:
        for b, *_ in NAMED:
            if a != b:
                await c.execute("INSERT INTO follows (follower, followee) VALUES (%s,%s)", (a, b))
    # every bot follows the celebrity; Mai follows the first 500 bots
    await c.execute(
        "INSERT INTO follows (follower, followee) SELECT g, %s FROM generate_series(%s::int, %s::int) g",
        (CELEB, BOT_BASE + 1, BOT_BASE + bots),
    )
    n_authors = min(BOT_AUTHORS, bots)
    await c.execute(
        "INSERT INTO follows (follower, followee) SELECT %s, g FROM generate_series(%s::int, %s::int) g",
        (HEAVY_READER, BOT_BASE + 1, BOT_BASE + n_authors),
    )
    for author, body, minutes_ago in SEED_POSTS:
        await c.execute(
            "INSERT INTO posts (author_id, body, created_at) VALUES (%s, %s, now() - make_interval(mins => %s))",
            (author, body, minutes_ago),
        )
    await c.execute(
        "INSERT INTO posts (author_id, body, created_at) "
        "SELECT g, 'Bài tự động của bot-' || (g - %s), now() - make_interval(secs => (g - %s) * 7) "
        "FROM generate_series(%s::int, %s::int) g",
        (BOT_BASE, BOT_BASE, BOT_BASE + 1, BOT_BASE + n_authors),
    )
