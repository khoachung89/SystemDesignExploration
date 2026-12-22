//! Chat server: WebSocket for live traffic, small REST API for login, lists and history.
mod api;
mod auth;
mod db;
mod hub;
mod proto;
mod ws;

use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::routing::{get, post};
use redis::AsyncCommands;
use redis::aio::ConnectionManager;

pub struct AppState {
    pub id: String,
    pub secret: String,
    pub redis: ConnectionManager,
    pub db: deadpool_postgres::Pool,
    pub hub: Arc<hub::Hub>,
    pub load_users: i64,
}

pub type Shared = Arc<AppState>;

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_env_filter(env("RUST_LOG", "chat=info")).init();
    let id = env("SERVER_ID", "chat-1");
    let client = redis::Client::open(env("REDIS_URL", "redis://127.0.0.1:6379")).expect("REDIS_URL");
    let redis = ConnectionManager::new(client.clone()).await.expect("redis");
    let pool = db::pool(&env("DATABASE_URL", "postgresql://chat:chat@127.0.0.1:5432/chat"));
    let load_users: i64 = env("LOAD_USERS", "300").parse().unwrap();
    db::init(&pool, load_users, false).await.expect("schema");
    let hub = hub::Hub::start(client).await;
    let state = Arc::new(AppState { id: id.clone(), secret: env("TOKEN_SECRET", "dev-only-secret"), redis, db: pool, hub, load_users });

    // Heartbeat: tell the others (and the discovery endpoint) we are alive and how busy we are.
    let hb = state.clone();
    tokio::spawn(async move {
        let mut r = hb.redis.clone();
        loop {
            let info = serde_json::json!({
                "sockets": hb.hub.socket_count(), "users": hb.hub.user_count(), "ts": now_ms(),
                "delivered": hb.hub.delivered.load(std::sync::atomic::Ordering::Relaxed),
            });
            let _: Result<(), _> = r.hset("servers", &hb.id, info.to_string()).await;
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    });

    let app = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/ws", get(ws::handler))
        .route("/api/login", post(api::login))
        .route("/api/users", get(api::users))
        .route("/api/connect", get(api::connect))
        .route("/api/conversations", get(api::conversations))
        .route("/api/messages", get(api::messages))
        .route("/api/stats", get(api::stats))
        .route("/api/reset", post(api::reset))
        .with_state(state.clone());

    let addr = env("LISTEN", "0.0.0.0:8080");
    let listener = tokio::net::TcpListener::bind(&addr).await.expect("bind");
    tracing::info!("{id} listening on {addr}");
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).unwrap();
            tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
            tracing::info!("shutting down: leaving discovery, closing sockets");
            let mut r = state.redis.clone();
            let _: Result<(), _> = r.hdel("servers", &state.id).await;
            state.hub.close_all(ws::CLOSE_RESTART);
            tokio::time::sleep(Duration::from_millis(300)).await;
        })
        .await
        .unwrap();
}
