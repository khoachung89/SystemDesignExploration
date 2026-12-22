//! idgen: one replica of a distributed unique-ID service. It offers several ways to make IDs
//! side by side so they can be compared: snowflake, UUID v4 / v7, a ticket server, two
//! odd/even ticket servers and segment (block) allocation.

mod db;
mod segment;
mod snowflake;

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use deadpool_postgres::Pool;
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::{Duration, Instant};

struct App {
    node: String,
    datacenter: i32,
    pool: Pool,
    snow: snowflake::Snowflake,
    segments: Arc<segment::Segments>,
    lease_expires: AtomicI64, // unix ms
}

type Shared = Arc<App>;

const STRATEGIES: [&str; 6] = ["snowflake", "uuid4", "uuid7", "ticket", "ticket_pair", "segment"];

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_env_filter(std::env::var("RUST_LOG").unwrap_or_else(|_| "info".into())).init();
    let node = std::env::var("NODE_NAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "idgen".into());
    let datacenter: i32 = env_num("DATACENTER", 1);
    let epoch_ms: i64 = env_num("EPOCH_MS", 1_767_225_600_000); // 2026-01-01T00:00:00Z
    let url = std::env::var("DATABASE_URL").unwrap_or_else(|_| "postgres://idgen:idgen@localhost:5432/idgen".into());
    let pool = db::pool(&url);
    loop {
        match db::migrate(&pool, datacenter, (snowflake::MAX_WORKER + 1) as i32).await {
            Ok(()) => break,
            Err(e) => {
                tracing::warn!("database not ready: {e}");
                tokio::time::sleep(Duration::from_secs(2)).await;
            }
        }
    }
    let app = Arc::new(App {
        segments: segment::Segments::new(pool.clone(), "order"),
        snow: snowflake::Snowflake::new(epoch_ms, datacenter as u64),
        node,
        datacenter,
        pool,
        lease_expires: AtomicI64::new(0),
    });
    tokio::spawn(lease_loop(app.clone()));

    let routes = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/api/info", get(info))
        .route("/api/next", get(next))
        .route("/api/decode/{id}", get(decode))
        .route("/api/bench", post(bench))
        .route("/api/workers", get(workers))
        .route("/api/clock", post(clock))
        .route("/api/reset", post(reset))
        .with_state(app.clone());

    let addr = std::env::var("LISTEN").unwrap_or_else(|_| "0.0.0.0:8080".into());
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    tracing::info!(node = %app.node, %addr, "idgen listening");
    let a = app.clone();
    axum::serve(listener, routes)
        .with_graceful_shutdown(async move {
            // Docker and Kubernetes send SIGTERM; Ctrl+C sends SIGINT.
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal");
            tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
            // Give the worker ID back so a new replica can take it at once.
            a.snow.set_worker(None);
            db::release(&a.pool, a.datacenter, &a.node).await;
        })
        .await
        .unwrap();
}

/// Holds a worker-ID lease: claim at start, renew every 2 s for 10 s. If renewal fails
/// (database unreachable, lease taken over) the replica stops issuing snowflake IDs,
/// because two replicas with the same worker ID would produce duplicates.
async fn lease_loop(app: Shared) {
    const TTL_S: i32 = 10;
    let mut tick = tokio::time::interval(Duration::from_secs(2));
    loop {
        tick.tick().await;
        match db::claim_or_renew(&app.pool, app.datacenter, &app.node, TTL_S).await {
            Ok(Some((worker, skew))) => {
                if app.snow.worker() != Some(worker as u64) {
                    tracing::info!(worker, "holding worker ID");
                }
                app.snow.set_worker(Some(worker as u64));
                app.snow.set_skew(skew);
                app.lease_expires.store(now_ms() + TTL_S as i64 * 1000, Ordering::Relaxed);
            }
            Ok(None) => {
                tracing::warn!("no free worker ID");
                app.snow.set_worker(None);
            }
            Err(e) => {
                // Keep issuing until our own lease would have expired, then stop.
                if now_ms() >= app.lease_expires.load(Ordering::Relaxed) - 2000 {
                    app.snow.set_worker(None);
                }
                tracing::warn!("lease renewal failed: {e}");
            }
        }
    }
}

#[derive(Deserialize)]
struct NextQ {
    strategy: Option<String>,
    count: Option<usize>,
}

async fn next(State(app): State<Shared>, Query(q): Query<NextQ>) -> Response {
    let strategy = q.strategy.unwrap_or_else(|| "snowflake".into());
    let count = q.count.unwrap_or(1).clamp(1, 10_000);
    let start = Instant::now();
    match generate(&app, &strategy, count).await {
        Ok(ids) => Json(json!({
            "strategy": strategy, "node": app.node, "worker_id": app.snow.worker(),
            "count": ids.len(), "ms": start.elapsed().as_secs_f64() * 1000.0, "ids": ids,
        }))
        .into_response(),
        Err((code, e)) => (code, Json(json!({"error": e, "node": app.node, "strategy": strategy}))).into_response(),
    }
}

