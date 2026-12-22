//! Snowflake-style 64-bit IDs: | 1 bit 0 | 41 bits ms since epoch | 5 bits datacenter | 5 bits worker | 12 bits sequence |
//! Sorted by time, unique as long as (datacenter, worker) is unique and the clock never runs backwards.

use serde::Serialize;
use std::sync::Mutex;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const TIME_BITS: u32 = 41;
pub const DC_BITS: u32 = 5;
pub const WORKER_BITS: u32 = 5;
pub const SEQ_BITS: u32 = 12;
pub const MAX_SEQ: u64 = (1 << SEQ_BITS) - 1;
pub const MAX_DC: u64 = (1 << DC_BITS) - 1;
pub const MAX_WORKER: u64 = (1 << WORKER_BITS) - 1;
/// Clock steps back by at most this much are waited out; larger ones are refused.
pub const MAX_BACKWARD_WAIT_MS: i64 = 5;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub enum IdError {
    /// The clock is behind the last issued timestamp by more than we are willing to wait.
    ClockBackwards { behind_ms: i64 },
    /// This replica has no worker ID right now (lease not held), so it must not issue IDs.
    NoWorkerId,
}

impl std::fmt::Display for IdError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            IdError::ClockBackwards { behind_ms } => write!(f, "clock moved backwards by {behind_ms} ms, refusing to issue IDs"),
            IdError::NoWorkerId => write!(f, "no worker ID lease held, refusing to issue IDs"),
        }
    }
}

struct State {
    last_ms: i64,
    seq: u64,
    worker: Option<u64>,
}

pub struct Snowflake {
    epoch_ms: i64,
    datacenter: u64,
    state: Mutex<State>,
    /// Added to the system clock: lets the demo pretend NTP stepped the clock.
    skew_ms: AtomicI64,
    pub waits: AtomicI64,
    pub refusals: AtomicI64,
    pub seq_rollovers: AtomicI64,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Parts {
    pub id: String,
    pub binary: String,
    pub timestamp_ms: i64,
    pub time_utc_ms: i64,
    pub datacenter: u64,
    pub worker: u64,
    pub sequence: u64,
}

impl Snowflake {
    pub fn new(epoch_ms: i64, datacenter: u64) -> Self {
        assert!(datacenter <= MAX_DC, "datacenter must fit in {DC_BITS} bits");
        Snowflake {
            epoch_ms,
            datacenter,
            state: Mutex::new(State { last_ms: -1, seq: 0, worker: None }),
            skew_ms: AtomicI64::new(0),
            waits: AtomicI64::new(0),
            refusals: AtomicI64::new(0),
            seq_rollovers: AtomicI64::new(0),
        }
    }

    pub fn set_worker(&self, worker: Option<u64>) {
        if let Some(w) = worker {
            assert!(w <= MAX_WORKER);
        }
        self.state.lock().unwrap().worker = worker;
    }
    pub fn worker(&self) -> Option<u64> {
        self.state.lock().unwrap().worker
    }
    pub fn set_skew(&self, ms: i64) {
        self.skew_ms.store(ms, Ordering::Relaxed);
    }
    pub fn skew(&self) -> i64 {
        self.skew_ms.load(Ordering::Relaxed)
    }
    pub fn epoch_ms(&self) -> i64 {
        self.epoch_ms
    }
    pub fn datacenter(&self) -> u64 {
        self.datacenter
    }

    fn now_ms(&self) -> i64 {
        let real = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64;
        real + self.skew_ms.load(Ordering::Relaxed) - self.epoch_ms
    }

