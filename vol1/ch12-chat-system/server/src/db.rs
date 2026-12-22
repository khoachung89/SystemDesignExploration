//! PostgreSQL: users, conversations, members (with read position) and messages.
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use tokio_postgres::NoTls;

pub fn pool(url: &str) -> Pool {
    let cfg: tokio_postgres::Config = url.parse().expect("DATABASE_URL");
    let mgr = Manager::from_config(cfg, NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
    Pool::builder(mgr).max_size(16).build().expect("pool")
}

pub const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS users (
    id     bigint PRIMARY KEY,
    name   text NOT NULL,
    color  text NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
    id        bigint PRIMARY KEY,
    kind      text NOT NULL CHECK (kind IN ('direct', 'group')),
    name      text,
    last_seq  bigint NOT NULL DEFAULT 0,
    last_ts   timestamptz
);
CREATE TABLE IF NOT EXISTS members (
    conv_id        bigint NOT NULL REFERENCES conversations(id),
    user_id        bigint NOT NULL REFERENCES users(id),
    last_read_seq  bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (conv_id, user_id)
);
CREATE INDEX IF NOT EXISTS members_by_user ON members (user_id);
-- One conversation's messages sit together, ordered by seq: the history query
-- is a range scan on the primary key. (At large scale this table would live in
-- a wide-column store partitioned by conv_id.)
CREATE TABLE IF NOT EXISTS messages (
    conv_id    bigint NOT NULL REFERENCES conversations(id),
    seq        bigint NOT NULL,
    sender_id  bigint NOT NULL REFERENCES users(id),
    client_id  text NOT NULL,
    body       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conv_id, seq),
    UNIQUE (conv_id, sender_id, client_id)
);
"#;

const USERS: &[(i64, &str, &str)] = &[
    (1, "An", "#2563eb"),
    (2, "Bình", "#16a34a"),
    (3, "Chi", "#db2777"),
    (4, "Dũng", "#ea580c"),
    (5, "Mai", "#7c3aed"),
];
const CONVS: &[(i64, &str, Option<&str>, &[i64])] = &[
    (1, "direct", None, &[1, 2]),
    (2, "group", Some("Nhóm dự án"), &[1, 2, 3, 4]),
    (3, "direct", None, &[3, 5]),
    (4, "group", Some("Cả nhà"), &[1, 2, 3, 4, 5]),
];
/// Load-test users and their one big group live above this id.
pub const LOAD_BASE: i64 = 1000;
pub const LOAD_CONV: i64 = 100;

pub async fn init(pool: &Pool, load_users: i64, reseed: bool) -> Result<(), tokio_postgres::Error> {
    let mut c = pool.get().await.expect("db connection");
    c.batch_execute("SELECT pg_advisory_lock(1212)").await?;
    let res = async {
        c.batch_execute(SCHEMA).await?;
        if reseed {
            c.batch_execute("TRUNCATE messages, members, conversations, users").await?;
        }
        let n: i64 = c.query_one("SELECT count(*) FROM users", &[]).await?.get(0);
        if n > 0 {
            return Ok(());
        }
        let tx = c.transaction().await?;
        for (id, name, color) in USERS {
            tx.execute("INSERT INTO users (id, name, color) VALUES ($1, $2, $3)", &[id, name, color]).await?;
        }
        for (id, kind, name, members) in CONVS {
            tx.execute("INSERT INTO conversations (id, kind, name) VALUES ($1, $2, $3)", &[id, kind, name]).await?;
            for m in *members {
                tx.execute("INSERT INTO members (conv_id, user_id) VALUES ($1, $2)", &[id, m]).await?;
            }
        }
        tx.execute(
            "INSERT INTO users (id, name, color) SELECT g, 'tải-' || (g - $1), '#64748b' FROM generate_series($2::bigint, $3::bigint) g",
            &[&LOAD_BASE, &(LOAD_BASE + 1), &(LOAD_BASE + load_users)],
        )
        .await?;
        tx.execute("INSERT INTO conversations (id, kind, name) VALUES ($1, 'group', 'Phòng thử tải')", &[&LOAD_CONV]).await?;
        tx.execute(
            "INSERT INTO members (conv_id, user_id) SELECT $1, g FROM generate_series($2::bigint, $3::bigint) g",
            &[&LOAD_CONV, &(LOAD_BASE + 1), &(LOAD_BASE + load_users)],
        )
        .await?;
        tx.commit().await
    }
    .await;
    c.batch_execute("SELECT pg_advisory_unlock(1212)").await?;
    res
}
