//! Rate-limiting API gateway: every `/api/*` request is checked against a rule
//! (shared counters in Redis), then forwarded to the upstream service.

use std::{
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    body::Body,
    extract::{ConnectInfo, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{any, get, post},
};
use gateway::{
    algorithms::{Algorithm, Decision, Limiter},
    config::{Config, OnRedisError},
};
use prometheus::{Encoder, IntCounterVec, Opts, Registry, TextEncoder};
use redis::aio::ConnectionManager;
use serde_json::json;
use tokio::sync::RwLock;
use tracing::{info, warn};

struct AppState {
    config: RwLock<Arc<Config>>,
    limiter: Limiter,
    redis: ConnectionManager,
    http: reqwest::Client,
    upstream: String,
    instance: String,
    decisions: IntCounterVec,
    registry: Registry,
}

type Shared = Arc<AppState>;

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

fn env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.to_string())
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()))
        .init();

    let rules_path = PathBuf::from(env("RULES_FILE", "rules.toml"));
    let config = Config::load(&rules_path).expect("cannot load rules");
    let client = redis::Client::open(env("REDIS_URL", "redis://127.0.0.1:6379")).expect("bad REDIS_URL");
    // ConnectionManager reconnects by itself after Redis comes back.
    let redis = ConnectionManager::new_with_config(
        client,
        redis::aio::ConnectionManagerConfig::new()
            .set_connection_timeout(Some(Duration::from_millis(500)))
            .set_response_timeout(Some(Duration::from_millis(300))),
    )
    .await
    .expect("cannot reach Redis at startup");

    let registry = Registry::new();
    let decisions = IntCounterVec::new(
        Opts::new("ratelimit_decisions_total", "Rate-limit decisions"),
        &["rule", "algorithm", "plan", "outcome"],
    )
    .unwrap();
    registry.register(Box::new(decisions.clone())).unwrap();

    let state = Arc::new(AppState {
        config: RwLock::new(Arc::new(config)),
        limiter: Limiter::new(),
        redis,
        http: reqwest::Client::builder().timeout(Duration::from_secs(10)).build().unwrap(),
        upstream: env("UPSTREAM_URL", "http://127.0.0.1:8081"),
        instance: env("HOSTNAME", "gateway"),
        decisions,
        registry,
    });

    tokio::spawn(watch_rules(state.clone(), rules_path));

    let app = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/metrics", get(metrics))
        .route("/admin/rules", get(rules))
        .route("/admin/reset", post(reset))
        .route("/api/{*rest}", any(gate))
        .with_state(state);

    let addr: SocketAddr = env("LISTEN", "0.0.0.0:8080").parse().unwrap();
    info!(%addr, "gateway listening");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
}

/// Reload the rules file when it changes (a ConfigMap update in k8s, an edit in
/// docker compose). A broken file is logged and ignored; the old rules stay.
async fn watch_rules(state: Shared, path: PathBuf) {
    let mtime = |p: &PathBuf| std::fs::metadata(p).and_then(|m| m.modified()).ok();
    let mut last = mtime(&path);
    loop {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let current = mtime(&path);
        if current == last {
            continue;
        }
        last = current;
        match Config::load(&path) {
            Ok(c) => {
                info!(rules = c.rules.len(), "rules reloaded");
                *state.config.write().await = Arc::new(c);
            }
            Err(e) => warn!(error = %e, "new rules rejected, keeping the old ones"),
        }
    }
}