async fn generate(app: &App, strategy: &str, count: usize) -> Result<Vec<String>, (StatusCode, String)> {
    let db_err = |e: String| (StatusCode::SERVICE_UNAVAILABLE, e);
    Ok(match strategy {
        "snowflake" => {
            let mut v = Vec::with_capacity(count);
            for _ in 0..count {
                v.push(app.snow.next_id().map_err(|e| (StatusCode::SERVICE_UNAVAILABLE, e.to_string()))?.to_string());
            }
            v
        }
        "uuid4" => (0..count).map(|_| uuid::Uuid::new_v4().to_string()).collect(),
        "uuid7" => (0..count).map(|_| uuid::Uuid::now_v7().to_string()).collect(),
        "ticket" => db::tickets(&app.pool, "ticket_seq", count as i64).await.map_err(db_err)?.iter().map(i64::to_string).collect(),
        "ticket_pair" => {
            // Each request picks one of two "servers" (odd or even numbers), like a load balancer would.
            let seq = if rand_bit() { "ticket_odd" } else { "ticket_even" };
            db::tickets(&app.pool, seq, count as i64).await.map_err(db_err)?.iter().map(i64::to_string).collect()
        }
        "segment" => app.segments.next(count).await.map_err(db_err)?.iter().map(i64::to_string).collect(),
        _ => return Err((StatusCode::BAD_REQUEST, format!("unknown strategy; use one of {STRATEGIES:?}"))),
    })
}

fn rand_bit() -> bool {
    uuid::Uuid::new_v4().as_bytes()[0] & 1 == 1
}

#[derive(Deserialize)]
struct BenchQ {
    strategy: String,
    count: Option<usize>,
}

/// Times `count` IDs made one at a time inside this replica, to compare the cost per ID.
async fn bench(State(app): State<Shared>, Query(q): Query<BenchQ>) -> Response {
    let count = q.count.unwrap_or(10_000).clamp(1, 200_000);
    let calls_before = app.segments.db_calls.load(Ordering::Relaxed);
    let start = Instant::now();
    let mut made = 0usize;
    let mut err = None;
    for _ in 0..count {
        match generate(&app, &q.strategy, 1).await {
            Ok(_) => made += 1,
            Err((_, e)) => {
                err = Some(e);
                break;
            }
        }
    }
    let secs = start.elapsed().as_secs_f64();
    let db_calls = match q.strategy.as_str() {
        "ticket" | "ticket_pair" => made as i64,
        "segment" => app.segments.db_calls.load(Ordering::Relaxed) - calls_before,
        _ => 0,
    };
    Json(json!({
        "strategy": q.strategy, "node": app.node, "made": made, "seconds": secs,
        "per_second": made as f64 / secs.max(1e-9), "us_per_id": secs * 1e6 / made.max(1) as f64,
        "db_calls": db_calls, "error": err,
    }))
    .into_response()
}

async fn decode(State(app): State<Shared>, Path(id): Path<String>) -> Response {
    match id.parse::<u64>() {
        Ok(v) => Json(json!({
            "parts": app.snow.decode(v),
            "layout": {"sign": 1, "timestamp": snowflake::TIME_BITS, "datacenter": snowflake::DC_BITS,
                       "worker": snowflake::WORKER_BITS, "sequence": snowflake::SEQ_BITS},
            "epoch_ms": app.snow.epoch_ms(),
        }))
        .into_response(),
        Err(_) => (StatusCode::BAD_REQUEST, Json(json!({"error": "not a 64-bit unsigned integer"}))).into_response(),
    }
}

async fn info(State(app): State<Shared>) -> Json<Value> {
    Json(json!({
        "node": app.node, "datacenter": app.snow.datacenter(), "worker_id": app.snow.worker(),
        "epoch_ms": app.snow.epoch_ms(), "skew_ms": app.snow.skew(),
        "lease_expires_in_ms": app.lease_expires.load(Ordering::Relaxed) - now_ms(),
        "clock_waits": app.snow.waits.load(Ordering::Relaxed),
        "clock_refusals": app.snow.refusals.load(Ordering::Relaxed),
        "sequence_rollovers": app.snow.seq_rollovers.load(Ordering::Relaxed),
        "segment": app.segments.state().await,
        "strategies": STRATEGIES,
        "years_of_ids": (1u64 << snowflake::TIME_BITS) as f64 / 1000.0 / 3600.0 / 24.0 / 365.25,
    }))
}

async fn workers(State(app): State<Shared>) -> Response {
    match db::leases(&app.pool, app.datacenter).await {
        Ok(l) => Json(json!({"datacenter": app.datacenter, "leases": l, "answered_by": app.node})).into_response(),
        Err(e) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": e}))).into_response(),
    }
}

#[derive(Deserialize)]
struct ClockReq {
    node: String,
    skew_ms: i64,
}

/// Demo: ask one replica to pretend its clock jumped. Stored with its lease, so whichever
/// replica answers this request, the target picks it up on its next renewal (≤ 2 s).
async fn clock(State(app): State<Shared>, Json(r): Json<ClockReq>) -> Response {
    match db::set_skew(&app.pool, app.datacenter, &r.node, r.skew_ms).await {
        Ok(0) => (StatusCode::NOT_FOUND, Json(json!({"error": "no replica holds a lease under that name"}))).into_response(),
        Ok(_) => Json(json!({"node": r.node, "skew_ms": r.skew_ms, "applies_within_ms": 2000})).into_response(),
        Err(e) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": e}))).into_response(),
    }
}

async fn reset(State(app): State<Shared>) -> Response {
    match db::reset_demo(&app.pool).await {
        Ok(()) => {
            app.segments.clear().await;
            Json(json!({"reset": true, "note": "other replicas keep the segment they already hold"})).into_response()
        }
        Err(e) => (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": e}))).into_response(),
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}

fn env_num<T: std::str::FromStr>(k: &str, def: T) -> T {
    std::env::var(k).ok().and_then(|v| v.parse().ok()).unwrap_or(def)
}
