//! LBS: the read-only "what is near me" service of Quanh Đây.
//!
//! Each replica keeps the whole index in memory (places are small: ~100
//! bytes each, so millions fit in a few hundred MB). Replicas share nothing;
//! they all load from PostgreSQL at start and then follow the same Redis
//! stream of change events, so adding replicas adds read capacity.

mod geo;
mod index;
mod quadtree;

use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{IntoResponse, Json},
    routing::get,
    Router,
};
use index::{Index, Place, QuadSnapshot};
use quadtree::{BBox, Quad};
use redis::AsyncCommands;
use redis::streams::{StreamReadOptions, StreamReadReply};
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

const STREAM: &str = "places:events";

struct App {
    ix: RwLock<Index>,
    ready: std::sync::atomic::AtomicBool,
    started: Instant,
    load_ms: std::sync::atomic::AtomicU64,
    replica: String,
}

type Shared = Arc<App>;

fn env(k: &str, d: &str) -> String {
    std::env::var(k).unwrap_or_else(|_| d.to_string())
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_target(false).init();
    let app = Arc::new(App {
        ix: RwLock::new(Index::new()),
        ready: false.into(),
        started: Instant::now(),
        load_ms: 0.into(),
        replica: env("HOSTNAME", "lbs"),
    });
    tokio::spawn(follow(app.clone()));
    tokio::spawn(rebuild_quadtree(app.clone()));

    let router = Router::new()
        .route("/healthz", get(health))
        .route("/v1/nearby", get(nearby))
        .route("/v1/density", get(density))
        .route("/v1/quadtree", get(quad_leaves))
        .route("/v1/stats", get(stats))
        .with_state(app);
    let addr = env("LISTEN", "0.0.0.0:8080");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    tracing::info!("lbs listening on {addr}");
    axum::serve(listener, router)
        .with_graceful_shutdown(async { tokio::signal::ctrl_c().await.ok(); })
        .await
        .unwrap();
}

/// Load everything, then follow the change stream forever. On any error the
/// replica starts over from a fresh load, which is always correct.
async fn follow(app: Shared) {
    loop {
        if let Err(e) = load_and_follow(&app).await {
            tracing::warn!("index feed: {e}; reloading in 2s");
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }
}

async fn load_and_follow(app: &Shared) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let client = redis::Client::open(env("REDIS_URL", "redis://127.0.0.1:6379"))?;
    let mut con = client.get_multiplexed_async_connection().await?;
    // Remember where the stream is BEFORE reading the table. Events written
    // during the load are then replayed afterwards; upserts are idempotent.
    let last: Vec<(String, Vec<(String, String)>)> = redis::cmd("XREVRANGE").arg(STREAM).arg("+").arg("-").arg("COUNT").arg(1).query_async(&mut con).await?;
    let mut cursor = last.first().map(|e| e.0.clone()).unwrap_or_else(|| "0-0".into());

    let t = Instant::now();
    let (db, conn) = tokio_postgres::connect(&env("DATABASE_URL", "postgres://quanhday:quanhday@127.0.0.1:5432/quanhday"), tokio_postgres::NoTls).await?;
    tokio::spawn(async move {
        let _ = conn.await;
    });
    let rows = db.query("SELECT id, name, category, lat, lng, rating FROM places", &[]).await?;
    let mut fresh = Index::new();
    for r in rows {
        fresh.upsert(Place { id: r.get(0), name: r.get(1), category: r.get(2), lat: r.get(3), lng: r.get(4), rating: r.get(5) });
    }
    let pts = fresh.points();
    let qt = Instant::now();
    let tree = Quad::build(&pts);
    fresh.quad = Some(Arc::new(QuadSnapshot { tree, built_at: Instant::now(), build_ms: qt.elapsed().as_millis(), points: pts.len() }));
    let n = fresh.places.len();
    *app.ix.write().await = fresh;
    app.load_ms.store(t.elapsed().as_millis() as u64, std::sync::atomic::Ordering::Relaxed);
    app.ready.store(true, std::sync::atomic::Ordering::Relaxed);
    tracing::info!("loaded {n} places in {} ms; following {STREAM} from {cursor}", t.elapsed().as_millis());

    let opts = StreamReadOptions::default().block(5000).count(500);
    loop {
        let reply: StreamReadReply = con.xread_options(&[STREAM], &[&cursor], &opts).await?;
        for key in reply.keys {
            let mut ix = app.ix.write().await;
            for e in key.ids {
                cursor = e.id.clone();
                let get = |k: &str| -> Option<String> { e.map.get(k).and_then(|v| redis::from_redis_value::<String>(v.clone()).ok()) };
                let id: i64 = get("id").and_then(|v| v.parse().ok()).unwrap_or(0);
                match get("op").as_deref() {
                    Some("upsert") => {
                        let p = Place {
                            id,
                            name: get("name").unwrap_or_default(),
                            category: get("category").unwrap_or_default(),
                            lat: get("lat").and_then(|v| v.parse().ok()).unwrap_or(0.0),
                            lng: get("lng").and_then(|v| v.parse().ok()).unwrap_or(0.0),
                            rating: get("rating").and_then(|v| v.parse().ok()).unwrap_or(0.0),
                        };
                        ix.upsert(p);
                    }
                    Some("delete") => ix.remove(id),
                    _ => continue,
                }
                ix.applied_events += 1;
            }
        }
    }
}