async fn gate(State(s): State<Shared>, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response {
    let config = s.config.read().await.clone();
    let path = req.uri().path().to_string();
    let forwarded = req.headers().get("x-forwarded-for").and_then(|v| v.to_str().ok());
    let ip = config.client_ip(peer.ip(), forwarded);
    let api_key = req.headers().get("x-api-key").and_then(|v| v.to_str().ok());

    let Some(m) = config.resolve(&path, api_key, ip) else {
        return forward(&s, req, ip, HeaderMap::new()).await;
    };
    let algo = m.rule.algorithm;
    let mut headers = HeaderMap::new();
    put(&mut headers, "x-ratelimit-rule", &m.rule.name);
    put(&mut headers, "x-ratelimit-algorithm", algo.name());
    put(&mut headers, "x-ratelimit-plan", &m.plan);
    put(&mut headers, "x-gateway-instance", &s.instance);

    let mut conn = s.redis.clone();
    let decision = match s.limiter.check(&mut conn, algo, &m.key, m.params, now_ms()).await {
        Ok(d) => d,
        Err(e) => {
            warn!(error = %e, "redis unavailable");
            put(&mut headers, "x-ratelimit-degraded", "redis-unavailable");
            let outcome = if config.on_redis_error == OnRedisError::Allow { "fail_open" } else { "fail_closed" };
            s.decisions.with_label_values(&[&m.rule.name, algo.name(), &m.plan, outcome]).inc();
            if config.on_redis_error == OnRedisError::Deny {
                return (StatusCode::SERVICE_UNAVAILABLE, headers, Json(json!({"error": "rate limiter unavailable"})))
                    .into_response();
            }
            return forward(&s, req, ip, headers).await;
        }
    };

    standard_headers(&mut headers, &decision);
    if !decision.allowed {
        s.decisions.with_label_values(&[&m.rule.name, algo.name(), &m.plan, "denied"]).inc();
        let secs = decision.retry_after_ms.div_ceil(1000).max(1);
        put(&mut headers, "retry-after", &secs.to_string());
        let body = json!({
            "error": "too many requests",
            "rule": m.rule.name,
            "algorithm": algo.name(),
            "retry_after_ms": decision.retry_after_ms,
        });
        return (StatusCode::TOO_MANY_REQUESTS, headers, Json(body)).into_response();
    }

    let outcome = if decision.delay_ms > 0 { "delayed" } else { "allowed" };
    s.decisions.with_label_values(&[&m.rule.name, algo.name(), &m.plan, outcome]).inc();
    if decision.delay_ms > 0 {
        // Leaky bucket: hold the request until its turn, so the upstream sees a steady pace.
        put(&mut headers, "x-ratelimit-delay-ms", &decision.delay_ms.to_string());
        tokio::time::sleep(Duration::from_millis(decision.delay_ms)).await;
    }
    forward(&s, req, ip, headers).await
}

/// RateLimit-* headers in the style of the IETF draft, values in seconds.
fn standard_headers(h: &mut HeaderMap, d: &Decision) {
    put(h, "ratelimit-limit", &d.limit.to_string());
    put(h, "ratelimit-remaining", &d.remaining.to_string());
    put(h, "ratelimit-reset", &d.reset_ms.div_ceil(1000).to_string());
}

fn put(h: &mut HeaderMap, name: &'static str, value: &str) {
    if let Ok(v) = HeaderValue::from_str(value) {
        h.insert(HeaderName::from_static(name), v);
    }
}

const HOP_BY_HOP: [&str; 7] =
    ["connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "host"];

async fn forward(s: &AppState, req: Request, ip: std::net::IpAddr, extra: HeaderMap) -> Response {
    let (parts, body) = req.into_parts();
    let path_q = parts.uri.path_and_query().map(|p| p.as_str()).unwrap_or("/");
    let url = format!("{}{}", s.upstream, path_q);

    let mut out = reqwest::header::HeaderMap::new();
    for (k, v) in parts.headers.iter() {
        if !HOP_BY_HOP.contains(&k.as_str()) {
            out.append(k.clone(), v.clone());
        }
    }
    out.insert("x-forwarded-for", HeaderValue::from_str(&ip.to_string()).unwrap());

    let body = reqwest::Body::wrap_stream(body.into_data_stream());
    let resp = match s.http.request(parts.method, &url).headers(out).body(body).send().await {
        Ok(r) => r,
        Err(e) => {
            warn!(error = %e, "upstream error");
            return (StatusCode::BAD_GATEWAY, extra, Json(json!({"error": "upstream unavailable"}))).into_response();
        }
    };

    let mut builder = Response::builder().status(resp.status());
    for (k, v) in resp.headers().iter() {
        if !HOP_BY_HOP.contains(&k.as_str()) {
            builder = builder.header(k, v);
        }
    }
    let mut response = builder.body(Body::from_stream(resp.bytes_stream())).unwrap();
    response.headers_mut().extend(extra);
    response
}

async fn rules(State(s): State<Shared>) -> impl IntoResponse {
    let c = s.config.read().await.clone();
    Json(json!({
        "instance": s.instance,
        "algorithms": Algorithm::ALL.iter().map(|a| a.name()).collect::<Vec<_>>(),
        "config": c.redacted(),
    }))
}

/// Clears every counter (handy between experiments). Uses SCAN, not KEYS,
/// so it never blocks Redis on a big keyspace.
async fn reset(State(s): State<Shared>) -> impl IntoResponse {
    let mut conn = s.redis.clone();
    let mut cursor: u64 = 0;
    let mut deleted: u64 = 0;
    loop {
        let (next, keys): (u64, Vec<String>) = match redis::cmd("SCAN")
            .arg(cursor)
            .arg("MATCH")
            .arg("rl:*")
            .arg("COUNT")
            .arg(500)
            .query_async(&mut conn)
            .await
        {
            Ok(v) => v,
            Err(e) => return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"error": e.to_string()}))),
        };
        if !keys.is_empty() {
            deleted += redis::cmd("DEL").arg(&keys).query_async::<u64>(&mut conn).await.unwrap_or(0);
        }
        cursor = next;
        if cursor == 0 {
            break;
        }
    }
    (StatusCode::OK, Json(json!({"deleted_keys": deleted})))
}

async fn metrics(State(s): State<Shared>) -> impl IntoResponse {
    let mut buf = Vec::new();
    TextEncoder::new().encode(&s.registry.gather(), &mut buf).unwrap();
    ([(header::CONTENT_TYPE, "text/plain; version=0.0.4")], buf)
}
