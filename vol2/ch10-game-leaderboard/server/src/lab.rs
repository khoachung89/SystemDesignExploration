//! Lab endpoints: fill the board with fake players, compare the single and
//! sharded layouts, ask PostgreSQL the same question, lose Redis and rebuild.
//! A real deployment would not expose these.

use std::{sync::Arc, time::Instant};

use axum::{extract::{Query, State}, routing::{get, post}, Json, Router};
use rand::RngExt;
use serde::Deserialize;
use serde_json::json;

use crate::{bad, board, month_of, score, App, MonthQ, Res};

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/lab/seed", post(seed))
        .route("/api/lab/rebuild", post(rebuild))
        .route("/api/lab/wipe", post(wipe))
        .route("/api/lab/compare", get(compare))
        .route("/api/lab/stats", get(stats))
}

#[derive(Deserialize)]
struct Seed { players: Option<i64>, matches: Option<i64>, month: Option<String> }

/// Make fake players and matches straight in PostgreSQL (fast, in batches),
/// then build the leaderboard from them, which is the same path as recovery.
async fn seed(State(a): State<Arc<App>>, Json(s): Json<Seed>) -> Res {
    let m = month_of(&s.month)?;
    let players = s.players.unwrap_or(50_000).clamp(1, 2_000_000);
    let matches = s.matches.unwrap_or(200_000).clamp(1, 10_000_000);
    let t0 = Instant::now();
    let c = a.pg.get().await?;
    let before: i64 = c.query_one("SELECT coalesce(max(id), 0) FROM players", &[]).await?.get(0);
    let tag = format!("{:x}", rand::random::<u32>());
    c.execute(
        "INSERT INTO players (name) SELECT 'bot-' || $2 || '-' || g FROM generate_series(1, $1::bigint) g ON CONFLICT DO NOTHING",
        &[&players, &tag]).await?;
    let ids: Vec<i64> = c.query("SELECT id FROM players WHERE id > $1 ORDER BY id", &[&before]).await?
        .iter().map(|r| r.get(0)).collect();
    if ids.is_empty() { return Err(bad("không tạo được người chơi")); }
    let start = score::month_start(&m);
    let now = chrono::Utc::now().timestamp();
    let span = (now.min(start + 28 * 86_400) - start).max(3600);
    let mut done = 0i64;
    while done < matches {
        let batch = (matches - done).min(20_000);
        // Some players play a lot and most play a little, like a real game.
        let (mut mid, mut pid, mut pts, mut at) = (vec![], vec![], vec![], vec![]);
        {
            let mut rng = rand::rng();
            for i in 0..batch {
                let skew = rng.random::<f64>().powf(1.6);
                pid.push(ids[(skew * ids.len() as f64) as usize % ids.len()]);
                mid.push(format!("seed-{tag}-{}", done + i));
                pts.push(rng.random_range(5..=60_i32));
                at.push((start + rng.random_range(0..span)) as f64);
            }
        }
        c.execute(
            "INSERT INTO matches (match_id, player_id, points, month, played_at)
             SELECT a, b, c, $5, to_timestamp(d) FROM unnest($1::text[], $2::bigint[], $3::int[], $4::float8[]) AS t(a, b, c, d)",
            &[&mid, &pid, &pts, &at, &m]).await?;
        done += batch;
    }
    let pg_ms = t0.elapsed().as_millis() as u64;
    let built = rebuild_month(&a, &m).await?;
    Ok(Json(json!({ "month": m, "players": ids.len(), "matches": matches, "postgres_ms": pg_ms, "rebuild": built })))
}

