//! Phòng thí nghiệm: gây lỗi, bắn hàng loạt lần chuyển, và kiểm tra sổ sách còn đúng không.

use crate::db::err;
use crate::gateway::{G, Gw, GwChaos, Res, lag, open_account};
use crate::shard::events_table;
use axum::{Json, Router, routing::{get, post}};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::{Duration, Instant};

const OWNERS: [&str; 24] = [
    "An Nhiên", "Bảo Châu", "Cẩm Tú", "Duy Khang", "Gia Hân", "Hải Đăng", "Khánh Linh", "Lâm Phong",
    "Minh Thư", "Ngọc Hà", "Phúc Lộc", "Quế Anh", "Sơn Tùng", "Thanh Vân", "Thu Trang", "Trúc Lam",
    "Tuệ Minh", "Uyên Phương", "Vĩnh Kỳ", "Xuân Mai", "Yến Nhi", "Đức Huy", "Hoài Nam", "Mộc Miên",
];

#[derive(Deserialize, Default)]
struct ChaosReq {
    crash_after_step: Option<f64>,
    shard_fail_rate: Option<f64>,
    shard_delay_ms: Option<u64>,
}

async fn get_chaos(g: G) -> Json<Value> {
    let mut shards = Vec::new();
    for i in 0..g.shards.len() {
        shards.push(g.get_shard(i, "/admin/chaos").await.unwrap_or(Value::Null));
    }
    Json(json!({"gateway": *g.chaos.lock().unwrap(), "shards": shards}))
}

async fn set_chaos(g: G, Json(b): Json<ChaosReq>) -> Res<Json<Value>> {
    if let Some(x) = b.crash_after_step {
        // Lưu ý: chỉ đặt cho gateway nhận yêu cầu này. Chạy nhiều bản thì mỗi bản giữ riêng.
        *g.chaos.lock().unwrap() = GwChaos { crash_after_step: x.clamp(0.0, 0.9) };
    }
    if b.shard_fail_rate.is_some() || b.shard_delay_ms.is_some() {
        for i in 0..g.shards.len() {
            let cur = g.get_shard(i, "/admin/chaos").await.map_err(err)?;
            let body = json!({
                "fail_rate": b.shard_fail_rate.unwrap_or(cur["fail_rate"].as_f64().unwrap_or(0.0)).clamp(0.0, 0.9),
                "delay_ms": b.shard_delay_ms.unwrap_or(cur["delay_ms"].as_u64().unwrap_or(0)),
            });
            g.post_shard(i, "/admin/chaos", body).await.map_err(err)?;
        }
    }
    Ok(get_chaos(g).await)
}

#[derive(Deserialize)]
struct SeedReq {
    accounts: Option<usize>,
    deposit: Option<i64>,
}

async fn seed(g: G, Json(b): Json<SeedReq>) -> Res<Json<Value>> {
    let n = b.accounts.unwrap_or(24).clamp(1, 300);
    let deposit = b.deposit.unwrap_or(1_000_000).clamp(0, 1_000_000_000);
    let run = rand::random::<u32>();
    let mut opened = Vec::new();
    for i in 0..n {
        let owner = if n <= OWNERS.len() { OWNERS[i].to_string() } else { format!("{} {}", OWNERS[i % OWNERS.len()], i / OWNERS.len() + 1) };
        let a = open_account(&g, &format!("seed-{run}-{i}"), &owner).await?;
        let acct = a["account"].as_str().unwrap_or_default().to_string();
        if deposit > 0 {
            g.send(&acct, json!({"type": "deposit", "account": acct, "amount": deposit, "req_id": format!("seed-{run}-{i}")}))
                .await
                .map_err(err)?;
        }
        opened.push(acct);
    }
    Ok(Json(json!({"opened": opened.len(), "deposit_each": deposit})))
}

async fn live_accounts(g: &Gw) -> Result<Vec<Value>, String> {
    let mut all = Vec::new();
    for i in 0..g.shards.len() {
        if let Value::Array(a) = g.get_shard(i, "/accounts").await? {
            all.extend(a);
        }
    }
    Ok(all)
}

#[derive(Deserialize)]
struct BurstReq {
    n: Option<usize>,
    concurrency: Option<usize>,
    /// Gửi mỗi lần chuyển hai lần với cùng khóa (giả lập người dùng bấm hai lần).
    double: Option<bool>,
    /// Khóa ngẫu nhiên bấy nhiêu ví trước khi bắn, để có lần chuyển phải hoàn tiền.
    freeze: Option<usize>,
    max_amount: Option<i64>,
}

