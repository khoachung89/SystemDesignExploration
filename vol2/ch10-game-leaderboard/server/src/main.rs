//! Đỉnh Bảng: a monthly game leaderboard.
//! PostgreSQL keeps every match (the record that can't be lost); Redis keeps
//! the ranking (fast, rebuilt from PostgreSQL if it is ever lost).

mod board;
mod lab;
mod score;

use std::{convert::Infallible, sync::Arc, time::Duration};

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    response::{sse::{Event, KeepAlive, Sse}, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use deadpool_postgres::{Pool, Runtime};
use futures_util::StreamExt;
use redis::aio::ConnectionManager;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::sync::broadcast;
use tokio_postgres::NoTls;
use tokio_stream::wrappers::BroadcastStream;

#[derive(Clone)]
pub struct App {
    pub redis: ConnectionManager,
    pub pg: Pool,
    pub live: broadcast::Sender<String>,
}

pub struct ApiError(StatusCode, String);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response { (self.0, Json(json!({ "error": self.1 }))).into_response() }
}
impl<E: std::fmt::Display> From<E> for ApiError {
    fn from(e: E) -> Self { ApiError(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()) }
}
pub fn bad(msg: &str) -> ApiError { ApiError(StatusCode::BAD_REQUEST, msg.to_string()) }
pub type Res = Result<Json<Value>, ApiError>;

#[derive(Deserialize)]
pub struct MonthQ { month: Option<String>, n: Option<i64>, mode: Option<String>, around: Option<i64>, q: Option<String> }