/// Recompute the month from PostgreSQL and swap it in atomically, so readers
/// see either the old board or the new one, never half of it.
pub async fn rebuild_month(a: &App, m: &str) -> Result<serde_json::Value, crate::ApiError> {
    let t0 = Instant::now();
    let c = a.pg.get().await?;
    let rows = c.query(
        "SELECT m.player_id, sum(m.points)::bigint, (extract(epoch FROM max(m.played_at)) * 1000)::bigint, p.name
         FROM matches m JOIN players p ON p.id = m.player_id
         WHERE m.month = $1 GROUP BY m.player_id, p.name", &[&m]).await?;
    let sql_ms = t0.elapsed().as_millis() as u64;
    let mut r = a.redis.clone();
    let tmp = |k: String| format!("{k}:rebuild");
    let single = board::single_key(m);
    let pts = board::points_key(m);
    let shards: Vec<String> = (0..board::SHARDS).map(|i| board::shard_key(m, i)).collect();
    let mut del = redis::pipe();
    del.del(tmp(single.clone())).del(tmp(pts.clone()));
    for s in &shards { del.del(tmp(s.clone())); }
    let _: () = del.query_async(&mut r).await?;
    for chunk in rows.chunks(5_000) {
        let mut p = redis::pipe();
        for row in chunk {
            let (id, total, at, name): (i64, i64, i64, String) = (row.get(0), row.get(1), row.get(2), row.get(3));
            let s = score::encode(total, at, m);
            p.zadd(tmp(single.clone()), id, s).ignore()
                .zadd(tmp(board::shard_key(m, board::shard_of(id))), id, s).ignore()
                .hset(tmp(pts.clone()), id, total).ignore()
                .hset(board::NAMES, id, name).ignore();
        }
        let _: () = p.query_async(&mut r).await?;
    }
    // RENAME fails on a missing key, so only swap the sets that were built.
    let mut swap = redis::pipe();
    swap.atomic();
    for k in std::iter::once(&single).chain(std::iter::once(&pts)).chain(shards.iter()) {
        let exists: bool = redis::cmd("EXISTS").arg(tmp(k.clone())).query_async(&mut r).await?;
        if exists { swap.rename(tmp(k.clone()), k).ignore().expire(k, board::KEEP_SECONDS).ignore(); }
        else { swap.del(k).ignore(); }
    }
    let _: () = swap.query_async(&mut r).await?;
    let _: () = redis::cmd("PUBLISH").arg(board::CHANGED).arg(m).query_async(&mut r).await?;
    Ok(json!({ "players": rows.len(), "sql_ms": sql_ms, "total_ms": t0.elapsed().as_millis() as u64 }))
}

#[derive(Deserialize)]
struct MonthBody { month: Option<String> }

async fn rebuild(State(a): State<Arc<App>>, Json(b): Json<MonthBody>) -> Res {
    let m = month_of(&b.month)?;
    Ok(Json(rebuild_month(&a, &m).await?))
}

/// Pretend Redis lost the month (a restart without persistence).
async fn wipe(State(a): State<Arc<App>>, Json(b): Json<MonthBody>) -> Res {
    let m = month_of(&b.month)?;
    let mut r = a.redis.clone();
    let mut p = redis::pipe();
    p.del(board::single_key(&m)).del(board::points_key(&m));
    for i in 0..board::SHARDS { p.del(board::shard_key(&m, i)); }
    let _: () = p.query_async(&mut r).await?;
    let _: () = redis::cmd("PUBLISH").arg(board::CHANGED).arg(&m).query_async(&mut r).await?;
    Ok(Json(json!({ "wiped": m })))
}

fn median(mut v: Vec<u128>) -> u64 {
    v.sort_unstable();
    v[v.len() / 2] as u64
}

/// The same two questions (top 10, rank of one player) answered three ways.
async fn compare(State(a): State<Arc<App>>, Query(q): Query<MonthQ>) -> Res {
    let m = month_of(&q.month)?;
    let mut r = a.redis.clone();
    let n = board::size(&mut r, &m).await?;
    if n == 0 { return Err(bad("bảng tháng này trống, hãy tạo dữ liệu trước")); }
    // Pick a player in the middle of the board.
    let mid = board::range_single(&mut r, &m, n / 2, n / 2).await?;
    let player = mid[0].player_id;
    const RUNS: usize = 30;
    let (mut ts, mut tsh, mut rs, mut rsh) = (vec![], vec![], vec![], vec![]);
    let (mut top_ok, mut rank_ok) = (true, true);
    for _ in 0..RUNS {
        let t = Instant::now(); let a1 = board::range_single(&mut r, &m, 0, 9).await?; ts.push(t.elapsed().as_micros());
        let t = Instant::now(); let a2 = board::top_sharded(&mut r, &m, 10).await?; tsh.push(t.elapsed().as_micros());
        top_ok &= a1.iter().map(|x| x.player_id).eq(a2.iter().map(|x| x.player_id));
        let t = Instant::now(); let b1 = board::rank_single(&mut r, &m, player).await?; rs.push(t.elapsed().as_micros());
        let t = Instant::now(); let b2 = board::rank_sharded(&mut r, &m, player).await?; rsh.push(t.elapsed().as_micros());
        rank_ok &= b1 == b2;
    }
    // PostgreSQL has to add up every player's matches before it can rank anyone.
    let c = a.pg.get().await?;
    let t = Instant::now();
    c.query("SELECT player_id, sum(points) s, max(played_at) FROM matches WHERE month = $1
             GROUP BY player_id ORDER BY s DESC, max(played_at) LIMIT 10", &[&m]).await?;
    let sql_top = t.elapsed().as_micros() as u64;
    let t = Instant::now();
    let row = c.query_one(
        "WITH t AS (SELECT player_id, sum(points) s, max(played_at) at FROM matches WHERE month = $1 GROUP BY player_id),
              me AS (SELECT s, at FROM t WHERE player_id = $2)
         SELECT 1 + count(*) FROM t, me WHERE t.s > me.s OR (t.s = me.s AND t.at < me.at)", &[&m, &player]).await?;
    let sql_rank = t.elapsed().as_micros() as u64;
    let sql_rank_value: i64 = row.get(0);
    Ok(Json(json!({
        "month": m, "players": n, "probe_player": player, "runs": RUNS,
        "top10_us": { "single": median(ts), "sharded": median(tsh), "postgres": sql_top },
        "rank_us": { "single": median(rs), "sharded": median(rsh), "postgres": sql_rank },
        "same_answer": { "top10": top_ok, "rank": rank_ok, "postgres_rank": sql_rank_value, "redis_rank": board::rank_single(&mut r, &m, player).await? },
    })))
}

async fn stats(State(a): State<Arc<App>>, Query(q): Query<MonthQ>) -> Res {
    let m = month_of(&q.month)?;
    let mut r = a.redis.clone();
    let mut p = redis::pipe();
    p.zcard(board::single_key(&m));
    for i in 0..board::SHARDS { p.zcard(board::shard_key(&m, i)); }
    let sizes: Vec<i64> = p.query_async(&mut r).await?;
    let mem: Option<i64> = redis::cmd("MEMORY").arg("USAGE").arg(board::single_key(&m)).arg("SAMPLES").arg(0)
        .query_async(&mut r).await.unwrap_or(None);
    let used: String = redis::cmd("INFO").arg("memory").query_async(&mut r).await?;
    let used_mb = used.lines().find_map(|l| l.strip_prefix("used_memory:"))
        .and_then(|v| v.trim().parse::<f64>().ok()).map(|b| (b / 1048576.0 * 10.0).round() / 10.0);
    let matches: i64 = a.pg.get().await?
        .query_one("SELECT count(*) FROM matches WHERE month = $1", &[&m]).await?.get(0);
    Ok(Json(json!({ "month": m, "players": sizes[0], "shards": &sizes[1..], "matches": matches,
        "single_set_bytes": mem, "redis_used_mb": used_mb })))
}
