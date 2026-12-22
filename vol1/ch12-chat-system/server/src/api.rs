//! Stateless REST: any chat server answers these, so nginx can send them anywhere.
use axum::Json;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use redis::AsyncCommands;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{Shared, auth, db, now_ms, ws};

type ApiResult = Result<Json<Value>, (StatusCode, String)>;

fn err<E: std::fmt::Display>(e: E) -> (StatusCode, String) {
    (StatusCode::INTERNAL_SERVER_ERROR, e.to_string())
}

fn user_of(st: &Shared, h: &HeaderMap) -> Result<i64, (StatusCode, String)> {
    let token = h
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    auth::verify(token, &st.secret).ok_or((StatusCode::UNAUTHORIZED, "missing or bad token".into()))
}

#[derive(Deserialize)]
pub struct Login {
    user_id: i64,
}

pub async fn login(State(st): State<Shared>, Json(b): Json<Login>) -> ApiResult {
    let c = st.db.get().await.map_err(err)?;
    let row = c
        .query_opt("SELECT name FROM users WHERE id = $1", &[&b.user_id])
        .await
        .map_err(err)?
        .ok_or((StatusCode::NOT_FOUND, "no such user".into()))?;
    let name: String = row.get(0);
    Ok(Json(json!({ "token": auth::sign(b.user_id, &st.secret), "user": { "id": b.user_id, "name": name } })))
}

async fn presence_of(st: &Shared, ids: &[i64]) -> Vec<(bool, Option<i64>)> {
    let mut r = st.redis.clone();
    let mut pipe = redis::pipe();
    for id in ids {
        pipe.hvals(format!("pconn:{id}"));
        pipe.get(format!("last_seen:{id}"));
    }
    let res: Vec<redis::Value> = pipe.query_async(&mut r).await.unwrap_or_default();
    res.chunks(2)
        .map(|pair| {
            let counts: Vec<i64> = redis::from_redis_value(pair[0].clone()).unwrap_or_default();
            let seen: Option<i64> = redis::from_redis_value(pair[1].clone()).unwrap_or(None);
            (counts.iter().any(|c| *c > 0), seen)
        })
        .collect()
}

pub async fn users(State(st): State<Shared>) -> ApiResult {
    let c = st.db.get().await.map_err(err)?;
    let rows = c
        .query("SELECT id, name, color FROM users WHERE id < $1 ORDER BY id", &[&db::LOAD_BASE])
        .await
        .map_err(err)?;
    let ids: Vec<i64> = rows.iter().map(|r| r.get(0)).collect();
    let pres = presence_of(&st, &ids).await;
    let out: Vec<Value> = rows
        .iter()
        .zip(pres)
        .map(|(r, (online, seen))| {
            json!({ "id": r.get::<_, i64>(0), "name": r.get::<_, String>(1), "color": r.get::<_, String>(2),
                    "online": online, "last_seen": seen })
        })
        .collect();
    Ok(Json(json!(out)))
}

/// Service discovery: the least busy live chat server. Clients then open
/// their WebSocket to that one server and stay there.
pub async fn connect(State(st): State<Shared>) -> ApiResult {
    let mut r = st.redis.clone();
    let all: std::collections::HashMap<String, String> = r.hgetall("servers").await.map_err(err)?;
    let now = now_ms();
    let alive: Vec<(String, i64)> = all
        .iter()
        .filter_map(|(id, v)| {
            let v: Value = serde_json::from_str(v).ok()?;
            let fresh = now - v["ts"].as_i64()? < 6000;
            fresh.then(|| (id.clone(), v["sockets"].as_i64().unwrap_or(0)))
        })
        .collect();
    if alive.is_empty() {
        return Err((StatusCode::SERVICE_UNAVAILABLE, "no chat server alive".into()));
    }
    // The socket counts are up to 2 s old. Add the clients we sent to each
    // server in the last few seconds, or a burst of reconnects would all land
    // on the same "least busy" server.
    let mut pipe = redis::pipe();
    for (id, _) in &alive {
        pipe.get(format!("assigned:{id}"));
    }
    let recent: Vec<Option<i64>> = pipe.query_async(&mut r).await.map_err(err)?;
    let (server, load) = alive
        .iter()
        .zip(recent)
        .map(|((id, sockets), rec)| (id.clone(), sockets + rec.unwrap_or(0)))
        .min_by_key(|(id, load)| (*load, id.clone()))
        .unwrap();
    let key = format!("assigned:{server}");
    let _: () = redis::pipe().incr(&key, 1).ignore().expire(&key, 3).ignore().query_async(&mut r).await.map_err(err)?;
    Ok(Json(json!({ "server": server, "ws_path": format!("/ws/{server}"), "load": load })))
}

