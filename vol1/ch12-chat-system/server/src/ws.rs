//! One WebSocket = one device of one user.
use std::time::Duration;

use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use futures_util::{SinkExt, StreamExt};
use redis::AsyncCommands;
use serde::Deserialize;
use tokio::sync::mpsc;

use crate::proto::{ClientMsg, ServerMsg};
use crate::{Shared, auth, now_ms};

/// Sent through the outbox to ask the writer task to close with code 1012
/// ("service restart"): the client then asks discovery for another server.
pub const CLOSE_RESTART: &str = "\u{0}close-restart";
const PRESENCE_TTL_S: i64 = 30;

#[derive(Deserialize)]
pub struct WsQuery {
    token: String,
}

pub async fn handler(State(st): State<Shared>, Query(q): Query<WsQuery>, up: WebSocketUpgrade) -> Response {
    // Browsers cannot set headers on a WebSocket, so the token comes in the URL.
    let Some(uid) = auth::verify(&q.token, &st.secret) else {
        return (StatusCode::UNAUTHORIZED, "bad token").into_response();
    };
    up.on_upgrade(move |sock| run(st, uid, sock))
}

async fn run(st: Shared, uid: i64, sock: WebSocket) {
    let (mut tx, mut rx) = sock.split();
    let (out, mut outbox) = mpsc::unbounded_channel::<String>();
    let conn = st.hub.add(uid, out.clone()).await;
    let writer = tokio::spawn(async move {
        while let Some(text) = outbox.recv().await {
            if text == CLOSE_RESTART {
                let _ = tx.send(Message::Close(Some(CloseFrame { code: 1012, reason: "server restarting".into() }))).await;
                break;
            }
            if tx.send(Message::Text(text.into())).await.is_err() {
                break;
            }
        }
    });
    let mut r = st.redis.clone();
    let came_online = presence_join(&st, &mut r, uid).await;
    send(&out, &ServerMsg::Hello { server: st.id.clone(), uid });
    if came_online {
        broadcast_presence(&st, &mut r, uid, true, None).await;
    }

    // A socket that sends nothing for a minute is treated as gone.
    loop {
        let next = tokio::time::timeout(Duration::from_secs(60), rx.next()).await;
        let Ok(Some(Ok(frame))) = next else { break };
        let text = match frame {
            Message::Text(t) => t.to_string(),
            Message::Close(_) => break,
            _ => continue,
        };
        let msg: ClientMsg = match serde_json::from_str(&text) {
            Ok(m) => m,
            Err(e) => {
                send(&out, &ServerMsg::Error { message: format!("bad message: {e}") });
                continue;
            }
        };
        if let Err(e) = handle(&st, &mut r, uid, &out, msg).await {
            send(&out, &ServerMsg::Error { message: e });
        }
    }

    let left_here = st.hub.remove(uid, conn);
    let _ = left_here;
    writer.abort();
    if presence_leave(&st, &mut r, uid).await {
        let ts = now_ms();
        let _: Result<(), _> = r.set(format!("last_seen:{uid}"), ts).await;
        broadcast_presence(&st, &mut r, uid, false, Some(ts)).await;
    }
}

fn send(out: &mpsc::UnboundedSender<String>, m: &ServerMsg) {
    let _ = out.send(serde_json::to_string(m).unwrap());
}