/// Rebuild the quadtree from the current places every QT_REBUILD_S seconds,
/// off the request path, then swap it in.
async fn rebuild_quadtree(app: Shared) {
    let every: u64 = env("QT_REBUILD_S", "30").parse().unwrap_or(30);
    loop {
        tokio::time::sleep(Duration::from_secs(every)).await;
        if !app.ready.load(std::sync::atomic::Ordering::Relaxed) {
            continue;
        }
        let pts = app.ix.read().await.points();
        let snap = tokio::task::spawn_blocking(move || {
            let t = Instant::now();
            let tree = Quad::build(&pts);
            QuadSnapshot { tree, built_at: Instant::now(), build_ms: t.elapsed().as_millis(), points: pts.len() }
        })
        .await
        .unwrap();
        app.ix.write().await.quad = Some(Arc::new(snap));
    }
}

async fn health(State(app): State<Shared>) -> impl IntoResponse {
    if app.ready.load(std::sync::atomic::Ordering::Relaxed) {
        (StatusCode::OK, "ok")
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "loading")
    }
}

#[derive(Deserialize)]
struct NearbyQ {
    lat: f64,
    lng: f64,
    radius: Option<f64>,
    limit: Option<usize>,
    algo: Option<String>,
    category: Option<String>,
}

async fn nearby(State(app): State<Shared>, Query(q): Query<NearbyQ>) -> impl IntoResponse {
    if !(-90.0..=90.0).contains(&q.lat) || !(-180.0..=180.0).contains(&q.lng) {
        return (StatusCode::BAD_REQUEST, Json(json!({"error": "lat/lng ngoài phạm vi"})));
    }
    let radius = q.radius.unwrap_or(1000.0).clamp(10.0, 50_000.0);
    let limit = q.limit.unwrap_or(20).clamp(1, 200);
    let cat = q.category.as_deref().filter(|c| !c.is_empty());
    let ix = app.ix.read().await;
    let (hits, info) = match q.algo.as_deref() {
        Some("quadtree") => ix.by_quadtree(q.lat, q.lng, radius, limit, cat),
        _ => ix.by_geohash(q.lat, q.lng, radius, limit, cat),
    };
    (StatusCode::OK, Json(json!({"results": hits, "radius_m": radius, "info": info, "replica": app.replica})))
}

#[derive(Deserialize)]
struct AreaQ {
    lat_lo: f64,
    lat_hi: f64,
    lng_lo: f64,
    lng_hi: f64,
    precision: Option<usize>,
}

async fn density(State(app): State<Shared>, Query(q): Query<AreaQ>) -> impl IntoResponse {
    let area = BBox { lat_lo: q.lat_lo, lat_hi: q.lat_hi, lng_lo: q.lng_lo, lng_hi: q.lng_hi };
    let ix = app.ix.read().await;
    let cells: Vec<_> = ix
        .density(&area, q.precision.unwrap_or(5), 5000)
        .into_iter()
        .map(|(h, n, b)| json!({"hash": h, "count": n, "lat_lo": b.0, "lat_hi": b.1, "lng_lo": b.2, "lng_hi": b.3}))
        .collect();
    Json(json!({"cells": cells}))
}

async fn quad_leaves(State(app): State<Shared>, Query(q): Query<AreaQ>) -> impl IntoResponse {
    let area = BBox { lat_lo: q.lat_lo, lat_hi: q.lat_hi, lng_lo: q.lng_lo, lng_hi: q.lng_hi };
    let ix = app.ix.read().await;
    let mut out = Vec::new();
    if let Some(s) = &ix.quad {
        s.tree.leaves_in(&area, &mut out, 4000);
    }
    let leaves: Vec<_> = out.into_iter().map(|(b, n)| json!({"box": b, "count": n})).collect();
    Json(json!({"leaves": leaves}))
}

async fn stats(State(app): State<Shared>) -> impl IntoResponse {
    let ix = app.ix.read().await;
    let q = ix.quad.as_ref().map(|s| {
        let st = s.tree.stats();
        json!({"points": s.points, "build_ms": s.build_ms, "age_s": s.built_at.elapsed().as_secs_f64(), "leaves": st.leaves, "inner": st.inner, "max_depth": st.max_depth, "leaf_max": quadtree::LEAF_MAX})
    });
    let cells: serde_json::Map<String, serde_json::Value> = (index::COARSEST..=index::FINEST).map(|p| (p.to_string(), json!(ix.cell_count(p)))).collect();
    Json(json!({
        "replica": app.replica,
        "places": ix.places.len(),
        "load_ms": app.load_ms.load(std::sync::atomic::Ordering::Relaxed),
        "uptime_s": app.started.elapsed().as_secs(),
        "applied_events": ix.applied_events,
        "geohash_cells": cells,
        "quadtree": q,
    }))
}
