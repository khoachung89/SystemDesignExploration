//! The sockets open on this server, and the Redis pub/sub link to the others.
//!
//! Every user with at least one socket here gets a subscription to the
//! channel `u:<uid>`. Any server that wants to reach that user publishes to
//! the channel; Redis hands it to whichever servers hold the user's sockets.
use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use futures_util::StreamExt;
use tokio::sync::{mpsc, oneshot};

pub type Outbox = mpsc::UnboundedSender<String>;

enum Cmd {
    Sub(i64, oneshot::Sender<()>),
    Unsub(i64),
}

pub struct Hub {
    conns: Mutex<HashMap<i64, HashMap<u64, Outbox>>>,
    next_id: AtomicU64,
    cmds: mpsc::UnboundedSender<Cmd>,
    pub delivered: AtomicU64,
}

impl Hub {
    pub async fn start(client: redis::Client) -> std::sync::Arc<Hub> {
        let (tx, mut rx) = mpsc::unbounded_channel::<Cmd>();
        let hub = std::sync::Arc::new(Hub {
            conns: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            cmds: tx,
            delivered: AtomicU64::new(0),
        });
        let pubsub = client.get_async_pubsub().await.expect("redis pubsub");
        let (mut sink, mut stream) = pubsub.split();
        // One task changes subscriptions...
        tokio::spawn(async move {
            while let Some(cmd) = rx.recv().await {
                match cmd {
                    Cmd::Sub(uid, done) => {
                        if let Err(e) = sink.subscribe(format!("u:{uid}")).await {
                            tracing::warn!("subscribe u:{uid}: {e}");
                        }
                        let _ = done.send(());
                    }
                    Cmd::Unsub(uid) => {
                        let _ = sink.unsubscribe(format!("u:{uid}")).await;
                    }
                }
            }
        });
        // ...and another hands incoming messages to the local sockets.
        let h = hub.clone();
        tokio::spawn(async move {
            while let Some(msg) = stream.next().await {
                let Some(uid) = msg.get_channel_name().strip_prefix("u:").and_then(|s| s.parse::<i64>().ok()) else {
                    continue;
                };
                let Ok(payload) = msg.get_payload::<String>() else { continue };
                h.deliver_local(uid, &payload);
            }
            tracing::error!("redis pub/sub stream ended");
            std::process::exit(1); // let the orchestrator restart us rather than run deaf
        });
        hub
    }

    /// Registers a socket. Resolves once Redis confirms the subscription, so
    /// nothing published after this returns can be missed.
    pub async fn add(&self, uid: i64, out: Outbox) -> u64 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let first = {
            let mut c = self.conns.lock().unwrap();
            let entry = c.entry(uid).or_default();
            entry.insert(id, out);
            entry.len() == 1
        };
        if first {
            let (done, wait) = oneshot::channel();
            let _ = self.cmds.send(Cmd::Sub(uid, done));
            let _ = wait.await;
        }
        id
    }

    /// Returns how many sockets this user still has on this server.
    pub fn remove(&self, uid: i64, id: u64) -> usize {
        let mut c = self.conns.lock().unwrap();
        let left = match c.get_mut(&uid) {
            Some(m) => {
                m.remove(&id);
                m.len()
            }
            None => 0,
        };
        if left == 0 {
            c.remove(&uid);
            let _ = self.cmds.send(Cmd::Unsub(uid));
        }
        left
    }

    pub fn deliver_local(&self, uid: i64, payload: &str) {
        let c = self.conns.lock().unwrap();
        if let Some(socks) = c.get(&uid) {
            for out in socks.values() {
                if out.send(payload.to_string()).is_ok() {
                    self.delivered.fetch_add(1, Ordering::Relaxed);
                }
            }
        }
    }

    pub fn socket_count(&self) -> usize {
        self.conns.lock().unwrap().values().map(|m| m.len()).sum()
    }

    pub fn user_count(&self) -> usize {
        self.conns.lock().unwrap().len()
    }

    /// Close every socket (used on shutdown so clients reconnect elsewhere).
    pub fn close_all(&self, frame: &str) {
        let mut c = self.conns.lock().unwrap();
        for socks in c.values() {
            for out in socks.values() {
                let _ = out.send(frame.to_string());
            }
        }
        c.clear();
    }
}
