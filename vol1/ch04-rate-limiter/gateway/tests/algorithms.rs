//! Each algorithm against a real Redis, with a fake clock so the edges are exact.
//! Needs Redis: `REDIS_URL=redis://127.0.0.1:6379 cargo test`. Skipped without it.

use gateway::algorithms::{Algorithm, Decision, Limiter, Params};
use redis::aio::ConnectionManager;

async fn conn() -> Option<ConnectionManager> {
    let url = std::env::var("REDIS_URL").ok()?;
    let client = redis::Client::open(url).ok()?;
    ConnectionManager::new(client).await.ok()
}

/// A unique key per test run so tests never see each other's counters.
fn key(name: &str) -> String {
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    format!("test:{name}:{n}")
}

async fn run(c: &mut ConnectionManager, a: Algorithm, k: &str, p: Params, at: &[u64]) -> Vec<Decision> {
    let l = Limiter::new();
    let mut out = Vec::new();
    for &t in at {
        out.push(l.check(c, a, k, p, t).await.unwrap());
    }
    out
}

fn allowed(d: &[Decision]) -> Vec<bool> {
    d.iter().map(|x| x.allowed).collect()
}

const W: Params = Params { limit: 3, window_ms: 1000, rate_per_sec: 0.0 };

#[tokio::test]
async fn fixed_window_resets_on_the_boundary_and_allows_a_double_burst() {
    let Some(mut c) = conn().await else { return };
    let k = key("fixed");
    // 3 at the very end of one window, 3 at the very start of the next:
    // 6 requests in 2 ms although the limit is 3 per second. That is the known weakness.
    let base = 1_000_000;
    let d = run(&mut c, Algorithm::FixedWindow, &k, W,
        &[base + 997, base + 998, base + 999, base + 999, base + 1000, base + 1001, base + 1002, base + 1003]).await;
    assert_eq!(allowed(&d), [true, true, true, false, true, true, true, false]);
    assert_eq!(d[3].retry_after_ms, 1);
    assert_eq!(d[0].remaining, 2);
}

#[tokio::test]
async fn sliding_log_is_exact() {
    let Some(mut c) = conn().await else { return };
    let k = key("log");
    let base = 2_000_000;
    let d = run(&mut c, Algorithm::SlidingLog, &k, W,
        &[base, base + 100, base + 200, base + 999, base + 1000, base + 1001, base + 1100, base + 1101]).await;
    // The window is (now - 1000, now]: the first request leaves it at base+1000,
    // the second at base+1100. Each departure frees exactly one slot.
    assert_eq!(allowed(&d), [true, true, true, false, true, false, true, false]);
    assert_eq!(d[3].retry_after_ms, 1, "first slot frees at base+1000");
}

#[tokio::test]
async fn sliding_counter_blocks_the_boundary_burst() {
    let Some(mut c) = conn().await else { return };
    let k = key("counter");
    let base = 3_000_000;
    // Same pattern that slipped 6 through the fixed window.
    let d = run(&mut c, Algorithm::SlidingCounter, &k, W,
        &[base + 997, base + 998, base + 999, base + 1000, base + 1001]).await;
    assert_eq!(allowed(&d), [true, true, true, false, false]);
    // Halfway through the next window the previous one counts for half: 3 × 0.5 = 1.5, so one more fits.
    let d = run(&mut c, Algorithm::SlidingCounter, &k, W, &[base + 1500, base + 1501]).await;
    assert_eq!(allowed(&d), [true, false]);
}

#[tokio::test]
async fn token_bucket_allows_a_burst_then_refills() {
    let Some(mut c) = conn().await else { return };
    let k = key("token");
    let p = Params { limit: 4, window_ms: 0, rate_per_sec: 2.0 }; // 4 tokens, +1 every 500 ms
    let base = 4_000_000;
    let d = run(&mut c, Algorithm::TokenBucket, &k, p,
        &[base, base, base, base, base, base + 499, base + 500, base + 501]).await;
    assert_eq!(allowed(&d), [true, true, true, true, false, false, true, false]);
    assert_eq!(d[4].retry_after_ms, 500);
}

#[tokio::test]
async fn leaky_bucket_queues_and_paces() {
    let Some(mut c) = conn().await else { return };
    let k = key("leaky");
    let p = Params { limit: 3, window_ms: 0, rate_per_sec: 4.0 }; // one leaves every 250 ms, queue of 3
    let base = 5_000_000;
    let d = run(&mut c, Algorithm::LeakyBucket, &k, p, &[base, base, base, base]).await;
    assert_eq!(allowed(&d), [true, true, true, false]);
    // Accepted requests are spaced out instead of rushing through together.
    assert_eq!(d.iter().take(3).map(|x| x.delay_ms).collect::<Vec<_>>(), [0, 250, 500]);
    // After 250 ms one slot has drained.
    let d = run(&mut c, Algorithm::LeakyBucket, &k, p, &[base + 250, base + 250]).await;
    assert_eq!(allowed(&d), [true, false]);
    assert_eq!(d[0].delay_ms, 500);
}