async fn handle(
    st: &Shared,
    r: &mut redis::aio::ConnectionManager,
    uid: i64,
    out: &mpsc::UnboundedSender<String>,
    msg: ClientMsg,
) -> Result<(), String> {
    match msg {
        ClientMsg::Ping => {
            let _: Result<(), _> = r.expire(format!("pconn:{uid}"), PRESENCE_TTL_S).await;
            send(out, &ServerMsg::Pong);
        }
        ClientMsg::Typing { conv } => {
            let members = members(st, r, conv).await?;
            if !members.contains(&uid) {
                return Err("not a member".into());
            }
            // Ephemeral: published, never stored.
            publish(r, &members, uid, &ServerMsg::Typing { conv, uid }).await;
        }
        ClientMsg::Read { conv, seq } => {
            let members = members(st, r, conv).await?;
            if !members.contains(&uid) {
                return Err("not a member".into());
            }
            let c = st.db.get().await.map_err(|e| e.to_string())?;
            c.execute(
                "UPDATE members SET last_read_seq = GREATEST(last_read_seq, $3) WHERE conv_id = $1 AND user_id = $2",
                &[&conv, &uid, &seq],
            )
            .await
            .map_err(|e| e.to_string())?;
            publish(r, &members, -1, &ServerMsg::Read { conv, uid, seq }).await;
        }
        ClientMsg::Send { conv, cid, text } => {
            let text = text.trim().to_string();
            if text.is_empty() || text.chars().count() > 2000 || cid.is_empty() || cid.len() > 64 {
                return Err("empty or too long".into());
            }
            let members = members(st, r, conv).await?;
            if !members.contains(&uid) {
                return Err("not a member".into());
            }
            let c = st.db.get().await.map_err(|e| e.to_string())?;
            // Resent after a dropped connection? Answer with what we stored the first time.
            if let Some(row) = c
                .query_opt(
                    "SELECT seq, (extract(epoch FROM created_at) * 1000)::bigint FROM messages
                     WHERE conv_id = $1 AND sender_id = $2 AND client_id = $3",
                    &[&conv, &uid, &cid],
                )
                .await
                .map_err(|e| e.to_string())?
            {
                let _: Result<(), _> = r.hincr("stats", "duplicates", 1).await;
                send(out, &ServerMsg::Ack { conv, cid, seq: row.get(0), ts: row.get(1), duplicate: true });
                return Ok(());
            }
            let seq = next_seq(st, r, conv).await?;
            let row = c
                .query_opt(
                    "INSERT INTO messages (conv_id, seq, sender_id, client_id, body) VALUES ($1, $2, $3, $4, $5)
                     ON CONFLICT (conv_id, sender_id, client_id) DO NOTHING
                     RETURNING (extract(epoch FROM created_at) * 1000)::bigint",
                    &[&conv, &seq, &uid, &cid, &text],
                )
                .await
                .map_err(|e| e.to_string())?;
            let Some(row) = row else {
                // lost a race with our own resend on another socket: the first one won
                let r2 = c
                    .query_one(
                        "SELECT seq, (extract(epoch FROM created_at) * 1000)::bigint FROM messages
                         WHERE conv_id = $1 AND sender_id = $2 AND client_id = $3",
                        &[&conv, &uid, &cid],
                    )
                    .await
                    .map_err(|e| e.to_string())?;
                send(out, &ServerMsg::Ack { conv, cid, seq: r2.get(0), ts: r2.get(1), duplicate: true });
                return Ok(());
            };
            let ts: i64 = row.get(0);
            c.execute(
                "UPDATE conversations SET last_seq = GREATEST(last_seq, $2), last_ts = now() WHERE id = $1",
                &[&conv, &seq],
            )
            .await
            .map_err(|e| e.to_string())?;
            c.execute(
                "UPDATE members SET last_read_seq = GREATEST(last_read_seq, $3) WHERE conv_id = $1 AND user_id = $2",
                &[&conv, &uid, &seq],
            )
            .await
            .map_err(|e| e.to_string())?;
            let _: Result<(), _> = r.hincr("stats", "messages", 1).await;
            send(out, &ServerMsg::Ack { conv, cid: cid.clone(), seq, ts, duplicate: false });
            // Everyone in the conversation, including the sender's other devices.
            publish(r, &members, -1, &ServerMsg::Msg { conv, seq, sender: uid, text, ts, cid }).await;
        }
    }
    Ok(())
}

