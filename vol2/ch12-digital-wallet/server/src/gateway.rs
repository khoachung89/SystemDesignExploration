//! Gateway: API cho giao diện, điều phối chuyển tiền (saga) và bộ chiếu ra bảng đọc.

use crate::db::{err, migrate};
use crate::model::shard_of;
use axum::{
    Json, Router,
    extract::{Path, Query, State as AxState},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
};
use deadpool_postgres::Pool;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

pub type Res<T> = Result<T, (StatusCode, String)>;

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
pub struct GwChaos {
    /// Tỷ lệ gateway "chết" ngay sau khi shard đã ghi xong một bước, trước khi kịp lưu
    /// trạng thái saga. Bước đó sẽ được làm lại, và shard phải nhận ra là trùng.
    #[serde(default)]
    pub crash_after_step: f64,
}

pub struct Gw {
    pub pool: Pool,
    pub shards: Vec<String>,
    pub http: reqwest::Client,
    pub chaos: std::sync::Mutex<GwChaos>,
}

impl Gw {
    pub fn shard_url(&self, account: &str) -> (usize, &str) {
        let i = shard_of(account, self.shards.len());
        (i, &self.shards[i])
    }

    /// Gửi lệnh tới shard. Ok(reply) khi shard trả lời; Err khi không tới được hoặc shard lỗi.
    pub async fn send(&self, account: &str, cmd: Value) -> Result<Value, String> {
        let (_, url) = self.shard_url(account);
        let r = self.http.post(format!("{url}/cmd")).json(&cmd).send().await.map_err(|e| format!("không gọi được shard: {e}"))?;
        let status = r.status();
        if !status.is_success() {
            return Err(format!("shard trả {}: {}", status.as_u16(), r.text().await.unwrap_or_default()));
        }
        r.json().await.map_err(|e| e.to_string())
    }

    pub async fn get_shard(&self, i: usize, path: &str) -> Result<Value, String> {
        let r = self.http.get(format!("{}{path}", self.shards[i])).send().await.map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err(format!("shard {i} trả {}: {}", r.status().as_u16(), r.text().await.unwrap_or_default()));
        }
        r.json().await.map_err(|e| e.to_string())
    }

    pub async fn post_shard(&self, i: usize, path: &str, body: Value) -> Result<Value, String> {
        let r = self.http.post(format!("{}{path}", self.shards[i])).json(&body).send().await.map_err(|e| e.to_string())?;
        if !r.status().is_success() {
            return Err(format!("shard {i} trả {}: {}", r.status().as_u16(), r.text().await.unwrap_or_default()));
        }
        r.json().await.map_err(|e| e.to_string())
    }
}

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY,
  idem_key TEXT NOT NULL UNIQUE,
  from_acct TEXT NOT NULL,
  to_acct TEXT NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  kind TEXT NOT NULL,              -- local: cùng shard, cross: khác shard
  state TEXT NOT NULL,             -- started, debited, refunding, done, refunded, failed
  reason TEXT,
  tries INT NOT NULL DEFAULT 0,
  steps JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS transfers_open ON transfers (updated_at) WHERE state IN ('started','debited','refunding');
