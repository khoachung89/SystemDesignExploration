//! Chuyển tiền giữa hai ví. Cùng shard: một sự kiện `moved`. Khác shard: saga ba bước
//! (trừ nguồn, cộng đích, nếu đích từ chối thì hoàn nguồn). Trạng thái saga nằm trong
//! PostgreSQL nên gateway nào cũng tiếp tục được; mỗi bước có mã lần chuyển nên shard
//! nhận ra bước gửi lại.

use crate::db::err;
use crate::gateway::{G, Gw, Res, idem_key};
use axum::{
    Json, Router,
    extract::{Path, Query},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::get,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

pub const OPEN_STATES: [&str; 3] = ["started", "debited", "refunding"];

fn row_json(r: &tokio_postgres::Row) -> Value {
    json!({
        "id": r.get::<_, String>("id"), "from": r.get::<_, String>("from_acct"), "to": r.get::<_, String>("to_acct"),
        "amount": r.get::<_, i64>("amount"), "kind": r.get::<_, String>("kind"), "state": r.get::<_, String>("state"),
        "reason": r.get::<_, Option<String>>("reason"), "tries": r.get::<_, i32>("tries"),
        "steps": r.get::<_, Value>("steps"), "created_at": r.get::<_, String>("created"),
        "ms": r.get::<_, Option<f64>>("ms"),
    })
}

const SELECT: &str = "SELECT id, from_acct, to_acct, amount, kind, state, reason, tries, steps, created_at::text AS created,
  (EXTRACT(EPOCH FROM (finished_at - created_at)) * 1000)::float8 AS ms FROM transfers";

pub async fn get_transfer(g: &Gw, id: &str) -> Res<Option<Value>> {
    let c = g.pool.get().await.map_err(err)?;
    Ok(c.query_opt(&format!("{SELECT} WHERE id = $1"), &[&id]).await.map_err(err)?.map(|r| row_json(&r)))
}

/// Tạo lần chuyển (hoặc trả lại lần đã có cùng khóa), rồi đẩy nó đi hết mức có thể ngay.
/// Trả về (mới tạo?, lần chuyển).
pub async fn create(g: &Gw, key: &str, from: &str, to: &str, amount: i64) -> Res<(bool, Value)> {
    if amount <= 0 || amount > 1_000_000_000 {
        return Err((StatusCode::BAD_REQUEST, "số tiền phải từ 1 đến 1 tỷ".into()));
    }
    if from == to {
        return Err((StatusCode::BAD_REQUEST, "ví nguồn và ví đích trùng nhau".into()));
    }
    let kind = if g.shard_url(from).0 == g.shard_url(to).0 { "local" } else { "cross" };
    let id = format!("tr_{:012x}", rand::random::<u64>() >> 16);
    let c = g.pool.get().await.map_err(err)?;
    let inserted = c
        .query_opt(
            "INSERT INTO transfers (id, idem_key, from_acct, to_acct, amount, kind, state)
             VALUES ($1, $2, $3, $4, $5, $6, 'started') ON CONFLICT (idem_key) DO NOTHING RETURNING id",
            &[&id, &key, &from, &to, &amount, &kind],
        )
        .await
        .map_err(err)?;
    let (fresh, id) = match inserted {
        Some(r) => (true, r.get::<_, String>(0)),
        None => {
            let r = c
                .query_one("SELECT id, from_acct, to_acct, amount FROM transfers WHERE idem_key = $1", &[&key])
                .await
                .map_err(err)?;
            let same = r.get::<_, String>(1) == from && r.get::<_, String>(2) == to && r.get::<_, i64>(3) == amount;
            if !same {
                return Err((StatusCode::CONFLICT, "khóa chống trùng này đã dùng cho một lần chuyển khác".into()));
            }
            (false, r.get::<_, String>(0))
        }
    };
    drop(c);
    let _ = advance(g, &id).await;
    let t = get_transfer(g, &id).await?.ok_or(err("mất lần chuyển"))?;
    Ok((fresh, t))
}

enum Step {
    Next(&'static str, Option<String>),
    Retry(String),
}

/// Đẩy saga đi từng bước cho tới trạng thái cuối, hoặc tới khi một bước lỗi tạm thời.
pub async fn advance(g: &Gw, id: &str) -> Result<String, String> {
    for _ in 0..6 {
        let mut c = g.pool.get().await.map_err(|e| e.to_string())?;
        let tx = c.transaction().await.map_err(|e| e.to_string())?;
        // SKIP LOCKED: gateway khác đang giữ thì thôi, không chờ, không làm trùng.
        let Some(r) = tx
            .query_opt(
                "SELECT from_acct, to_acct, amount, kind, state FROM transfers WHERE id = $1 FOR UPDATE SKIP LOCKED",
                &[&id],
            )
            .await
            .map_err(|e| e.to_string())?
        else {
            return Ok("busy".into());
        };
        let (from, to, amount, kind, state): (String, String, i64, String, String) =
            (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
        let (step, account, cmd) = match (state.as_str(), kind.as_str()) {
            ("started", "local") => (
                "move",
                from.clone(),
                json!({"type": "move", "from": from, "to": to, "amount": amount, "transfer_id": id}),
            ),
            ("started", _) => ("debit", from.clone(), json!({"type": "debit", "account": from, "amount": amount, "transfer_id": id})),
            ("debited", _) => ("credit", to.clone(), json!({"type": "credit", "account": to, "amount": amount, "transfer_id": id})),
            ("refunding", _) => ("refund", from.clone(), json!({"type": "refund", "account": from, "amount": amount, "transfer_id": id})),
            _ => return Ok(state),
        };
        let result = match g.send(&account, cmd).await {
            Err(e) => Step::Retry(e),
            Ok(rep) => {
                let outcome = rep["outcome"].as_str().unwrap_or("").to_string();
                let reason = rep["reason"].as_str().map(str::to_string);
                let ok = outcome == "applied" || outcome == "duplicate";
                // Giả lập gateway chết ngay sau khi shard đã ghi: bỏ giao dịch, saga giữ trạng thái cũ.
                if ok && rand::random::<f64>() < g.chaos.lock().unwrap().crash_after_step {
                    drop(tx);
                    return Err(format!("giả lập gateway chết sau bước {step}"));
                }
                let next = match (step, ok) {
                    ("move", true) | ("credit", true) => "done",
                    ("debit", true) => "debited",
                    ("refund", true) => "refunded",
                    ("move", false) | ("debit", false) => "failed",
                    ("credit", false) => "refunding",
                    _ => "stuck", // hoàn tiền bị từ chối: không được xảy ra, cần người xem
                };
                tx.execute(
                    "UPDATE transfers SET steps = steps || jsonb_build_array(jsonb_build_object(
                       'step', $2::text, 'outcome', $3::text, 'reason', $4::text, 'at', now()::text))
                     WHERE id = $1",
                    &[&id, &step, &outcome, &reason],
                )
                .await
                .map_err(|e| e.to_string())?;
                Step::Next(next, if ok { None } else { reason })
            }
        };
        match result {
            Step::Retry(e) => {
                tx.execute(
                    "UPDATE transfers SET tries = tries + 1, updated_at = now(),
                       steps = steps || jsonb_build_array(jsonb_build_object('step', $2::text, 'outcome', 'error', 'reason', $3::text, 'at', now()::text))
                     WHERE id = $1",
                    &[&id, &step, &e],
                )
                .await
                .map_err(|e| e.to_string())?;
                tx.commit().await.map_err(|e| e.to_string())?;
                return Err(e);
            }
            Step::Next(next, reason) => {
                let terminal = !OPEN_STATES.contains(&next);
                tx.execute(
                    "UPDATE transfers SET state = $2, reason = COALESCE($3, reason), updated_at = now(),
                       finished_at = CASE WHEN $4 THEN now() ELSE finished_at END WHERE id = $1",
                    &[&id, &next, &reason, &terminal],
                )
                .await
                .map_err(|e| e.to_string())?;
                tx.commit().await.map_err(|e| e.to_string())?;
                if terminal {
                    return Ok(next.into());
                }
            }
        }
    }
    Ok("in_progress".into())
}

/// Vòng lặp nền: nhặt saga dở dang (gateway chết, shard lỗi) và đẩy tiếp. Mọi bản gateway
/// đều chạy; SKIP LOCKED chia việc giữa chúng.
pub async fn recovery_loop(g: Arc<Gw>) {
    loop {
        tokio::time::sleep(Duration::from_millis(700)).await;
        let ids: Vec<String> = match g.pool.get().await {
            Ok(c) => c
                .query(
                    "SELECT id FROM transfers WHERE state IN ('started','debited','refunding')
                     AND updated_at < now() - interval '1 second' ORDER BY updated_at LIMIT 200",
                    &[],
                )
                .await
                .map(|rows| rows.iter().map(|r| r.get(0)).collect())
                .unwrap_or_default(),
            Err(_) => continue,
        };
        for id in ids {
            let _ = advance(&g, &id).await;
        }
    }
}

#[derive(Deserialize)]
struct TransferReq {
    from: String,
    to: String,
    amount: i64,
}

async fn post_transfer(g: G, h: HeaderMap, Json(b): Json<TransferReq>) -> Res<impl IntoResponse> {
    let key = idem_key(&h);
    let (fresh, t) = create(&g, &key, b.from.trim(), b.to.trim(), b.amount).await?;
    Ok((if fresh { StatusCode::CREATED } else { StatusCode::OK }, Json(t)))
}

#[derive(Deserialize)]
struct ListQ {
    state: Option<String>,
    account: Option<String>,
}

async fn list(g: G, Query(q): Query<ListQ>) -> Res<Json<Value>> {
    let c = g.pool.get().await.map_err(err)?;
    let state = q.state.unwrap_or_default();
    let acct = q.account.unwrap_or_default();
    let rows = c
        .query(
            &format!(
                "{SELECT} WHERE ($1 = '' OR state = $1 OR ($1 = 'open' AND state IN ('started','debited','refunding')))
                 AND ($2 = '' OR from_acct = $2 OR to_acct = $2) ORDER BY created_at DESC LIMIT 100"
            ),
            &[&state, &acct],
        )
        .await
        .map_err(err)?;
    let counts = c.query("SELECT state, count(*) FROM transfers GROUP BY state", &[]).await.map_err(err)?;
    let by_state: serde_json::Map<String, Value> =
        counts.iter().map(|r| (r.get::<_, String>(0), json!(r.get::<_, i64>(1)))).collect();
    Ok(Json(json!({"transfers": rows.iter().map(row_json).collect::<Vec<_>>(), "counts": by_state})))
}

async fn one(g: G, Path(id): Path<String>) -> Res<Json<Value>> {
    get_transfer(&g, &id).await?.map(Json).ok_or((StatusCode::NOT_FOUND, "không có lần chuyển này".into()))
}

pub fn routes() -> Router<Arc<Gw>> {
    Router::new().route("/api/transfers", get(list).post(post_transfer)).route("/api/transfers/{id}", get(one))
}
