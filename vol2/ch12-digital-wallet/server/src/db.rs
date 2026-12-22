use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};

pub fn pool(url: &str, size: usize) -> Pool {
    let cfg: tokio_postgres::Config = url.parse().expect("DATABASE_URL không hợp lệ");
    let mgr = Manager::from_config(cfg, tokio_postgres::NoTls, ManagerConfig { recycling_method: RecyclingMethod::Fast });
    Pool::builder(mgr).max_size(size).build().expect("không tạo được pool")
}

/// Chạy DDL dưới một khóa tư vấn, để các tiến trình khởi động cùng lúc không giẫm chân nhau.
pub async fn migrate(pool: &Pool, sql: &str) -> Result<(), String> {
    let mut c = pool.get().await.map_err(|e| e.to_string())?;
    let tx = c.transaction().await.map_err(|e| e.to_string())?;
    tx.execute("SELECT pg_advisory_xact_lock(1212)", &[]).await.map_err(|e| e.to_string())?;
    tx.batch_execute(sql).await.map_err(|e| e.to_string())?;
    tx.commit().await.map_err(|e| e.to_string())
}

pub fn err<E: std::fmt::Display>(e: E) -> (axum::http::StatusCode, String) {
    (axum::http::StatusCode::SERVICE_UNAVAILABLE, e.to_string())
}