CREATE INDEX IF NOT EXISTS transfers_recent ON transfers (created_at DESC);
CREATE TABLE IF NOT EXISTS opens (
  idem_key TEXT PRIMARY KEY, account TEXT NOT NULL UNIQUE, owner TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS view_accounts (
  account TEXT PRIMARY KEY, shard INT NOT NULL, owner TEXT NOT NULL,
  balance BIGINT NOT NULL DEFAULT 0, frozen BOOLEAN NOT NULL DEFAULT false,
  last_seq BIGINT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS view_history (
  shard INT NOT NULL, seq BIGINT NOT NULL, account TEXT NOT NULL, kind TEXT NOT NULL,
  delta BIGINT NOT NULL, balance_after BIGINT NOT NULL, transfer_id TEXT, at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (shard, seq, account));
CREATE INDEX IF NOT EXISTS view_history_account ON view_history (account, at DESC);
CREATE TABLE IF NOT EXISTS projection_cursors (shard INT PRIMARY KEY, seq BIGINT NOT NULL);
";

pub async fn start(pool: Pool, shards: Vec<String>) -> Result<Arc<Gw>, String> {
    migrate(&pool, SCHEMA).await?;
    let http = reqwest::Client::builder().timeout(Duration::from_secs(3)).pool_max_idle_per_host(64).build().map_err(|e| e.to_string())?;
    Ok(Arc::new(Gw { pool, shards, http, chaos: Default::default() }))
}

pub type G = AxState<Arc<Gw>>;

fn bad(msg: &str) -> (StatusCode, String) {
    (StatusCode::BAD_REQUEST, msg.to_string())
}

pub fn idem_key(h: &HeaderMap) -> String {
    h.get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.chars().take(80).collect())
        .filter(|s: &String| !s.is_empty())
        .unwrap_or_else(|| format!("auto-{:016x}", rand::random::<u64>()))
}

#[derive(Deserialize)]
struct OpenReq {
    owner: String,
}

async fn open(g: G, h: HeaderMap, Json(b): Json<OpenReq>) -> Res<impl IntoResponse> {
    let owner = b.owner.trim().to_string();
    if owner.is_empty() || owner.chars().count() > 60 {
        return Err(bad("tên chủ ví phải có 1–60 ký tự"));
    }
    let key = idem_key(&h);
    let acct = open_account(&g, &key, &owner).await?;
    Ok((StatusCode::CREATED, Json(acct)))
}

/// Mở ví. Cùng khóa thì ra cùng số ví, kể cả khi lần đầu đã chết giữa chừng.
pub async fn open_account(g: &Gw, key: &str, owner: &str) -> Res<Value> {
    let c = g.pool.get().await.map_err(err)?;
    let mut account = String::new();
    for _ in 0..5 {
        let candidate = format!("TG-{:06}", rand::random_range(0..1_000_000u32));
        let row = c
            .query_opt(
                "INSERT INTO opens (idem_key, account, owner) VALUES ($1, $2, $3)
                 ON CONFLICT DO NOTHING RETURNING account",
                &[&key, &candidate, &owner],
            )
            .await
            .map_err(err)?;
        if let Some(r) = row {
            account = r.get(0);
            break;
        }
        if let Some(r) = c.query_opt("SELECT account FROM opens WHERE idem_key = $1", &[&key]).await.map_err(err)? {
            account = r.get(0);
            break;
        }
        // Trùng số ví với người khác: bốc số khác.
    }
    if account.is_empty() {
        return Err(err("không cấp được số ví"));
    }
    let reply = g.send(&account, json!({"type": "open", "account": account, "owner": owner})).await.map_err(err)?;
    if reply["outcome"] == "rejected" {
        return Err(bad(reply["reason"].as_str().unwrap_or("bị từ chối")));
    }
    Ok(json!({"account": account, "owner": owner, "shard": g.shard_url(&account).0, "outcome": reply["outcome"]}))
}

#[derive(Deserialize)]
struct AmountReq {
    amount: i64,
}

async fn money(g: G, Path((id, op)): Path<(String, String)>, h: HeaderMap, Json(b): Json<AmountReq>) -> Res<Json<Value>> {
    if b.amount <= 0 || b.amount > 1_000_000_000 {
        return Err(bad("số tiền phải từ 1 đến 1 tỷ"));
    }
    let kind = match op.as_str() {
        "deposit" => "deposit",
        "withdraw" => "withdraw",
        _ => return Err((StatusCode::NOT_FOUND, "không có thao tác này".into())),
    };
    let key = idem_key(&h);
    let r = g.send(&id, json!({"type": kind, "account": id, "amount": b.amount, "req_id": key})).await.map_err(err)?;
    if r["outcome"] == "rejected" {
        return Err((StatusCode::UNPROCESSABLE_ENTITY, r["reason"].as_str().unwrap_or("bị từ chối").into()));
    }
    Ok(Json(r))
}

#[derive(Deserialize)]
struct FreezeReq {
    frozen: bool,
}

async fn freeze(g: G, Path(id): Path<String>, Json(b): Json<FreezeReq>) -> Res<Json<Value>> {
    let r = g.send(&id, json!({"type": "set_frozen", "account": id, "frozen": b.frozen})).await.map_err(err)?;
    if r["outcome"] == "rejected" {
        return Err((StatusCode::UNPROCESSABLE_ENTITY, r["reason"].as_str().unwrap_or("bị từ chối").into()));
    }
    Ok(Json(r))
}

/// Danh sách ví đọc từ bảng đọc (CQRS), kèm độ trễ của bảng đọc so với nhật ký.
async fn list_accounts(g: G) -> Res<Json<Value>> {
    let c = g.pool.get().await.map_err(err)?;
    let rows = c
        .query("SELECT account, shard, owner, balance, frozen, last_seq FROM view_accounts ORDER BY owner, account", &[])
        .await
        .map_err(err)?;
    let accounts: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({"account": r.get::<_, String>(0), "shard": r.get::<_, i32>(1), "owner": r.get::<_, String>(2),
                   "balance": r.get::<_, i64>(3), "frozen": r.get::<_, bool>(4), "last_seq": r.get::<_, i64>(5)})
        })
        .collect();
    Ok(Json(json!({"accounts": accounts, "lag": lag(&g).await})))
}

