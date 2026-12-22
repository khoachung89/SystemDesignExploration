//! Một shard: người ghi duy nhất cho nhóm ví của nó.
//!
//! Mọi lệnh đi qua một khóa: kiểm tra trên trạng thái trong RAM, ghi sự kiện xuống
//! PostgreSQL, rồi mới áp vào RAM. Ghi lỗi thì RAM không đổi. Khởi động lại thì nạp
//! bản chụp mới nhất và phát lại phần sự kiện sau nó.

use crate::db::{err, migrate};
use crate::model::{Command, Event, Outcome, State, shard_of};
use axum::{
    Json, Router,
    extract::{Path, Query, State as AxState},
    http::StatusCode,
    routing::{get, post},
};
use deadpool_postgres::Pool;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::Instant;
use tokio::sync::Mutex;

type Res<T> = Result<Json<T>, (StatusCode, String)>;

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
pub struct Chaos {
    /// Tỷ lệ lệnh bị trả 503 trước khi làm gì cả (shard quá tải, mạng chập chờn).
    #[serde(default)]
    pub fail_rate: f64,
    /// Thêm độ trễ cho mỗi lệnh, mili giây.
    #[serde(default)]
    pub delay_ms: u64,
}

pub struct Shard {
    pub id: usize,
    pub count: usize,
    pool: Pool,
    state: Mutex<State>,
    chaos: std::sync::Mutex<Chaos>,
    applied: AtomicU64,
    duplicate: AtomicU64,
    rejected: AtomicU64,
    loaded: std::sync::Mutex<Value>,
}

pub fn events_table(id: usize) -> String {
    format!("shard{id}_events")
}

fn snaps_table(id: usize) -> String {
    format!("shard{id}_snapshots")
}

#[derive(Serialize)]
pub struct Reply {
    pub outcome: &'static str,
    pub seq: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event: Option<Event>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

fn cmd_accounts(c: &Command) -> Vec<&str> {
    match c {
        Command::Open { account, .. }
        | Command::Deposit { account, .. }
        | Command::Withdraw { account, .. }
        | Command::Debit { account, .. }
        | Command::Credit { account, .. }
        | Command::Refund { account, .. }
        | Command::SetFrozen { account, .. } => vec![account],
        Command::Move { from, to, .. } => vec![from, to],
    }
}

async fn read_events(pool: &Pool, id: usize, after: i64, upto: Option<i64>) -> Result<Vec<(i64, Event)>, String> {
    let c = pool.get().await.map_err(|e| e.to_string())?;
    let rows = c
        .query(
            &format!("SELECT seq, body FROM {} WHERE seq > $1 AND seq <= $2 ORDER BY seq", events_table(id)),
            &[&after, &upto.unwrap_or(i64::MAX)],
        )
        .await
        .map_err(|e| e.to_string())?;
    rows.iter()
        .map(|r| {
            let body: Value = r.get(1);
            serde_json::from_value(body).map(|e| (r.get::<_, i64>(0), e)).map_err(|e| e.to_string())
        })
        .collect()
}

/// Nạp trạng thái: bản chụp mới nhất (nếu dùng) rồi phát lại phần còn lại.
async fn rebuild(pool: &Pool, id: usize, use_snapshot: bool, upto: Option<i64>) -> Result<(State, i64, usize), String> {
    let mut st = State::default();
    let mut snap_seq = 0;
    if use_snapshot {
        let c = pool.get().await.map_err(|e| e.to_string())?;
        if let Some(r) = c
            .query_opt(&format!("SELECT seq, state FROM {} ORDER BY seq DESC LIMIT 1", snaps_table(id)), &[])
            .await
            .map_err(|e| e.to_string())?
        {
            snap_seq = r.get(0);
            st = serde_json::from_value(r.get(1)).map_err(|e| e.to_string())?;
        }
    }
    let evs = read_events(pool, id, st.seq, upto).await?;
    let n = evs.len();
    for (seq, e) in &evs {
        if *seq != st.seq + 1 {
            return Err(format!("nhật ký bị hở: chờ {} mà gặp {}", st.seq + 1, seq));
        }
        st.apply(e);
    }
    Ok((st, snap_seq, n))
}

impl Shard {
    pub async fn start(id: usize, count: usize, pool: Pool) -> Result<Arc<Shard>, String> {
        let ev = events_table(id);
        let sn = snaps_table(id);
        migrate(
            &pool,
            &format!(
                "CREATE OR REPLACE FUNCTION tuigon_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
                 BEGIN RAISE EXCEPTION 'nhật ký sự kiện chỉ được ghi thêm, không sửa hay xóa'; END $$;
                 CREATE TABLE IF NOT EXISTS {ev} (
                   seq BIGINT PRIMARY KEY, kind TEXT NOT NULL, body JSONB NOT NULL,
                   transfer_id TEXT, at TIMESTAMPTZ NOT NULL DEFAULT now());
                 CREATE INDEX IF NOT EXISTS {ev}_transfer ON {ev} (transfer_id) WHERE transfer_id IS NOT NULL;
                 CREATE OR REPLACE TRIGGER {ev}_append_only BEFORE UPDATE OR DELETE ON {ev}
                   FOR EACH ROW EXECUTE FUNCTION tuigon_append_only();
                 CREATE TABLE IF NOT EXISTS {sn} (
                   seq BIGINT PRIMARY KEY, state JSONB NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now());"
            ),
        )
        .await?;
        let t = Instant::now();
        let (st, snap, n) = rebuild(&pool, id, true, None).await?;
        let loaded = json!({ "snapshot_seq": snap, "replayed": n, "ms": t.elapsed().as_millis() as u64 });
        eprintln!("shard {id}: nạp xong seq={} (bản chụp {snap}, phát lại {n} sự kiện)", st.seq);
        Ok(Arc::new(Shard {
            id,
            count,
            pool,
            state: Mutex::new(st),
            chaos: Default::default(),
            applied: AtomicU64::new(0),
            duplicate: AtomicU64::new(0),
            rejected: AtomicU64::new(0),
            loaded: std::sync::Mutex::new(loaded),
        }))
    }

