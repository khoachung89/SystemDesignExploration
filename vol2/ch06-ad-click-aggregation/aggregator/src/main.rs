//! Streaming aggregator for one partition of the click log.
//!
//! Reads clicks:<p> from a checkpointed position, counts per minute / ad /
//! country, and writes each finished minute together with the new checkpoint
//! (log position + open-window snapshot) in ONE PostgreSQL transaction. After a
//! crash it reloads the snapshot and re-reads from the checkpoint, so every
//! click affects the stored counts exactly once.

mod window;

use axum::{Json, Router, extract::State as AxState, routing::{get, post}};
use redis::AsyncCommands;
use redis::streams::{StreamReadOptions, StreamReadReply};
use serde_json::json;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio_postgres::{Client, NoTls};
use window::{Closed, Outcome, Rules, State};

fn env(k: &str, d: &str) -> String {
    std::env::var(k).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| d.to_string())
}
fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

/// PARTITION, or the ordinal at the end of a StatefulSet pod name (aggregator-1).
fn partition() -> i32 {
    if let Ok(p) = std::env::var("PARTITION") {
        if let Ok(n) = p.parse() {
            return n;
        }
    }
    let host = std::fs::read_to_string("/etc/hostname").unwrap_or_default();
    host.trim().rsplit('-').next().and_then(|s| s.parse().ok()).unwrap_or(0)
}

#[derive(Default, Clone, serde::Serialize)]
struct Stats {
    partition: i32,
    leader: bool,
    last_id: String,
    watermark: i64,
    max_event_ts: i64,
    open_windows: usize,
    processed: u64,
    duplicates: u64,
    late: u64,
    windows_closed: u64,
    rows_written: u64,
    rows_conflicted: u64,
    checkpoints: u64,
    last_checkpoint_ms: i64,
    resumed_from: String,
    replayed_after_restart: u64,
    lag_ms: i64,
}

type Shared = Arc<Mutex<Stats>>;

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS minute_ad_counts (
  minute timestamptz NOT NULL, ad_id text NOT NULL, country text NOT NULL,
  valid bigint NOT NULL, invalid bigint NOT NULL,
  source text NOT NULL DEFAULT 'stream',
  PRIMARY KEY (minute, ad_id, country));
