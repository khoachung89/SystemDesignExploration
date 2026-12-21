//! The protected service behind the gateway. It does nothing clever: it says
//! who served the request and when, and counts how many requests reached it,
//! so you can see that the limiter really shields it.

use std::{
    net::SocketAddr,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{Json, Router, extract::State, http::Uri, routing::{any, get}};
use serde_json::json;

#[tokio::main]
async fn main() {
    let served = Arc::new(AtomicU64::new(0));
    let app = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/stats", get(stats))
        .fallback(any(handle))
        .with_state(served);
    let addr: SocketAddr = std::env::var("LISTEN").unwrap_or_else(|_| "0.0.0.0:8081".into()).parse().unwrap();
    println!("upstream listening on {addr}");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

async fn handle(State(served): State<Arc<AtomicU64>>, uri: Uri) -> Json<serde_json::Value> {
    let n = served.fetch_add(1, Ordering::Relaxed) + 1;
    let at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
    Json(json!({
        "path": uri.path(),
        "served_by": std::env::var("HOSTNAME").unwrap_or_else(|_| "upstream".into()),
        "served_total": n,
        "at_ms": at,
    }))
}

async fn stats(State(served): State<Arc<AtomicU64>>) -> Json<serde_json::Value> {
    Json(json!({"served_total": served.load(Ordering::Relaxed)}))
}