    pub async fn handle(&self, cmd: Command) -> Result<Reply, (StatusCode, String)> {
        let chaos = *self.chaos.lock().unwrap();
        if chaos.delay_ms > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(chaos.delay_ms)).await;
        }
        if chaos.fail_rate > 0.0 && rand::random::<f64>() < chaos.fail_rate {
            return Err((StatusCode::SERVICE_UNAVAILABLE, "shard đang quá tải (giả lập)".into()));
        }
        for a in cmd_accounts(&cmd) {
            if shard_of(a, self.count) != self.id {
                return Err((StatusCode::MISDIRECTED_REQUEST, format!("ví {a} không thuộc shard {}", self.id)));
            }
        }
        let mut st = self.state.lock().await;
        match st.decide(&cmd) {
            Outcome::Applied(ev) => {
                let seq = st.seq + 1;
                let c = self.pool.get().await.map_err(err)?;
                c.execute(
                    &format!("INSERT INTO {} (seq, kind, body, transfer_id) VALUES ($1, $2, $3, $4)", events_table(self.id)),
                    &[&seq, &ev.kind(), &serde_json::to_value(&ev).unwrap(), &ev.transfer_id()],
                )
                .await
                .map_err(err)?;
                st.apply(&ev);
                self.applied.fetch_add(1, Relaxed);
                Ok(Reply { outcome: "applied", seq, event: Some(ev), reason: None })
            }
            Outcome::Duplicate => {
                self.duplicate.fetch_add(1, Relaxed);
                Ok(Reply { outcome: "duplicate", seq: st.seq, event: None, reason: None })
            }
            Outcome::Rejected(r) => {
                self.rejected.fetch_add(1, Relaxed);
                Ok(Reply { outcome: "rejected", seq: st.seq, event: None, reason: Some(r) })
            }
        }
    }
}

type S = AxState<Arc<Shard>>;

async fn cmd(s: S, Json(c): Json<Command>) -> Res<Reply> {
    s.handle(c).await.map(Json)
}

async fn accounts(s: S) -> Json<Value> {
    let st = s.state.lock().await;
    Json(json!(
        st.accounts
            .iter()
            .map(|(id, a)| json!({"account": id, "owner": a.owner, "balance": a.balance, "frozen": a.frozen, "shard": s.id}))
            .collect::<Vec<_>>()
    ))
}

#[derive(Deserialize)]
struct At {
    at: Option<i64>,
}

/// Số dư một ví. Có `?at=N` thì dựng lại từ đầu tới sự kiện N: "du hành thời gian".
async fn account(s: S, Path(id): Path<String>, Query(q): Query<At>) -> Res<Value> {
    let (st, upto) = match q.at {
        None => (s.state.lock().await.clone(), None),
        Some(n) => (rebuild(&s.pool, s.id, false, Some(n)).await.map_err(err)?.0, Some(n)),
    };
    let a = st.accounts.get(&id).ok_or((StatusCode::NOT_FOUND, "không có ví này ở thời điểm đó".to_string()))?;
    Ok(Json(json!({"account": id, "owner": a.owner, "balance": a.balance, "frozen": a.frozen,
                   "shard": s.id, "seq": st.seq, "at": upto})))
}

#[derive(Deserialize)]
struct Page {
    after: Option<i64>,
    before: Option<i64>,
    limit: Option<i64>,
    account: Option<String>,
}

