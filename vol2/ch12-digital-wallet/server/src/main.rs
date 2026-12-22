//! "Túi Gọn": ví điện tử dùng event sourcing, chia shard, chuyển tiền giữa shard bằng saga.
//!
//!   tuigon shard     một shard (SHARD_ID, SHARD_COUNT); trong k8s lấy số thứ tự từ tên pod
//!   tuigon gateway   API, saga, bộ chiếu (SHARDS = danh sách địa chỉ shard, theo thứ tự)

mod db;
mod gateway;
mod lab;
mod model;
mod projector;
mod saga;
mod shard;

use std::env;
use std::time::Duration;

fn var(k: &str, d: &str) -> String {
    env::var(k).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| d.to_string())
}

async fn retry<T, F, Fut>(what: &str, mut f: F) -> T
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, String>>,
{
    for i in 1.. {
        match f().await {
            Ok(v) => return v,
            Err(e) if i < 60 => {
                eprintln!("{what}: {e} (thử lại)");
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            Err(e) => panic!("{what}: {e}"),
        }
    }
    unreachable!()
}

async fn shutdown() {
    let ctrl_c = tokio::signal::ctrl_c();
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signal");
    tokio::select! { _ = ctrl_c => {}, _ = term.recv() => {} }
}

#[tokio::main]
async fn main() {
    let role = env::args().nth(1).unwrap_or_else(|| var("ROLE", "gateway"));
    let url = var("DATABASE_URL", "postgresql://tuigon:tuigon@localhost:5432/tuigon");
    let port = var("PORT", if role == "shard" { "8081" } else { "8080" });
    let app = match role.as_str() {
        "shard" => {
            let count: usize = var("SHARD_COUNT", "3").parse().expect("SHARD_COUNT");
            // SHARD_ID, hoặc phần số cuối tên máy (tuigon-shard-2 trong StatefulSet).
            let id: usize = env::var("SHARD_ID")
                .ok()
                .or_else(|| var("HOSTNAME", "").rsplit('-').next().map(str::to_string))
                .and_then(|s| s.parse().ok())
                .expect("cần SHARD_ID");
            assert!(id < count, "SHARD_ID {id} phải nhỏ hơn SHARD_COUNT {count}");
            let pool = db::pool(&url, 4);
            let s = retry("khởi động shard", || shard::Shard::start(id, count, pool.clone())).await;
            shard::router(s)
        }
        _ => {
            let shards: Vec<String> = var("SHARDS", "http://127.0.0.1:8081,http://127.0.0.1:8082,http://127.0.0.1:8083")
                .split(',')
                .map(|s| s.trim().trim_end_matches('/').to_string())
                .collect();
            let pool = db::pool(&url, 24);
            let g = retry("khởi động gateway", || gateway::start(pool.clone(), shards.clone())).await;
            tokio::spawn(saga::recovery_loop(g.clone()));
            tokio::spawn(projector::run(g.clone()));
            gateway::router(g)
        }
    };
    let addr = format!("0.0.0.0:{port}");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    eprintln!("tuigon {role} nghe ở {addr}");
    axum::serve(listener, app).with_graceful_shutdown(shutdown()).await.expect("serve");
}