    pub fn next_id(&self) -> Result<u64, IdError> {
        let mut s = self.state.lock().unwrap();
        let worker = s.worker.ok_or(IdError::NoWorkerId)?;
        let mut now = self.now_ms();
        if now < s.last_ms {
            let behind = s.last_ms - now;
            if behind > MAX_BACKWARD_WAIT_MS {
                self.refusals.fetch_add(1, Ordering::Relaxed);
                return Err(IdError::ClockBackwards { behind_ms: behind });
            }
            // Small step back: wait it out (while holding the lock, so nobody else issues meanwhile).
            self.waits.fetch_add(1, Ordering::Relaxed);
            std::thread::sleep(Duration::from_millis(behind as u64));
            now = self.now_ms().max(s.last_ms);
        }
        if now == s.last_ms {
            s.seq = (s.seq + 1) & MAX_SEQ;
            if s.seq == 0 {
                // 4096 IDs already issued in this millisecond: spin until the next one.
                self.seq_rollovers.fetch_add(1, Ordering::Relaxed);
                while now <= s.last_ms {
                    std::hint::spin_loop();
                    now = self.now_ms();
                }
            }
        } else {
            s.seq = 0;
        }
        s.last_ms = now;
        Ok(compose(now, self.datacenter, worker, s.seq))
    }

    pub fn decode(&self, id: u64) -> Parts {
        decode(id, self.epoch_ms)
    }
}

pub fn compose(ts: i64, dc: u64, worker: u64, seq: u64) -> u64 {
    ((ts as u64) << (DC_BITS + WORKER_BITS + SEQ_BITS)) | (dc << (WORKER_BITS + SEQ_BITS)) | (worker << SEQ_BITS) | seq
}

pub fn decode(id: u64, epoch_ms: i64) -> Parts {
    let ts = (id >> (DC_BITS + WORKER_BITS + SEQ_BITS)) as i64;
    Parts {
        id: id.to_string(),
        binary: format!("{id:064b}"),
        timestamp_ms: ts,
        time_utc_ms: ts + epoch_ms,
        datacenter: (id >> (WORKER_BITS + SEQ_BITS)) & MAX_DC,
        worker: (id >> SEQ_BITS) & MAX_WORKER,
        sequence: id & MAX_SEQ,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::sync::Arc;

    const EPOCH: i64 = 1_767_225_600_000; // 2026-01-01T00:00:00Z

    #[test]
    fn roundtrip() {
        let id = compose(123_456, 3, 17, 42);
        let p = decode(id, EPOCH);
        assert_eq!((p.timestamp_ms, p.datacenter, p.worker, p.sequence), (123_456, 3, 17, 42));
        assert_eq!(p.time_utc_ms, EPOCH + 123_456);
    }

    #[test]
    fn refuses_without_worker() {
        let s = Snowflake::new(EPOCH, 1);
        assert_eq!(s.next_id(), Err(IdError::NoWorkerId));
    }

    #[test]
    fn unique_and_increasing_across_threads() {
        let s = Arc::new(Snowflake::new(EPOCH, 1));
        s.set_worker(Some(7));
        let handles: Vec<_> = (0..4)
            .map(|_| {
                let s = s.clone();
                std::thread::spawn(move || (0..50_000).map(|_| s.next_id().unwrap()).collect::<Vec<_>>())
            })
            .collect();
        let mut all = HashSet::new();
        for h in handles {
            let ids = h.join().unwrap();
            assert!(ids.windows(2).all(|w| w[0] < w[1]), "IDs from one thread must increase");
            for id in ids {
                assert!(all.insert(id), "duplicate {id}");
            }
        }
        assert_eq!(all.len(), 200_000);
    }

    #[test]
    fn small_backward_step_waits_large_one_refuses() {
        let s = Snowflake::new(EPOCH, 1);
        s.set_worker(Some(1));
        let a = s.next_id().unwrap();
        s.set_skew(-3);
        let b = s.next_id().unwrap();
        assert!(b > a);
        assert_eq!(s.waits.load(Ordering::Relaxed), 1);
        s.set_skew(-2_000);
        assert!(matches!(s.next_id(), Err(IdError::ClockBackwards { .. })));
        s.set_skew(0);
        assert!(s.next_id().unwrap() > b);
    }

    #[test]
    fn two_workers_never_collide() {
        let a = Snowflake::new(EPOCH, 1);
        let b = Snowflake::new(EPOCH, 1);
        a.set_worker(Some(1));
        b.set_worker(Some(2));
        let mut all = HashSet::new();
        for _ in 0..20_000 {
            assert!(all.insert(a.next_id().unwrap()));
            assert!(all.insert(b.next_id().unwrap()));
        }
    }
}
