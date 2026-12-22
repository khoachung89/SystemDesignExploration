//! Bộ chiếu (CQRS): đọc nhật ký sự kiện của từng shard và dựng bảng đọc `view_accounts`,
//! `view_history`. Chỉ một gateway làm việc này, nhờ khóa tư vấn; con trỏ được lưu cùng
//! giao dịch với bảng đọc nên chết giữa chừng không chiếu trùng hay sót.

use crate::gateway::Gw;
use crate::model::Event;
use crate::shard::events_table;
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;

pub async fn run(g: Arc<Gw>) {
    loop {
        // Giữ một kết nối riêng làm "ghế trưởng"; mất kết nối là mất ghế, vòng ngoài thử lại.
        let Ok(leader) = g.pool.get().await else {
            tokio::time::sleep(Duration::from_secs(1)).await;
            continue;
        };
        let got: bool = match leader.query_one("SELECT pg_try_advisory_lock(1213)", &[]).await {
            Ok(r) => r.get(0),
            Err(_) => false,
        };
        if !got {
            drop(leader);
            tokio::time::sleep(Duration::from_secs(2)).await;
            continue;
        }
        eprintln!("bộ chiếu: đã nhận ghế trưởng");
        loop {
            if leader.query_one("SELECT 1", &[]).await.is_err() {
                break;
            }
            let mut moved = 0;
            for i in 0..g.shards.len() {
                match project_batch(&g, i).await {
                    Ok(n) => moved += n,
                    Err(e) => eprintln!("bộ chiếu shard {i}: {e}"),
                }
            }
            if moved == 0 {
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        }
    }
}

async fn project_batch(g: &Gw, shard: usize) -> Result<usize, String> {
    let mut c = g.pool.get().await.map_err(|e| e.to_string())?;
    let tx = c.transaction().await.map_err(|e| e.to_string())?;
    let s = shard as i32;
    tx.execute("INSERT INTO projection_cursors (shard, seq) VALUES ($1, 0) ON CONFLICT DO NOTHING", &[&s])
        .await
        .map_err(|e| e.to_string())?;
    let cursor: i64 = tx
        .query_one("SELECT seq FROM projection_cursors WHERE shard = $1 FOR UPDATE", &[&s])
        .await
        .map_err(|e| e.to_string())?
        .get(0);
    let rows = tx
        .query(
            &format!("SELECT seq, body, at FROM {} WHERE seq > $1 ORDER BY seq LIMIT 1000", events_table(shard)),
            &[&cursor],
        )
        .await
        .map_err(|e| e.to_string())?;
    let mut last = cursor;
    for r in &rows {
        let seq: i64 = r.get(0);
        let body: Value = r.get(1);
        let at: std::time::SystemTime = r.get(2);
        if seq != last + 1 {
            // Sự kiện seq tiếp theo chưa thấy (giao dịch ghi chưa commit). Chờ lượt sau.
            break;
        }
        let ev: Event = serde_json::from_value(body).map_err(|e| e.to_string())?;
        match &ev {
            Event::Opened { account, owner } => {
                tx.execute(
                    "INSERT INTO view_accounts (account, shard, owner, last_seq) VALUES ($1, $2, $3, $4)
                     ON CONFLICT (account) DO NOTHING",
                    &[account, &s, owner, &seq],
                )
                .await
                .map_err(|e| e.to_string())?;
            }
            Event::FrozenSet { account, frozen } => {
                tx.execute("UPDATE view_accounts SET frozen = $2, last_seq = $3, updated_at = now() WHERE account = $1", &[account, frozen, &seq])
                    .await
                    .map_err(|e| e.to_string())?;
            }
            _ => {}
        }
        for (account, delta) in ev.deltas() {
            let row = tx
                .query_opt(
                    "UPDATE view_accounts SET balance = balance + $2, last_seq = $3, updated_at = now()
                     WHERE account = $1 RETURNING balance",
                    &[&account, &delta, &seq],
                )
                .await
                .map_err(|e| e.to_string())?;
            let after: i64 = row.map(|r| r.get(0)).unwrap_or(0);
            tx.execute(
                "INSERT INTO view_history (shard, seq, account, kind, delta, balance_after, transfer_id, at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING",
                &[&s, &seq, &account, &ev.kind(), &delta, &after, &ev.transfer_id(), &at],
            )
            .await
            .map_err(|e| e.to_string())?;
        }
        last = seq;
    }
    tx.execute("UPDATE projection_cursors SET seq = $2 WHERE shard = $1", &[&s, &last]).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())?;
    Ok((last - cursor) as usize)
}