pub async fn conversations(State(st): State<Shared>, h: HeaderMap) -> ApiResult {
    let uid = user_of(&st, &h)?;
    let c = st.db.get().await.map_err(err)?;
    let rows = c
        .query(
            "SELECT cv.id, cv.kind, cv.name, cv.last_seq, m.last_read_seq,
                    (SELECT array_agg(user_id ORDER BY user_id) FROM members WHERE conv_id = cv.id) AS members,
                    (SELECT body FROM messages WHERE conv_id = cv.id ORDER BY seq DESC LIMIT 1) AS last_body,
                    (SELECT array_agg(user_id || ':' || last_read_seq) FROM members WHERE conv_id = cv.id) AS reads
             FROM conversations cv JOIN members m ON m.conv_id = cv.id AND m.user_id = $1
             ORDER BY cv.last_ts DESC NULLS LAST, cv.id",
            &[&uid],
        )
        .await
        .map_err(err)?;
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            let last_seq: i64 = r.get(3);
            let read: i64 = r.get(4);
            let members: Vec<i64> = r.get(5);
            let reads: Vec<String> = r.get(7);
            let reads: serde_json::Map<String, Value> = reads
                .iter()
                .filter_map(|s| s.split_once(':').map(|(u, q)| (u.to_string(), json!(q.parse::<i64>().unwrap_or(0)))))
                .collect();
            json!({ "id": r.get::<_, i64>(0), "kind": r.get::<_, String>(1), "name": r.get::<_, Option<String>>(2),
                    "last_seq": last_seq, "last_read_seq": read, "unread": (last_seq - read).max(0),
                    "member_count": members.len(),
                    "members": if members.len() <= 20 { json!(members) } else { json!([]) },
                    "reads": if members.len() <= 20 { json!(reads) } else { json!({}) },
                    "last_body": r.get::<_, Option<String>>(6) })
        })
        .collect();
    Ok(Json(json!(out)))
}

#[derive(Deserialize)]
pub struct HistoryQ {
    conv: i64,
    after: Option<i64>,
    before: Option<i64>,
    limit: Option<i64>,
}

/// History by sequence number: `after` fills a gap after reconnecting,
/// `before` scrolls back. Both are range scans on (conv_id, seq).
pub async fn messages(State(st): State<Shared>, h: HeaderMap, Query(q): Query<HistoryQ>) -> ApiResult {
    let uid = user_of(&st, &h)?;
    let mut r = st.redis.clone();
    let members = ws::members(&st, &mut r, q.conv).await.map_err(|e| (StatusCode::NOT_FOUND, e))?;
    if !members.contains(&uid) {
        return Err((StatusCode::FORBIDDEN, "not a member".into()));
    }
    let limit = q.limit.unwrap_or(50).clamp(1, 200);
    let c = st.db.get().await.map_err(err)?;
    let base = "SELECT seq, sender_id, body, client_id, (extract(epoch FROM created_at) * 1000)::bigint FROM messages WHERE conv_id = $1";
    let rows = if let Some(after) = q.after {
        c.query(&format!("{base} AND seq > $2 ORDER BY seq LIMIT $3"), &[&q.conv, &after, &limit]).await
    } else {
        let before = q.before.unwrap_or(i64::MAX);
        c.query(
            &format!("SELECT * FROM ({base} AND seq < $2 ORDER BY seq DESC LIMIT $3) t ORDER BY seq"),
            &[&q.conv, &before, &limit],
        )
        .await
    }
    .map_err(err)?;
    let out: Vec<Value> = rows
        .iter()
        .map(|r| {
            json!({ "conv": q.conv, "seq": r.get::<_, i64>(0), "sender": r.get::<_, i64>(1), "text": r.get::<_, String>(2),
                    "cid": r.get::<_, String>(3), "ts": r.get::<_, i64>(4) })
        })
        .collect();
    Ok(Json(json!(out)))
}

pub async fn stats(State(st): State<Shared>) -> ApiResult {
    let mut r = st.redis.clone();
    let servers: std::collections::HashMap<String, String> = r.hgetall("servers").await.map_err(err)?;
    let counters: std::collections::HashMap<String, i64> = r.hgetall("stats").await.map_err(err)?;
    let now = now_ms();
    let mut list: Vec<Value> = servers
        .iter()
        .filter_map(|(id, v)| {
            let mut v: Value = serde_json::from_str(v).ok()?;
            let alive = now - v["ts"].as_i64().unwrap_or(0) < 6000;
            v["id"] = json!(id);
            v["alive"] = json!(alive);
            Some(v)
        })
        .collect();
    list.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    let online: usize = {
        let mut n = 0;
        let mut it = r.scan_match::<_, String>("pconn:*").await.map_err(err)?;
        while futures_util::StreamExt::next(&mut it).await.is_some() {
            n += 1;
        }
        n
    };
    Ok(Json(json!({ "servers": list, "counters": counters, "online_users": online, "answered_by": st.id,
                    "load_users": st.load_users, "load_conv": db::LOAD_CONV, "load_base": db::LOAD_BASE })))
}

pub async fn reset(State(st): State<Shared>) -> ApiResult {
    db::init(&st.db, st.load_users, true).await.map_err(err)?;
    let mut r = st.redis.clone();
    let mut keys: Vec<String> = Vec::new();
    for pat in ["seq:*", "mem:*", "stats", "last_seen:*"] {
        let mut it = r.scan_match::<_, String>(pat).await.map_err(err)?;
        while let Some(k) = futures_util::StreamExt::next(&mut it).await {
            if let Ok(k) = k {
                keys.push(k);
            }
        }
    }
    if !keys.is_empty() {
        let _: () = r.del(keys).await.map_err(err)?;
    }
    Ok(Json(json!({ "ok": true })))
}
