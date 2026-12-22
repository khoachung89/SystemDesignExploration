//! Segment (range) allocation with a double buffer: hand out IDs from a block in memory,
//! and fetch the next block in the background before the current one runs out.

use crate::db;
use deadpool_postgres::Pool;
use serde::Serialize;
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use tokio::sync::Mutex;

#[derive(Default)]
struct Buf {
    current: Option<(i64, i64)>, // next to hand out, last in block
    size: i64,                   // length of the current block
    spare: Option<(i64, i64)>,
    fetching: bool,
}

pub struct Segments {
    pool: Pool,
    name: String,
    buf: Mutex<Buf>,
    pub db_calls: AtomicI64,
    pub sync_waits: AtomicI64,
}

#[derive(Serialize)]
pub struct SegmentState {
    pub current: Option<(i64, i64)>,
    pub spare: Option<(i64, i64)>,
    pub db_calls: i64,
    pub sync_waits: i64,
}

impl Segments {
    pub fn new(pool: Pool, name: &str) -> Arc<Self> {
        Arc::new(Segments {
            pool,
            name: name.into(),
            buf: Mutex::new(Buf::default()),
            db_calls: AtomicI64::new(0),
            sync_waits: AtomicI64::new(0),
        })
    }

    async fn fetch(&self) -> Result<(i64, i64), String> {
        self.db_calls.fetch_add(1, Ordering::Relaxed);
        db::reserve_segment(&self.pool, &self.name).await
    }

    pub async fn next(self: &Arc<Self>, count: usize) -> Result<Vec<i64>, String> {
        let mut out = Vec::with_capacity(count);
        let mut b = self.buf.lock().await;
        while out.len() < count {
            match b.current {
                Some((next, last)) if next <= last => {
                    let take = ((last - next + 1) as usize).min(count - out.len());
                    out.extend(next..next + take as i64);
                    b.current = Some((next + take as i64, last));
                    // Under 20% left and no spare yet: fetch the next block in the background.
                    let (n, l) = b.current.unwrap();
                    if !b.fetching && b.spare.is_none() && (l - n + 1) * 5 < b.size {
                        b.fetching = true;
                        let me = self.clone();
                        tokio::spawn(async move {
                            let r = me.fetch().await;
                            let mut b = me.buf.lock().await;
                            b.fetching = false;
                            if let Ok(seg) = r {
                                b.spare = Some(seg);
                            }
                        });
                    }
                }
                _ => {
                    let seg = match b.spare.take() {
                        Some(s) => s,
                        None if b.fetching => {
                            // The background fetch is on its way: wait for it rather than take a
                            // newer block first, so IDs from one replica keep increasing.
                            drop(b);
                            tokio::time::sleep(std::time::Duration::from_millis(1)).await;
                            b = self.buf.lock().await;
                            continue;
                        }
                        None => {
                            // Ran dry with nothing on the way: this caller waits on the DB.
                            self.sync_waits.fetch_add(1, Ordering::Relaxed);
                            self.fetch().await?
                        }
                    };
                    b.size = seg.1 - seg.0 + 1;
                    b.current = Some(seg);
                }
            }
        }
        Ok(out)
    }

    pub async fn state(&self) -> SegmentState {
        let b = self.buf.lock().await;
        SegmentState {
            current: b.current,
            spare: b.spare,
            db_calls: self.db_calls.load(Ordering::Relaxed),
            sync_waits: self.sync_waits.load(Ordering::Relaxed),
        }
    }

    pub async fn clear(&self) {
        *self.buf.lock().await = Buf::default();
    }
}
