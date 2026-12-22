//! Everything that needs PostgreSQL: worker-ID leases, the ticket server and segment allocation.

use deadpool_postgres::{Config, Pool, Runtime};
use serde::Serialize;
use tokio_postgres::NoTls;

pub fn pool(url: &str) -> Pool {
    let mut cfg = Config::new();
    cfg.url = Some(url.to_string());
    cfg.pool = Some(deadpool_postgres::PoolConfig::new(16));
    cfg.create_pool(Some(Runtime::Tokio1), NoTls).expect("bad DATABASE_URL")
}

/// Readable error text: tokio-postgres prints only "db error" for server-side errors.
pub fn pg(e: tokio_postgres::Error) -> String {
    match e.as_db_error() {
        Some(d) => format!("{}: {}", d.code().code(), d.message()),
        None => e.to_string(),
    }
}

/// Creates the tables once. Several replicas start together, so a transaction-level
/// advisory lock makes them run this one after another. Being transaction-level, the
/// lock is released on COMMIT or on error, so a failed migration cannot leave it held.
pub async fn migrate(pool: &Pool, datacenter: i32, workers: i32) -> Result<(), String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    c.batch_execute(&format!(
        "BEGIN;
         SELECT pg_advisory_xact_lock(707);
         CREATE TABLE IF NOT EXISTS worker_leases (
           datacenter int NOT NULL, worker_id int NOT NULL,
           holder text, expires_at timestamptz NOT NULL DEFAULT 'epoch',
           skew_ms bigint NOT NULL DEFAULT 0,       -- demo: clock jump requested by the UI
           PRIMARY KEY (datacenter, worker_id));
         INSERT INTO worker_leases (datacenter, worker_id)
           SELECT {datacenter}, g FROM generate_series(0, {last}) g ON CONFLICT DO NOTHING;
         -- Ticket server: one sequence hands out every ID.
         CREATE SEQUENCE IF NOT EXISTS ticket_seq;
         -- Two ticket servers that never overlap: odd and even numbers.
         CREATE SEQUENCE IF NOT EXISTS ticket_odd  START 1 INCREMENT 2;
         CREATE SEQUENCE IF NOT EXISTS ticket_even START 2 INCREMENT 2;
         -- Segments: each replica reserves a block of IDs with one UPDATE.
         CREATE TABLE IF NOT EXISTS id_segments (name text PRIMARY KEY, max_id bigint NOT NULL, step int NOT NULL);
         INSERT INTO id_segments VALUES ('order', 0, 1000) ON CONFLICT DO NOTHING;
         COMMIT;",
        last = workers - 1
    ))
    .await
    .map_err(pg)
}

/// Takes a free (or expired, or already ours) worker ID for `ttl_s` seconds.
/// Returns the worker ID and the clock skew the UI asked this holder to simulate.
pub async fn claim_or_renew(pool: &Pool, dc: i32, holder: &str, ttl_s: i32) -> Result<Option<(i32, i64)>, String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    let row = c
        .query_opt(
            "UPDATE worker_leases SET holder = $2, expires_at = now() + make_interval(secs => $3)
             WHERE (datacenter, worker_id) = (
               SELECT datacenter, worker_id FROM worker_leases
               WHERE datacenter = $1 AND (holder = $2 OR expires_at < now())
               ORDER BY (holder IS NOT DISTINCT FROM $2) DESC, worker_id LIMIT 1 FOR UPDATE SKIP LOCKED)
             RETURNING worker_id, skew_ms",
            &[&dc, &holder, &(ttl_s as f64)],
        )
        .await
        .map_err(pg)?;
    Ok(row.map(|r| (r.get(0), r.get(1))))
}

pub async fn release(pool: &Pool, dc: i32, holder: &str) {
    if let Ok(c) = pool.get().await {
        let _ = c
            .execute("UPDATE worker_leases SET holder = NULL, expires_at = 'epoch', skew_ms = 0 WHERE datacenter = $1 AND holder = $2", &[&dc, &holder])
            .await;
    }
}

#[derive(Serialize)]
pub struct Lease {
    pub worker_id: i32,
    pub holder: String,
    pub expires_in_ms: i64,
    pub skew_ms: i64,
}

pub async fn leases(pool: &Pool, dc: i32) -> Result<Vec<Lease>, String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    let rows = c
        .query(
            "SELECT worker_id, holder, (extract(epoch FROM expires_at - now()) * 1000)::bigint, skew_ms
             FROM worker_leases WHERE datacenter = $1 AND holder IS NOT NULL ORDER BY worker_id",
            &[&dc],
        )
        .await
        .map_err(pg)?;
    Ok(rows.iter().map(|r| Lease { worker_id: r.get(0), holder: r.get(1), expires_in_ms: r.get(2), skew_ms: r.get(3) }).collect())
}

pub async fn set_skew(pool: &Pool, dc: i32, holder: &str, skew_ms: i64) -> Result<u64, String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    c.execute("UPDATE worker_leases SET skew_ms = $3 WHERE datacenter = $1 AND holder = $2", &[&dc, &holder, &skew_ms])
        .await
        .map_err(|e| e.to_string())
}

/// One round trip per ID: simple and gap-free-ish, but every ID waits on the database.
pub async fn tickets(pool: &Pool, seq: &str, count: i64) -> Result<Vec<i64>, String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    let stmt = c.prepare_cached(&format!("SELECT nextval('{seq}')")).await.map_err(pg)?;
    let mut out = Vec::with_capacity(count as usize);
    for _ in 0..count {
        out.push(c.query_one(&stmt, &[]).await.map_err(pg)?.get(0));
    }
    Ok(out)
}

/// Reserves the next block of IDs: returns (first, last) inclusive.
pub async fn reserve_segment(pool: &Pool, name: &str) -> Result<(i64, i64), String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    let r = c
        .query_one("UPDATE id_segments SET max_id = max_id + step WHERE name = $1 RETURNING max_id, step", &[&name])
        .await
        .map_err(pg)?;
    let (max, step): (i64, i32) = (r.get(0), r.get(1));
    Ok((max - step as i64 + 1, max))
}

pub async fn reset_demo(pool: &Pool) -> Result<(), String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    c.batch_execute(
        "ALTER SEQUENCE ticket_seq RESTART; ALTER SEQUENCE ticket_odd RESTART; ALTER SEQUENCE ticket_even RESTART;
         UPDATE id_segments SET max_id = 0; UPDATE worker_leases SET skew_ms = 0;",
    )
    .await
    .map_err(|e| e.to_string())
}