/// Bảng đọc chậm hơn nhật ký bao nhiêu sự kiện, theo từng shard.
pub async fn lag(g: &Gw) -> Value {
    let mut out = Vec::new();
    let cursors = match g.pool.get().await {
        Ok(c) => c.query("SELECT shard, seq FROM projection_cursors", &[]).await.unwrap_or_default(),
        Err(_) => vec![],
    };
    for i in 0..g.shards.len() {
        let projected = cursors.iter().find(|r| r.get::<_, i32>(0) == i as i32).map(|r| r.get::<_, i64>(1)).unwrap_or(0);
        let head = g.get_shard(i, "/stats").await.ok().and_then(|s| s["seq"].as_i64());
        out.push(json!({"shard": i, "projected": projected, "head": head, "behind": head.map(|h| h - projected)}));
    }
    json!(out)
}

#[derive(Deserialize)]
struct AtQ {
    at: Option<i64>,
}

async fn account_detail(g: G, Path(id): Path<String>, Query(q): Query<AtQ>) -> Res<Json<Value>> {
    let (i, _) = g.shard_url(&id);
    let path = match q.at {
        Some(n) => format!("/accounts/{id}?at={n}"),
        None => format!("/accounts/{id}"),
    };
    let live = g.get_shard(i, &path).await.map_err(|e| (StatusCode::NOT_FOUND, e))?;
    let c = g.pool.get().await.map_err(err)?;
    let hist = c
        .query(
            "SELECT shard, seq, kind, delta, balance_after, transfer_id, at::text FROM view_history
             WHERE account = $1 ORDER BY at DESC, seq DESC LIMIT 50",
            &[&id],
        )
        .await
        .map_err(err)?;
    let history: Vec<Value> = hist
        .iter()
        .map(|r| {
            json!({"shard": r.get::<_, i32>(0), "seq": r.get::<_, i64>(1), "kind": r.get::<_, String>(2),
                   "delta": r.get::<_, i64>(3), "balance_after": r.get::<_, i64>(4),
                   "transfer_id": r.get::<_, Option<String>>(5), "at": r.get::<_, String>(6)})
        })
        .collect();
    Ok(Json(json!({"live": live, "history": history})))
}

#[derive(Deserialize)]
struct EvQ {
    shard: Option<usize>,
    before: Option<i64>,
    account: Option<String>,
}

async fn events(g: G, Query(q): Query<EvQ>) -> Res<Json<Value>> {
    let i = q.shard.unwrap_or(0);
    if i >= g.shards.len() {
        return Err(bad("không có shard này"));
    }
    let mut path = String::from("/events?limit=60");
    if let Some(b) = q.before {
        path += &format!("&before={b}");
    }
    if let Some(a) = q.account.filter(|a| !a.is_empty()) {
        path += &format!("&account={a}");
    }
    g.get_shard(i, &path).await.map(Json).map_err(err)
}

async fn shards(g: G) -> Json<Value> {
    let mut out = Vec::new();
    for i in 0..g.shards.len() {
        out.push(g.get_shard(i, "/stats").await.unwrap_or_else(|e| json!({"shard": i, "error": e})));
    }
    Json(json!({"shards": out, "lag": lag(&g).await}))
}

pub fn router(g: Arc<Gw>) -> Router {
    Router::new()
        .route("/api/healthz", get(|| async { "ok" }))
        .route("/api/accounts", get(list_accounts).post(open))
        .route("/api/accounts/{id}", get(account_detail))
        .route("/api/accounts/{id}/freeze", post(freeze))
        .route("/api/accounts/{id}/{op}", post(money))
        .route("/api/events", get(events))
        .route("/api/shards", get(shards))
        .merge(crate::saga::routes())
        .merge(crate::lab::routes())
        .with_state(g)
}
