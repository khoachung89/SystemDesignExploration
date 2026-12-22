//! The leaderboard itself, kept two ways at once so they can be compared:
//!
//! * one sorted set per month, `lb:{month}`: every query is one command;
//! * the same players split over N sorted sets by a hash of their id,
//!   `lbs:{month}:{i}`: each set is smaller, but "top 10" must ask every
//!   shard and merge, and "what is my rank" must count in every shard.
//!
//! Points per player live in a hash, `pts:{month}`, so the composite score
//! can be recomputed with the new "reached at" time on every win.

use redis::aio::ConnectionManager;
use redis::Script;
use serde::Serialize;

use crate::score::points_of;

pub const SHARDS: u64 = 4;

pub fn single_key(m: &str) -> String { format!("lb:{m}") }
pub fn shard_key(m: &str, i: u64) -> String { format!("lbs:{m}:{i}") }
pub fn points_key(m: &str) -> String { format!("pts:{m}") }
pub const NAMES: &str = "names";
pub const CHANGED: &str = "lb:changed";

pub fn shard_of(player: i64) -> u64 {
    // A fixed mix so ids 1, 2, 3 don't all land in neighbouring shards.
    ((player as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 32) % SHARDS
}

// Add points, store the new composite score in both layouts, and return the
// player's new total and rank, all in one atomic step. In a real cluster the
// shard sets would sit on different nodes and could not share one script;
// here they share one Redis so both layouts stay identical for comparison.
const WIN: &str = r#"
local pts = redis.call('HINCRBY', KEYS[3], ARGV[1], ARGV[2])
local score = pts * tonumber(ARGV[4]) + (tonumber(ARGV[4]) - 1 - tonumber(ARGV[3]))
redis.call('ZADD', KEYS[1], score, ARGV[1])
redis.call('ZADD', KEYS[2], score, ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[5])
redis.call('EXPIRE', KEYS[2], ARGV[5])
redis.call('EXPIRE', KEYS[3], ARGV[5])
return {pts, redis.call('ZREVRANK', KEYS[1], ARGV[1])}
"#;

/// Old months are kept for a while for "last month's winners", then expire.
pub const KEEP_SECONDS: i64 = 100 * 86_400;

pub async fn win(con: &mut ConnectionManager, month: &str, player: i64, points: i64, at_ms: i64) -> redis::RedisResult<(i64, i64)> {
    let into = crate::score::ticks_into(month, at_ms);
    let (pts, rank): (i64, i64) = Script::new(WIN)
        .key(single_key(month)).key(shard_key(month, shard_of(player))).key(points_key(month))
        .arg(player).arg(points).arg(into).arg(crate::score::TIME_SPAN).arg(KEEP_SECONDS)
        .invoke_async(con).await?;
    Ok((pts, rank + 1))
}

#[derive(Serialize, Clone)]
pub struct Row { pub rank: i64, pub player_id: i64, pub name: String, pub points: i64 }

async fn names(con: &mut ConnectionManager, ids: &[i64]) -> redis::RedisResult<Vec<String>> {
    if ids.is_empty() { return Ok(vec![]); }
    let v: Vec<Option<String>> = redis::cmd("HMGET").arg(NAMES).arg(ids).query_async(con).await?;
    Ok(v.into_iter().zip(ids).map(|(n, id)| n.unwrap_or_else(|| format!("#{id}"))).collect())
}

async fn rows(con: &mut ConnectionManager, first_rank: i64, pairs: Vec<(i64, f64)>) -> redis::RedisResult<Vec<Row>> {
    let ids: Vec<i64> = pairs.iter().map(|p| p.0).collect();
    let n = names(con, &ids).await?;
    Ok(pairs.into_iter().zip(n).enumerate()
        .map(|(i, ((id, s), name))| Row { rank: first_rank + i as i64, player_id: id, name, points: points_of(s) })
        .collect())
}

/// Ranks start at 1. `start` and `stop` are 0-based and inclusive, like ZREVRANGE.
pub async fn range_single(con: &mut ConnectionManager, m: &str, start: i64, stop: i64) -> redis::RedisResult<Vec<Row>> {
    let pairs: Vec<(i64, f64)> = redis::cmd("ZREVRANGE").arg(single_key(m)).arg(start).arg(stop).arg("WITHSCORES")
        .query_async(con).await?;
    rows(con, start + 1, pairs).await
}

/// Top n from the shards: every shard's own top n, merged. Nothing smaller
/// is safe, since one shard could hold all of the real top n.
pub async fn top_sharded(con: &mut ConnectionManager, m: &str, n: i64) -> redis::RedisResult<Vec<Row>> {
    let mut p = redis::pipe();
    for i in 0..SHARDS { p.cmd("ZREVRANGE").arg(shard_key(m, i)).arg(0).arg(n - 1).arg("WITHSCORES"); }
    let per: Vec<Vec<(i64, f64)>> = p.query_async(con).await?;
    let mut all: Vec<(i64, f64)> = per.into_iter().flatten().collect();
    // Equal scores: Redis puts the member that sorts later as text first, so do the same.
    all.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| b.0.to_string().cmp(&a.0.to_string())));
    all.truncate(n as usize);
    rows(con, 1, all).await
}

pub async fn score_of(con: &mut ConnectionManager, m: &str, player: i64) -> redis::RedisResult<Option<f64>> {
    redis::cmd("ZSCORE").arg(single_key(m)).arg(player).query_async(con).await
}

pub async fn rank_single(con: &mut ConnectionManager, m: &str, player: i64) -> redis::RedisResult<Option<i64>> {
    let r: Option<i64> = redis::cmd("ZREVRANK").arg(single_key(m)).arg(player).query_async(con).await?;
    Ok(r.map(|x| x + 1))
}

/// Rank across shards = 1 + how many players, in every shard, are ahead:
/// a higher score, or the same score and a member that sorts later (the
/// order Redis itself uses for ties).
pub async fn rank_sharded(con: &mut ConnectionManager, m: &str, player: i64) -> redis::RedisResult<Option<i64>> {
    let s: Option<f64> = redis::cmd("ZSCORE").arg(shard_key(m, shard_of(player))).arg(player).query_async(con).await?;
    let Some(s) = s else { return Ok(None) };
    let mut p = redis::pipe();
    for i in 0..SHARDS {
        p.cmd("ZCOUNT").arg(shard_key(m, i)).arg(format!("({s}")).arg("+inf");
        p.cmd("ZRANGEBYSCORE").arg(shard_key(m, i)).arg(s).arg(s);
    }
    let res: Vec<redis::Value> = p.query_async(con).await?;
    let me = player.to_string();
    let mut ahead = 0i64;
    for pair in res.chunks(2) {
        ahead += redis::from_redis_value_ref::<i64>(&pair[0])?;
        let same: Vec<String> = redis::from_redis_value_ref(&pair[1])?;
        ahead += same.iter().filter(|x| **x > me).count() as i64;
    }
    Ok(Some(1 + ahead))
}

pub async fn size(con: &mut ConnectionManager, m: &str) -> redis::RedisResult<i64> {
    redis::cmd("ZCARD").arg(single_key(m)).query_async(con).await
}