async fn burst(g: G, Json(b): Json<BurstReq>) -> Res<Json<Value>> {
    let n = b.n.unwrap_or(500).clamp(1, 5000);
    let conc = b.concurrency.unwrap_or(16).clamp(1, 64);
    let double = b.double.unwrap_or(true);
    let max_amount = b.max_amount.unwrap_or(200_000).max(1);
    let accounts: Vec<String> = live_accounts(&g)
        .await
        .map_err(err)?
        .iter()
        .filter_map(|a| a["account"].as_str().map(str::to_string))
        .collect();
    if accounts.len() < 2 {
        return Err((axum::http::StatusCode::BAD_REQUEST, "cần ít nhất 2 ví, hãy tạo ví mẫu trước".into()));
    }
    let mut frozen = Vec::new();
    for _ in 0..b.freeze.unwrap_or(0).min(accounts.len() / 2) {
        let a = &accounts[rand::random_range(0..accounts.len())];
        // Shard có thể đang bị gây lỗi: thử lại vài lần, lệnh khóa ví vốn chống trùng.
        let mut last = Err(String::new());
        for _ in 0..10 {
            last = g.send(a, json!({"type": "set_frozen", "account": a, "frozen": true})).await;
            if last.is_ok() {
                break;
            }
        }
        last.map_err(err)?;
        frozen.push(a.clone());
    }
    let run = rand::random::<u32>();
    let accounts = Arc::new(accounts);
    let next = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let t0 = Instant::now();
    let mut tasks = Vec::new();
    for _ in 0..conc {
        let (g, accounts, next) = (g.0.clone(), accounts.clone(), next.clone());
        tasks.push(tokio::spawn(async move {
            let mut lat = Vec::new();
            let (mut same, mut errors) = (0usize, 0usize);
            loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if i >= n {
                    break;
                }
                let from = &accounts[rand::random_range(0..accounts.len())];
                let mut to = &accounts[rand::random_range(0..accounts.len())];
                while to == from {
                    to = &accounts[rand::random_range(0..accounts.len())];
                }
                let amount = rand::random_range(1..=max_amount);
                let key = format!("burst-{run}-{i}");
                let t = Instant::now();
                match crate::saga::create(&g, &key, from, to, amount).await {
                    Ok((_, first)) => {
                        lat.push(t.elapsed().as_secs_f64() * 1000.0);
                        if double {
                            if let Ok((fresh, again)) = crate::saga::create(&g, &key, from, to, amount).await {
                                if !fresh && again["id"] == first["id"] {
                                    same += 1;
                                }
                            }
                        }
                    }
                    Err(_) => errors += 1,
                }
            }
            (lat, same, errors)
        }));
    }
    let (mut lat, mut same, mut errors) = (Vec::new(), 0, 0);
    for t in tasks {
        if let Ok((l, s, e)) = t.await {
            lat.extend(l);
            same += s;
            errors += e;
        }
    }
    let elapsed = t0.elapsed().as_secs_f64();
    lat.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let pct = |p: f64| lat.get(((lat.len() as f64 - 1.0) * p).round() as usize).copied().unwrap_or(0.0);
    let c = g.pool.get().await.map_err(err)?;
    let rows = c
        .query("SELECT state, count(*) FROM transfers WHERE idem_key LIKE $1 GROUP BY state", &[&format!("burst-{run}-%")])
        .await
        .map_err(err)?;
    let by_state: serde_json::Map<String, Value> = rows.iter().map(|r| (r.get::<_, String>(0), json!(r.get::<_, i64>(1)))).collect();
    let kinds = c
        .query("SELECT kind, count(*) FROM transfers WHERE idem_key LIKE $1 GROUP BY kind", &[&format!("burst-{run}-%")])
        .await
        .map_err(err)?;
    let by_kind: serde_json::Map<String, Value> = kinds.iter().map(|r| (r.get::<_, String>(0), json!(r.get::<_, i64>(1)))).collect();
    Ok(Json(json!({
        "n": n, "concurrency": conc, "seconds": (elapsed * 100.0).round() / 100.0,
        "per_sec": (n as f64 / elapsed).round(), "p50_ms": (pct(0.5) * 10.0).round() / 10.0,
        "p99_ms": (pct(0.99) * 10.0).round() / 10.0, "errors": errors,
        "resend_same": if double { json!(same) } else { Value::Null },
        "by_state": by_state, "by_kind": by_kind, "frozen": frozen,
    })))
}

fn union_events(n: usize) -> String {
    (0..n)
        .map(|i| format!("SELECT transfer_id, kind, (body->>'amount')::bigint AS amt FROM {} WHERE transfer_id IS NOT NULL", events_table(i)))
        .collect::<Vec<_>>()
        .join(" UNION ALL ")
}