pub fn month_of(q: &Option<String>) -> Result<String, ApiError> {
    match q {
        None => Ok(score::month_now()),
        Some(m) if score::valid_month(m) => Ok(m.clone()),
        Some(_) => Err(bad("tháng phải có dạng YYYY-MM")),
    }
}

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS players (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Every match won, once. match_id comes from the game server, so a retried
-- request after a timeout can't count the same win twice.
CREATE TABLE IF NOT EXISTS matches (
  match_id text PRIMARY KEY,
  player_id bigint NOT NULL REFERENCES players(id),
  points int NOT NULL CHECK (points > 0 AND points <= 1000),
  month text NOT NULL,
  played_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS matches_month_player ON matches (month, player_id);
"#;

async fn healthz(State(a): State<Arc<App>>) -> Res {
    let mut r = a.redis.clone();
    let pong: String = redis::cmd("PING").query_async(&mut r).await?;
    a.pg.get().await?.query_one("SELECT 1", &[]).await?;
    Ok(Json(json!({ "ok": true, "redis": pong, "month": score::month_now() })))
}

#[derive(Deserialize)]
struct NewPlayer { name: String }

async fn create_player(State(a): State<Arc<App>>, Json(b): Json<NewPlayer>) -> Res {
    let name = b.name.trim();
    if name.is_empty() || name.chars().count() > 30 { return Err(bad("tên 1–30 ký tự")); }
    let c = a.pg.get().await?;
    let row = c.query_one(
        "INSERT INTO players (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id",
        &[&name]).await?;
    let id: i64 = row.get(0);
    let mut r = a.redis.clone();
    let _: () = redis::cmd("HSET").arg(board::NAMES).arg(id).arg(name).query_async(&mut r).await?;
    Ok(Json(json!({ "id": id, "name": name })))
}

async fn search_players(State(a): State<Arc<App>>, Query(q): Query<MonthQ>) -> Res {
    let term = format!("%{}%", q.q.unwrap_or_default().replace('%', ""));
    let rows = a.pg.get().await?
        .query("SELECT id, name FROM players WHERE name ILIKE $1 ORDER BY length(name), name LIMIT 10", &[&term]).await?;
    Ok(Json(json!(rows.iter().map(|r| json!({ "id": r.get::<_, i64>(0), "name": r.get::<_, String>(1) })).collect::<Vec<_>>())))
}

#[derive(Deserialize)]
struct Win { match_id: Option<String>, player_id: i64, points: i32 }

/// A game server reports a win. The match is written to PostgreSQL first;
/// only a new match (not a retry) touches the leaderboard.
async fn report_win(State(a): State<Arc<App>>, Json(w): Json<Win>) -> Res {
    if !(1..=1000).contains(&w.points) { return Err(bad("điểm 1–1000 mỗi trận")); }
    let month = score::month_now();
    let id = w.match_id.unwrap_or_else(|| format!("m-{}-{}", w.player_id, rand::random::<u64>()));
    let c = a.pg.get().await?;
    let inserted = c.query_opt(
        "INSERT INTO matches (match_id, player_id, points, month) VALUES ($1, $2, $3, $4)
         ON CONFLICT (match_id) DO NOTHING RETURNING (extract(epoch FROM played_at) * 1000)::bigint",
        &[&id, &w.player_id, &w.points, &month]).await
        .map_err(|e| match e.code() {
            Some(c) if *c == tokio_postgres::error::SqlState::FOREIGN_KEY_VIOLATION => bad("không có người chơi này"),
            _ => e.into(),
        })?;
    let mut r = a.redis.clone();
    let Some(row) = inserted else {
        let rank = board::rank_single(&mut r, &month, w.player_id).await?;
        return Ok(Json(json!({ "match_id": id, "duplicate": true, "rank": rank })));
    };
    let at: i64 = row.get(0);
    let (points, rank) = board::win(&mut r, &month, w.player_id, w.points as i64, at).await?;
    let _: () = redis::cmd("PUBLISH").arg(board::CHANGED).arg(&month).query_async(&mut r).await?;
    Ok(Json(json!({ "match_id": id, "duplicate": false, "month": month, "points": points, "rank": rank })))
}

async fn top(State(a): State<Arc<App>>, Query(q): Query<MonthQ>) -> Res {
    let m = month_of(&q.month)?;
    let n = q.n.unwrap_or(10).clamp(1, 100);
    let mut r = a.redis.clone();
    let t = std::time::Instant::now();
    let rows = if q.mode.as_deref() == Some("sharded") {
        board::top_sharded(&mut r, &m, n).await?
    } else {
        board::range_single(&mut r, &m, 0, n - 1).await?
    };
    Ok(Json(json!({ "month": m, "players": board::size(&mut r, &m).await?, "rows": rows,
        "micros": t.elapsed().as_micros() as u64 })))
}

/// A player's rank, points, and the players just above and below.
async fn player_rank(State(a): State<Arc<App>>, Path(id): Path<i64>, Query(q): Query<MonthQ>) -> Res {
    let m = month_of(&q.month)?;
    let around = q.around.unwrap_or(4).clamp(0, 20);
    let mut r = a.redis.clone();
    let Some(rank) = board::rank_single(&mut r, &m, id).await? else {
        return Ok(Json(json!({ "month": m, "rank": null, "neighbors": [] })));
    };
    let s = board::score_of(&mut r, &m, id).await?.unwrap_or(0.0);
    let start = (rank - 1 - around).max(0);
    let neighbors = board::range_single(&mut r, &m, start, rank - 1 + around).await?;
    Ok(Json(json!({ "month": m, "rank": rank, "points": score::points_of(s),
        "players": board::size(&mut r, &m).await?, "neighbors": neighbors })))
}

async fn months(State(a): State<Arc<App>>) -> Res {
    let rows = a.pg.get().await?
        .query("SELECT month, count(*)::bigint, count(DISTINCT player_id)::bigint FROM matches GROUP BY month ORDER BY month DESC", &[]).await?;
    Ok(Json(json!(rows.iter().map(|r| json!({
        "month": r.get::<_, String>(0), "matches": r.get::<_, i64>(1), "players": r.get::<_, i64>(2) })).collect::<Vec<_>>())))
}

/// Live top 10. Each API replica listens on one Redis channel and, at most
/// four times a second, sends its own clients a fresh top 10.
async fn events(State(a): State<Arc<App>>) -> Sse<impl futures_util::Stream<Item = Result<Event, Infallible>>> {
    let first = {
        let mut r = a.redis.clone();
        let m = score::month_now();
        board::range_single(&mut r, &m, 0, 9).await.ok()
            .map(|rows| json!({ "month": m, "rows": rows }).to_string())
    };
    let initial = futures_util::stream::iter(first.into_iter().map(|d| Ok(Event::default().event("top").data(d))));
    let rest = BroadcastStream::new(a.live.subscribe())
        .filter_map(|m| async move { m.ok().map(|d| Ok(Event::default().event("top").data(d))) });
    Sse::new(initial.chain(rest)).keep_alive(KeepAlive::default())
}

async fn fan_out(app: Arc<App>, client: redis::Client) {
    loop {
        let Ok(mut ps) = client.get_async_pubsub().await else {
            tokio::time::sleep(Duration::from_secs(1)).await;
            continue;
        };
        if ps.subscribe(board::CHANGED).await.is_err() { continue; }
        let mut msgs = ps.on_message();
        let mut last = std::time::Instant::now() - Duration::from_secs(1);
        let mut pending = false;
        loop {
            let wait = Duration::from_millis(250).saturating_sub(last.elapsed());
            tokio::select! {
                m = msgs.next() => { if m.is_none() { break; } pending = true; }
                _ = tokio::time::sleep(wait), if pending => {}
            }
            if pending && last.elapsed() >= Duration::from_millis(250) {
                pending = false;
                last = std::time::Instant::now();
                let mut r = app.redis.clone();
                let m = score::month_now();
                if let Ok(rows) = board::range_single(&mut r, &m, 0, 9).await {
                    let _ = app.live.send(json!({ "month": m, "rows": rows }).to_string());
                }
            }
        }
    }
}

#[tokio::main]
async fn main() {
    let redis_url = std::env::var("REDIS_URL").unwrap_or("redis://127.0.0.1:6379/0".into());
    let db_url = std::env::var("DATABASE_URL").unwrap_or("postgresql://postgres@127.0.0.1:5432/dinhbang".into());
    let port = std::env::var("PORT").unwrap_or("8080".into());

    let client = redis::Client::open(redis_url).expect("REDIS_URL");
    let redis = loop {
        match ConnectionManager::new(client.clone()).await {
            Ok(c) => break c,
            Err(e) => { eprintln!("chờ Redis: {e}"); tokio::time::sleep(Duration::from_secs(1)).await; }
        }
    };
    let mut cfg = deadpool_postgres::Config::new();
    cfg.url = Some(db_url);
    cfg.pool = Some(deadpool_postgres::PoolConfig::new(16));
    let pg = cfg.create_pool(Some(Runtime::Tokio1), NoTls).expect("DATABASE_URL");
    loop {
        match pg.get().await {
            Ok(c) => {
                // Two replicas starting together must not both create the tables.
                // The lock is held until this transaction commits, not just until
                // the last statement, or the second replica could still collide.
                c.batch_execute(&format!("BEGIN; SELECT pg_advisory_xact_lock(1010); {SCHEMA} COMMIT;"))
                    .await.expect("schema");
                break;
            }
            Err(e) => { eprintln!("chờ PostgreSQL: {e}"); tokio::time::sleep(Duration::from_secs(1)).await; }
        }
    }

    let (live, _) = broadcast::channel(64);
    let app = Arc::new(App { redis, pg, live });
    tokio::spawn(fan_out(app.clone(), client));

    let api = Router::new()
        .route("/api/healthz", get(healthz))
        .route("/api/players", post(create_player).get(search_players))
        .route("/api/players/{id}/rank", get(player_rank))
        .route("/api/matches", post(report_win))
        .route("/api/top", get(top))
        .route("/api/months", get(months))
        .route("/api/events", get(events))
        .merge(lab::routes())
        .with_state(app);

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await.unwrap();
    println!("đỉnh bảng :{port}");
    axum::serve(listener, api).await.unwrap();
}