CREATE INDEX IF NOT EXISTS minute_ad_counts_ad ON minute_ad_counts (ad_id, minute);
CREATE TABLE IF NOT EXISTS window_stats (
  minute timestamptz NOT NULL, partition int NOT NULL,
  events bigint NOT NULL, dups bigint NOT NULL, invalid bigint NOT NULL,
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (minute, partition));
CREATE TABLE IF NOT EXISTS late_clicks (
  click_id text PRIMARY KEY, minute timestamptz NOT NULL, ad_id text NOT NULL,
  partition int NOT NULL, ts bigint NOT NULL, arrived_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS checkpoints (
  partition int PRIMARY KEY, last_id text NOT NULL, snapshot jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now());
"#;

async fn connect_pg(url: &str) -> Client {
    loop {
        match tokio_postgres::connect(url, NoTls).await {
            Ok((client, conn)) => {
                tokio::spawn(async move {
                    if let Err(e) = conn.await {
                        eprintln!("postgres connection ended: {e}");
                        std::process::exit(1); // let the supervisor restart us with a clean state
                    }
                });
                return client;
            }
            Err(e) => {
                eprintln!("postgres not ready: {e}");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    }
}

/// Write finished windows, late clicks and the checkpoint atomically.
async fn commit(
    pg: &mut Client, p: i32, last_id: &str, state: &State, closed: &[Closed],
    late: &[(window::Click, i64)],
) -> Result<(u64, u64), tokio_postgres::Error> {
    let tx = pg.transaction().await?;
    let mut written = 0u64;
    let mut conflicted = 0u64;
    let ins = tx
        .prepare(
            "INSERT INTO minute_ad_counts(minute, ad_id, country, valid, invalid)
             VALUES (to_timestamp($1::bigint / 1000.0), $2, $3, $4, $5)
             ON CONFLICT DO NOTHING",
        )
        .await?;
    for w in closed {
        for r in &w.rows {
            let n = tx.execute(&ins, &[&r.minute, &r.ad_id, &r.country, &r.valid, &r.invalid]).await?;
            if n == 1 { written += 1 } else { conflicted += 1 }
        }
        tx.execute(
            "INSERT INTO window_stats(minute, partition, events, dups, invalid)
             VALUES (to_timestamp($1::bigint / 1000.0), $2, $3, $4, $5) ON CONFLICT DO NOTHING",
            &[&w.minute, &p, &w.events, &w.dups, &w.invalid],
        )
        .await?;
    }
    for (c, minute) in late {
        tx.execute(
            "INSERT INTO late_clicks(click_id, minute, ad_id, partition, ts)
             VALUES ($1, to_timestamp($2::bigint / 1000.0), $3, $4, $5) ON CONFLICT DO NOTHING",
            &[&c.click_id, minute, &c.ad_id, &p, &c.ts],
        )
        .await?;
    }
    let snap = serde_json::to_value(state).unwrap();
    tx.execute(
        "INSERT INTO checkpoints(partition, last_id, snapshot) VALUES ($1, $2, $3)
         ON CONFLICT (partition) DO UPDATE SET last_id = EXCLUDED.last_id,
           snapshot = EXCLUDED.snapshot, updated_at = now()",
        &[&p, &last_id, &tokio_postgres::types::Json(&snap)],
    )
    .await?;
    tx.commit().await?;
    Ok((written, conflicted))
}

#[tokio::main]
async fn main() {
    let p = partition();
    let rules = Rules {
        window_ms: env("WINDOW_S", "60").parse::<i64>().unwrap() * 1000,
        lateness_ms: env("ALLOWED_LATENESS_S", "20").parse::<i64>().unwrap() * 1000,
        bot_threshold: env("BOT_THRESHOLD", "30").parse().unwrap(),
    };
    let checkpoint_every = Duration::from_secs(env("CHECKPOINT_S", "5").parse().unwrap());
    let idle_after = env("IDLE_ADVANCE_S", "10").parse::<i64>().unwrap() * 1000;
    let key = format!("clicks:{p}");
    let stats: Shared = Arc::new(Mutex::new(Stats { partition: p, ..Default::default() }));

    // Small HTTP side door: stats for the dashboard, and a crash button for the lesson.
    let app = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/stats", get(|AxState(s): AxState<Shared>| async move { Json(json!(s.lock().unwrap().clone())) }))
        .route("/crash", post(|| async {
            eprintln!("crash requested: exiting without a checkpoint");
            std::process::exit(3);
            #[allow(unreachable_code)]
            ""
        }))
        .with_state(stats.clone());
    let listener = tokio::net::TcpListener::bind(env("LISTEN", "0.0.0.0:9100")).await.unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let db_url = env("DATABASE_URL", "postgresql://ads:ads@localhost:5432/ads");
    let mut pg = connect_pg(&db_url).await;
    pg.batch_execute("SELECT pg_advisory_lock(6100)").await.unwrap();
    pg.batch_execute(SCHEMA).await.unwrap();
    pg.batch_execute("SELECT pg_advisory_unlock(6100)").await.unwrap();

    // One writer per partition: a second copy waits here until the first dies.
    let lock_id = 6200i64 + p as i64;
    loop {
        let got: bool = pg.query_one("SELECT pg_try_advisory_lock($1)", &[&lock_id]).await.unwrap().get(0);
        if got { break }
        eprintln!("partition {p} has a writer already; standing by");
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    stats.lock().unwrap().leader = true;

    let (mut last_id, mut state) = match pg
        .query_opt("SELECT last_id, snapshot FROM checkpoints WHERE partition = $1", &[&p])
        .await
        .unwrap()
    {
        Some(row) => {
            let snap: serde_json::Value = row.get(1);
            (row.get::<_, String>(0), serde_json::from_value(snap).unwrap_or_default())
        }
        None => ("0".to_string(), State::default()),
    };
    eprintln!("partition {p}: resuming after {last_id}, {} open windows", state.windows.len());
    {
        let mut s = stats.lock().unwrap();
        s.resumed_from = last_id.clone();
        s.last_id = last_id.clone();
    }

    let client = redis::Client::open(env("REDIS_URL", "redis://localhost:6379/0")).unwrap();
    let mut rds = loop {
        match client.get_multiplexed_async_connection().await {
            Ok(c) => break c,
            Err(e) => { eprintln!("redis not ready: {e}"); tokio::time::sleep(Duration::from_secs(2)).await }
        }
    };
    let opts = StreamReadOptions::default().count(500).block(1000);
    let mut pending_late: Vec<(window::Click, i64)> = Vec::new();
    let mut last_commit = Instant::now();
    let mut last_input = now_ms();
    let started = now_ms();
    let mut dirty = false;

    loop {
        let reply: StreamReadReply = match rds.xread_options(&[&key], &[&last_id], &opts).await {
            Ok(r) => r,
            Err(e) => {
                eprintln!("xread: {e}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
        };
        let mut n = 0u64;
        let (mut dups, mut late) = (0u64, 0u64);
        let mut newest_recv = 0i64;
        for k in reply.keys {
            for entry in k.ids {
                last_id = entry.id.clone();
                n += 1;
                let raw: Option<String> = entry.get("d");
                let Some(c) = raw.and_then(|s| serde_json::from_str::<window::Click>(&s).ok()) else { continue };
                newest_recv = newest_recv.max(c.recv);
                match state.add(&c, &rules) {
                    Outcome::Counted => {}
                    Outcome::Duplicate => dups += 1,
                    Outcome::Late(minute) => { late += 1; pending_late.push((c, minute)) }
                }
            }
        }
        if n > 0 {
            last_input = now_ms();
            dirty = true;
        } else if now_ms() - last_input > idle_after {
            // Nothing arrived for a while: let time move on so the last minute closes.
            state.idle_advance(now_ms() - rules.lateness_ms - idle_after);
        }
        let closed = state.close_ready(&rules);
        if !closed.is_empty() || (dirty && last_commit.elapsed() >= checkpoint_every) {
            match commit(&mut pg, p, &last_id, &state, &closed, &pending_late).await {
                Ok((w, c)) => {
                    let mut s = stats.lock().unwrap();
                    s.rows_written += w;
                    s.rows_conflicted += c;
                    s.windows_closed += closed.len() as u64;
                    s.checkpoints += 1;
                    s.last_checkpoint_ms = now_ms();
                    pending_late.clear();
                    last_commit = Instant::now();
                    dirty = false;
                }
                Err(e) => {
                    // The transaction rolled back. Exit and start again from the last
                    // committed checkpoint rather than guess what is in memory.
                    eprintln!("commit failed, restarting from checkpoint: {e}");
                    std::process::exit(1);
                }
            }
        }
        let mut s = stats.lock().unwrap();
        s.processed += n;
        s.duplicates += dups;
        s.late += late;
        s.last_id = last_id.clone();
        s.watermark = state.watermark;
        s.max_event_ts = state.max_event_ts;
        s.open_windows = state.windows.len();
        if newest_recv > 0 {
            s.lag_ms = now_ms() - newest_recv;
            if newest_recv < started { s.replayed_after_restart += n }
        } else if n == 0 {
            s.lag_ms = 0;
        }
    }
}