/// Các bất biến của ví. Đúng ở mọi thời điểm, kể cả khi còn lần chuyển đang dở.
async fn check(g: G) -> Res<Json<Value>> {
    // Chờ bảng đọc đuổi kịp (tối đa 3 giây) để phép so bảng đọc có nghĩa.
    let mut behind = 0;
    for _ in 0..15 {
        behind = lag(&g).await.as_array().map(|a| a.iter().map(|x| x["behind"].as_i64().unwrap_or(0)).sum()).unwrap_or(0);
        if behind == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let live = live_accounts(&g).await.map_err(err)?;
    let mut stats = Vec::new();
    for i in 0..g.shards.len() {
        stats.push(g.get_shard(i, "/stats").await.map_err(err)?);
    }
    let live_total: i64 = stats.iter().map(|s| s["total"].as_i64().unwrap_or(0)).sum();
    let negative: i64 = stats.iter().map(|s| s["negative"].as_i64().unwrap_or(0)).sum();
    let c = g.pool.get().await.map_err(err)?;
    let n = g.shards.len();
    let money_in_out = (0..n)
        .map(|i| {
            format!(
                "SELECT COALESCE(SUM((body->>'amount')::bigint) FILTER (WHERE kind = 'deposited'), 0) AS dep,
                        COALESCE(SUM((body->>'amount')::bigint) FILTER (WHERE kind = 'withdrawn'), 0) AS wd,
                        (SELECT count(*) FROM (SELECT body->>'req_id' FROM {t} WHERE kind IN ('deposited','withdrawn')
                           GROUP BY kind, body->>'req_id' HAVING count(*) > 1) d) AS dup_req
                 FROM {t}",
                t = events_table(i)
            )
        })
        .collect::<Vec<_>>()
        .join(" UNION ALL ");
    let r = c
        .query_one(&format!("SELECT SUM(dep)::bigint, SUM(wd)::bigint, SUM(dup_req)::bigint FROM ({money_in_out}) x"), &[])
        .await
        .map_err(err)?;
    let (deposits, withdrawals, dup_req): (i64, i64, i64) = (r.get(0), r.get(1), r.get(2));
    let sql = format!(
        "WITH ev AS ({u}),
         agg AS (SELECT transfer_id,
           count(*) FILTER (WHERE kind = 'debited') AS d_n, COALESCE(SUM(amt) FILTER (WHERE kind = 'debited'), 0) AS d,
           count(*) FILTER (WHERE kind = 'credited') AS c_n, COALESCE(SUM(amt) FILTER (WHERE kind = 'credited'), 0) AS c,
           count(*) FILTER (WHERE kind = 'refunded') AS r_n, COALESCE(SUM(amt) FILTER (WHERE kind = 'refunded'), 0) AS r,
           count(*) FILTER (WHERE kind = 'moved') AS m_n
           FROM ev GROUP BY transfer_id)
         SELECT
           (SELECT COALESCE(SUM(d - c - r), 0) FROM agg)::bigint,
           (SELECT count(*) FROM agg WHERE d_n > 1 OR c_n > 1 OR r_n > 1 OR m_n > 1),
           (SELECT count(*) FROM agg WHERE c_n > 0 AND r_n > 0),
           (SELECT count(*) FROM agg WHERE transfer_id NOT IN (SELECT id FROM transfers)),
           (SELECT count(*) FROM transfers t LEFT JOIN agg a ON a.transfer_id = t.id WHERE NOT (
              t.state IN ('started','debited','refunding')
              OR (t.state = 'done' AND t.kind = 'cross' AND a.d = t.amount AND a.c = t.amount AND a.r = 0)
              OR (t.state = 'done' AND t.kind = 'local' AND a.m_n = 1)
              OR (t.state = 'refunded' AND a.d = t.amount AND a.r = t.amount AND a.c = 0)
              OR (t.state = 'failed' AND COALESCE(a.d, 0) = 0 AND COALESCE(a.c, 0) = 0 AND COALESCE(a.m_n, 0) = 0)))",
        u = union_events(n)
    );
    let r = c.query_one(&sql, &[]).await.map_err(err)?;
    let (in_flight, dup_steps, both, orphans, mismatched): (i64, i64, i64, i64, i64) = (r.get(0), r.get(1), r.get(2), r.get(3), r.get(4));
    // Bảng đọc so với trạng thái thật.
    let view = c.query("SELECT account, balance, frozen FROM view_accounts", &[]).await.map_err(err)?;
    let mut view_diff = 0;
    for a in &live {
        let acct = a["account"].as_str().unwrap_or_default();
        match view.iter().find(|r| r.get::<_, String>(0) == acct) {
            Some(r) if r.get::<_, i64>(1) == a["balance"].as_i64().unwrap_or(0) && r.get::<_, bool>(2) == a["frozen"].as_bool().unwrap_or(false) => {}
            _ => view_diff += 1,
        }
    }
    view_diff += view.len().saturating_sub(live.len());
    let mut verify = Vec::new();
    for i in 0..n {
        verify.push(g.post_shard(i, "/verify", json!({})).await.unwrap_or_else(|e| json!({"shard": i, "ok": false, "error": e})));
    }
    let open = c
        .query_one("SELECT count(*) FROM transfers WHERE state IN ('started','debited','refunding')", &[])
        .await
        .map_err(err)?
        .get::<_, i64>(0);
    let states = c.query("SELECT state, count(*) FROM transfers GROUP BY state", &[]).await.map_err(err)?;
    let by_state: serde_json::Map<String, Value> = states.iter().map(|r| (r.get::<_, String>(0), json!(r.get::<_, i64>(1)))).collect();
    let item = |name: &str, ok: bool, detail: String| json!({"name": name, "ok": ok, "detail": detail});
    let checks = vec![
        item(
            "Tổng số dư + tiền đang trên đường = tổng nạp − tổng rút",
            live_total + in_flight == deposits - withdrawals,
            format!("{live_total} + {in_flight} so với {deposits} − {withdrawals}"),
        ),
        item("Không ví nào âm", negative == 0, format!("{negative} ví âm")),
        item("Không bước nào bị ghi hai lần", dup_steps == 0 && dup_req == 0, format!("{dup_steps} bước chuyển, {dup_req} lần nạp/rút trùng")),
        item("Không lần chuyển nào vừa được cộng vừa được hoàn", both == 0, format!("{both} lần")),
        item("Lần chuyển đã xong khớp với sự kiện trong các shard", mismatched == 0 && orphans == 0, format!("{mismatched} lệch, {orphans} sự kiện không rõ của lần chuyển nào")),
        item(
            "Bảng đọc khớp trạng thái thật",
            behind == 0 && view_diff == 0,
            if behind > 0 { format!("bảng đọc còn trễ {behind} sự kiện") } else { format!("{view_diff} ví lệch") },
        ),
        item(
            "Dựng lại từ nhật ký ra đúng trạng thái đang chạy",
            verify.iter().all(|v| v["ok"] == true),
            verify.iter().map(|v| format!("shard {}: {}", v["shard"], if v["ok"] == true { "khớp" } else { "LỆCH" })).collect::<Vec<_>>().join(", "),
        ),
    ];
    let all_ok = checks.iter().all(|c| c["ok"] == true);
    Ok(Json(json!({
        "ok": all_ok, "checks": checks, "deposits": deposits, "withdrawals": withdrawals, "live_total": live_total,
        "in_flight": in_flight, "open_transfers": open, "by_state": by_state, "verify": verify,
    })))
}

async fn verify_all(g: G) -> Res<Json<Value>> {
    let mut out = Vec::new();
    for i in 0..g.shards.len() {
        out.push(g.post_shard(i, "/verify", json!({})).await.map_err(err)?);
    }
    Ok(Json(json!(out)))
}

async fn snapshot_all(g: G) -> Res<Json<Value>> {
    let mut out = Vec::new();
    for i in 0..g.shards.len() {
        out.push(g.post_shard(i, "/snapshot", json!({})).await.map_err(err)?);
    }
    Ok(Json(json!(out)))
}

async fn reset(g: G) -> Res<Json<Value>> {
    for i in 0..g.shards.len() {
        g.post_shard(i, "/admin/reset", json!({})).await.map_err(err)?;
    }
    *g.chaos.lock().unwrap() = GwChaos::default();
    let c = g.pool.get().await.map_err(err)?;
    c.batch_execute("TRUNCATE transfers, opens, view_accounts, view_history, projection_cursors").await.map_err(err)?;
    Ok(Json(json!({"reset": true})))
}

pub fn routes() -> Router<Arc<Gw>> {
    Router::new()
        .route("/api/lab/chaos", get(get_chaos).post(set_chaos))
        .route("/api/lab/seed", post(seed))
        .route("/api/lab/burst", post(burst))
        .route("/api/lab/check", get(check))
        .route("/api/lab/verify", post(verify_all))
        .route("/api/lab/snapshot", post(snapshot_all))
        .route("/api/lab/reset", post(reset))
}