/// Per-conversation counter in Redis. If Redis lost it, start again from the
/// highest number already stored, so numbers never go backwards.
async fn next_seq(st: &Shared, r: &mut redis::aio::ConnectionManager, conv: i64) -> Result<i64, String> {
    let key = format!("seq:{conv}");
    let exists: bool = r.exists(&key).await.map_err(|e| e.to_string())?;
    if !exists {
        let c = st.db.get().await.map_err(|e| e.to_string())?;
        let max: i64 = c
            .query_one("SELECT COALESCE(max(seq), 0) FROM messages WHERE conv_id = $1", &[&conv])
            .await
            .map_err(|e| e.to_string())?
            .get(0);
        let _: Result<bool, _> = r.set_nx(&key, max).await;
    }
    r.incr(&key, 1).await.map_err(|e| e.to_string())
}

/// Members of a conversation, cached in Redis for a few minutes.
pub async fn members(st: &Shared, r: &mut redis::aio::ConnectionManager, conv: i64) -> Result<Vec<i64>, String> {
    let key = format!("mem:{conv}");
    let cached: Vec<i64> = r.smembers(&key).await.map_err(|e| e.to_string())?;
    if !cached.is_empty() {
        return Ok(cached);
    }
    let c = st.db.get().await.map_err(|e| e.to_string())?;
    let rows = c
        .query("SELECT user_id FROM members WHERE conv_id = $1", &[&conv])
        .await
        .map_err(|e| e.to_string())?;
    let ids: Vec<i64> = rows.iter().map(|r| r.get(0)).collect();
    if ids.is_empty() {
        return Err("no such conversation".into());
    }
    let _: Result<(), _> = r.sadd(&key, &ids).await;
    let _: Result<(), _> = r.expire(&key, 300).await;
    Ok(ids)
}

async fn publish(r: &mut redis::aio::ConnectionManager, to: &[i64], skip: i64, m: &ServerMsg) {
    let payload = serde_json::to_string(m).unwrap();
    let mut pipe = redis::pipe();
    for u in to {
        if *u != skip {
            pipe.publish(format!("u:{u}"), &payload).ignore();
        }
    }
    let _: Result<(), _> = pipe.query_async(r).await;
}

/// Online = at least one socket on any server. `pconn:<uid>` counts them per
/// server and expires if nobody pings (e.g. the server crashed).
async fn presence_join(st: &Shared, r: &mut redis::aio::ConnectionManager, uid: i64) -> bool {
    let key = format!("pconn:{uid}");
    let before: i64 = total(r, &key).await;
    let _: Result<i64, _> = r.hincr(&key, &st.id, 1).await;
    let _: Result<(), _> = r.expire(&key, PRESENCE_TTL_S).await;
    before == 0
}

async fn presence_leave(st: &Shared, r: &mut redis::aio::ConnectionManager, uid: i64) -> bool {
    let key = format!("pconn:{uid}");
    let left: i64 = r.hincr(&key, &st.id, -1).await.unwrap_or(0);
    if left <= 0 {
        let _: Result<(), _> = r.hdel(&key, &st.id).await;
    }
    total(r, &key).await == 0
}

async fn total(r: &mut redis::aio::ConnectionManager, key: &str) -> i64 {
    let vals: Vec<i64> = r.hvals(key).await.unwrap_or_default();
    vals.iter().filter(|v| **v > 0).sum()
}

async fn broadcast_presence(st: &Shared, r: &mut redis::aio::ConnectionManager, uid: i64, online: bool, last_seen: Option<i64>) {
    let Ok(c) = st.db.get().await else { return };
    // Only people who share a small conversation with this user care.
    let Ok(rows) = c
        .query(
            "SELECT DISTINCT m2.user_id FROM members m1 JOIN members m2 ON m2.conv_id = m1.conv_id
             JOIN conversations cv ON cv.id = m1.conv_id
             WHERE m1.user_id = $1 AND m2.user_id <> $1 AND cv.id <> $2",
            &[&uid, &crate::db::LOAD_CONV],
        )
        .await
    else {
        return;
    };
    let to: Vec<i64> = rows.iter().map(|r| r.get(0)).collect();
    publish(r, &to, -1, &ServerMsg::Presence { uid, online, last_seen }).await;
}