async fn events(s: S, Query(q): Query<Page>) -> Res<Value> {
    let c = s.pool.get().await.map_err(err)?;
    let limit = q.limit.unwrap_or(50).clamp(1, 1000);
    let acct = q.account.unwrap_or_default();
    let filter = "($3 = '' OR body->>'account' = $3 OR body->>'from' = $3 OR body->>'to' = $3)";
    // after=N: đọc xuôi từ sau N (cho bộ chiếu). Không có after: đọc ngược từ mới nhất (cho giao diện).
    let (cond, order, bound) = match q.after {
        Some(a) => ("seq > $1", "ASC", a),
        None => ("seq < $1", "DESC", q.before.unwrap_or(i64::MAX)),
    };
    let sql = format!(
        "SELECT seq, kind, body, at::text FROM {} WHERE {cond} AND {filter} ORDER BY seq {order} LIMIT $2",
        events_table(s.id)
    );
    let rows = c.query(&sql, &[&bound, &limit, &acct]).await.map_err(err)?;
    Ok(Json(json!(
        rows.iter()
            .map(|r| json!({"shard": s.id, "seq": r.get::<_, i64>(0), "kind": r.get::<_, String>(1),
                            "body": r.get::<_, Value>(2), "at": r.get::<_, String>(3)}))
            .collect::<Vec<_>>()
    )))
}

async fn stats(s: S) -> Json<Value> {
    let st = s.state.lock().await;
    Json(json!({
        "shard": s.id, "seq": st.seq, "accounts": st.accounts.len(), "total": st.total(),
        "negative": st.accounts.values().filter(|a| a.balance < 0).count(),
        "digest": st.digest(), "applied": s.applied.load(Relaxed), "duplicate": s.duplicate.load(Relaxed),
        "rejected": s.rejected.load(Relaxed), "loaded": *s.loaded.lock().unwrap(), "chaos": *s.chaos.lock().unwrap(),
    }))
}

async fn snapshot(s: S) -> Res<Value> {
    // Chụp dưới khóa người ghi để bản chụp khớp đúng một seq.
    let st = s.state.lock().await;
    let body = serde_json::to_value(&*st).unwrap();
    let bytes = body.to_string().len();
    let c = s.pool.get().await.map_err(err)?;
    c.execute(
        &format!("INSERT INTO {} (seq, state) VALUES ($1, $2) ON CONFLICT (seq) DO NOTHING", snaps_table(s.id)),
        &[&st.seq, &body],
    )
    .await
    .map_err(err)?;
    Ok(Json(json!({"shard": s.id, "seq": st.seq, "bytes": bytes})))
}

/// Dựng lại trạng thái hai cách (từ đầu và từ bản chụp) rồi so với trạng thái đang chạy.
async fn verify(s: S) -> Res<Value> {
    let live = s.state.lock().await.clone();
    let t = Instant::now();
    let (full, _, n_full) = rebuild(&s.pool, s.id, false, Some(live.seq)).await.map_err(err)?;
    let ms_full = t.elapsed().as_millis() as u64;
    let t = Instant::now();
    let (snap, snap_seq, n_snap) = rebuild(&s.pool, s.id, true, Some(live.seq)).await.map_err(err)?;
    let ms_snap = t.elapsed().as_millis() as u64;
    // Bản chụp mới hơn seq đang so thì không dùng được cho phép so này.
    let snap_ok = snap_seq > live.seq || snap == live;
    Ok(Json(json!({
        "shard": s.id, "seq": live.seq, "live": live.digest(),
        "from_scratch": {"digest": full.digest(), "events": n_full, "ms": ms_full},
        "from_snapshot": {"digest": snap.digest(), "snapshot_seq": snap_seq, "events": n_snap, "ms": ms_snap},
        "ok": full == live && snap_ok,
    })))
}

async fn get_chaos(s: S) -> Json<Chaos> {
    Json(*s.chaos.lock().unwrap())
}

async fn set_chaos(s: S, Json(c): Json<Chaos>) -> Json<Chaos> {
    let c = Chaos { fail_rate: c.fail_rate.clamp(0.0, 1.0), delay_ms: c.delay_ms.min(5000) };
    *s.chaos.lock().unwrap() = c;
    Json(c)
}

async fn reset(s: S) -> Res<Value> {
    let mut st = s.state.lock().await;
    let c = s.pool.get().await.map_err(err)?;
    c.batch_execute(&format!("TRUNCATE {}, {}", events_table(s.id), snaps_table(s.id))).await.map_err(err)?;
    *st = State::default();
    *s.chaos.lock().unwrap() = Chaos::default();
    Ok(Json(json!({"shard": s.id, "reset": true})))
}

pub fn router(s: Arc<Shard>) -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/cmd", post(cmd))
        .route("/accounts", get(accounts))
        .route("/accounts/{id}", get(account))
        .route("/events", get(events))
        .route("/stats", get(stats))
        .route("/snapshot", post(snapshot))
        .route("/verify", post(verify))
        .route("/admin/chaos", get(get_chaos).post(set_chaos))
        .route("/admin/reset", post(reset))
        .with_state(s)
}
