use redis::{Script, aio::ConnectionManager};
use serde::{Deserialize, Serialize};

/// The five classic algorithms. Each one runs as a single Lua script, so the
/// read-modify-write on Redis is atomic even with many gateway replicas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Algorithm {
    FixedWindow,
    SlidingLog,
    SlidingCounter,
    TokenBucket,
    LeakyBucket,
}

impl Algorithm {
    pub const ALL: [Algorithm; 5] = [
        Algorithm::FixedWindow,
        Algorithm::SlidingLog,
        Algorithm::SlidingCounter,
        Algorithm::TokenBucket,
        Algorithm::LeakyBucket,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Algorithm::FixedWindow => "fixed_window",
            Algorithm::SlidingLog => "sliding_log",
            Algorithm::SlidingCounter => "sliding_counter",
            Algorithm::TokenBucket => "token_bucket",
            Algorithm::LeakyBucket => "leaky_bucket",
        }
    }
}

/// Numbers an algorithm needs. `limit` means "requests per window" for the
/// window algorithms, and "bucket size" for the two bucket algorithms.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Params {
    pub limit: u64,
    /// Window length, used by the three window algorithms.
    #[serde(default)]
    pub window_ms: u64,
    /// Tokens per second (token bucket) or requests leaving per second (leaky bucket).
    #[serde(default)]
    pub rate_per_sec: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Decision {
    pub allowed: bool,
    pub limit: u64,
    pub remaining: u64,
    /// Milliseconds until the limiter is back to its full allowance (or the window resets).
    pub reset_ms: u64,
    /// When denied: milliseconds the client should wait before trying again.
    pub retry_after_ms: u64,
    /// Leaky bucket only: how long the gateway holds the request before forwarding it.
    pub delay_ms: u64,
}

pub struct Limiter {
    fixed: Script,
    log: Script,
    counter: Script,
    token: Script,
    leaky: Script,
}

impl Default for Limiter {
    fn default() -> Self {
        Self::new()
    }
}

impl Limiter {
    pub fn new() -> Self {
        Self {
            fixed: Script::new(include_str!("../lua/fixed_window.lua")),
            log: Script::new(include_str!("../lua/sliding_log.lua")),
            counter: Script::new(include_str!("../lua/sliding_counter.lua")),
            token: Script::new(include_str!("../lua/token_bucket.lua")),
            leaky: Script::new(include_str!("../lua/leaky_bucket.lua")),
        }
    }

    /// `now_ms` is passed in (not read from Redis) so tests can control time.
    /// In production every gateway uses its own clock, so keep them NTP-synced.
    pub async fn check(
        &self,
        conn: &mut ConnectionManager,
        algorithm: Algorithm,
        key: &str,
        p: Params,
        now_ms: u64,
    ) -> redis::RedisResult<Decision> {
        let key = format!("rl:{}:{}", algorithm.name(), key);
        let (script, a2, a3): (&Script, String, String) = match algorithm {
            Algorithm::FixedWindow => (&self.fixed, p.limit.to_string(), p.window_ms.to_string()),
            Algorithm::SlidingLog => (&self.log, p.limit.to_string(), p.window_ms.to_string()),
            Algorithm::SlidingCounter => (&self.counter, p.limit.to_string(), p.window_ms.to_string()),
            Algorithm::TokenBucket => (&self.token, p.limit.to_string(), p.rate_per_sec.to_string()),
            Algorithm::LeakyBucket => {
                let interval = (1000.0 / p.rate_per_sec).round().max(1.0) as u64;
                (&self.leaky, p.limit.to_string(), interval.to_string())
            }
        };
        let r: Vec<i64> = script
            .key(key)
            .arg(now_ms)
            .arg(a2)
            .arg(a3)
            .invoke_async(conn)
            .await?;
        let u = |i: usize| r.get(i).copied().unwrap_or(0).max(0) as u64;
        Ok(Decision {
            allowed: u(0) == 1,
            limit: p.limit,
            remaining: u(1),
            reset_ms: u(2),
            retry_after_ms: u(3),
            delay_ms: u(4),
        })
    }
}
