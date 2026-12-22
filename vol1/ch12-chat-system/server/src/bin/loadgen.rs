//! Test client for the chat servers.
//!
//!   loadgen check [BASE]                 end-to-end checks (used by the smoke test)
//!   loadgen load  [BASE] [clients] [senders] [messages_each]
//!
//! BASE is the nginx address, e.g. http://localhost:3000. It routes /api to any
//! server and /ws/<server> to that one server.
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio::sync::Mutex;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

#[derive(Clone)]
struct Http {
    base: String,
}

impl Http {
    /// Tiny HTTP/1.1 client over a plain TCP socket, enough for JSON calls.
    async fn call(&self, method: &str, path: &str, body: Option<Value>, token: Option<&str>) -> Value {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let host = self.base.trim_start_matches("http://").trim_end_matches('/').to_string();
        let mut s = TcpStream::connect(&host).await.expect("connect to BASE");
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let auth = token.map(|t| format!("authorization: Bearer {t}\r\n")).unwrap_or_default();
        let req = format!(
            "{method} {path} HTTP/1.1\r\nhost: {host}\r\nconnection: close\r\ncontent-type: application/json\r\n{auth}content-length: {}\r\n\r\n{body}",
            body.len()
        );
        let mut buf = Vec::new();
        if s.write_all(req.as_bytes()).await.is_err() || s.read_to_end(&mut buf).await.is_err() {
            return json!({ "error": "connection reset" });
        }
        let text = String::from_utf8_lossy(&buf);
        let (head, rest) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        let rest = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") { dechunk(rest) } else { rest.to_string() };
        serde_json::from_str(&rest).unwrap_or(json!({ "raw": rest, "status": head.lines().next().unwrap_or("") }))
    }
    async fn login(&self, uid: i64) -> String {
        // a burst of hundreds of short HTTP calls can hit a proxy limit; retry a few times
        for attempt in 0..5 {
            let r = self.call("POST", "/api/login", Some(json!({ "user_id": uid })), None).await;
            if let Some(t) = r["token"].as_str() {
                return t.to_string();
            }
            tokio::time::sleep(Duration::from_millis(100 * (attempt + 1))).await;
        }
        panic!("login failed for user {uid}")
    }
    async fn open(&self, token: &str, server: Option<&str>) -> (Ws, String) {
        let server = match server {
            Some(s) => s.to_string(),
            None => {
                let mut found = None;
                for attempt in 0..5 {
                    if let Some(s) = self.call("GET", "/api/connect", None, None).await["server"].as_str() {
                        found = Some(s.to_string());
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(100 * (attempt + 1))).await;
                }
                found.expect("discovery")
            }
        };
        let url = format!("ws://{}/ws/{server}?token={token}", self.base.trim_start_matches("http://").trim_end_matches('/'));
        let (ws, _) = connect_async(url).await.expect("websocket");
        (ws, server)
    }
}

fn dechunk(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some((size, tail)) = rest.split_once("\r\n") {
        let n = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
        if n == 0 || tail.len() < n {
            break;
        }
        out.push_str(&tail[..n]);
        rest = tail[n..].trim_start_matches("\r\n");
    }
    out
}

async fn send(ws: &mut Ws, v: Value) {
    ws.send(Message::Text(v.to_string().into())).await.unwrap();
}

/// Next server message whose type is `t`, skipping others, or None after `ms`.
async fn expect(ws: &mut Ws, t: &str, ms: u64) -> Option<Value> {
    let deadline = Instant::now() + Duration::from_millis(ms);
    loop {
        let left = deadline.checked_duration_since(Instant::now())?;
        match tokio::time::timeout(left, ws.next()).await {
            Ok(Some(Ok(Message::Text(txt)))) => {
                let v: Value = serde_json::from_str(&txt).unwrap();
                if v["t"] == t {
                    return Some(v);
                }
            }
            Ok(Some(Ok(_))) => continue,
            _ => return None,
        }
    }
}

struct Report {
    pass: u32,
    fail: u32,
}
impl Report {
    fn check(&mut self, ok: bool, what: &str) {
        if ok {
            self.pass += 1;
            println!("  ✅ {what}");
        } else {
            self.fail += 1;
            println!("  ❌ {what}");
        }
    }
}

async fn check(http: Http) -> bool {
    let mut rep = Report { pass: 0, fail: 0 };
    let stats = http.call("GET", "/api/stats", None, None).await;
    let servers: Vec<String> = stats["servers"].as_array().unwrap().iter()
        .filter(|s| s["alive"] == true).map(|s| s["id"].as_str().unwrap().to_string()).collect();
    rep.check(servers.len() >= 2, &format!("{} chat server đang chạy: {:?}", servers.len(), servers));
    let s2 = servers.get(1).cloned().unwrap_or_else(|| servers[0].clone());
    let (ta, tb) = (http.login(1).await, http.login(2).await);

    println!("— An và Bình nối vào hai server khác nhau");
    let (mut a, sa) = http.open(&ta, Some(&servers[0])).await;
    let (mut b, sb) = http.open(&tb, Some(&s2)).await;
    let ha = expect(&mut a, "hello", 2000).await;
    let hb = expect(&mut b, "hello", 2000).await;
    rep.check(ha.is_some() && hb.is_some(), &format!("An ở {sa}, Bình ở {sb}"));

    println!("— Gửi tin, nhận xác nhận, người kia nhận được");
    let cid = format!("chk-{}", now_ms());
    let t0 = Instant::now();
    send(&mut a, json!({"t":"send","conv":1,"cid":cid,"text":"chào Bình"})).await;
    let ack = expect(&mut a, "ack", 3000).await;
    let got = expect(&mut b, "msg", 3000).await;
    rep.check(ack.as_ref().is_some_and(|v| v["duplicate"] == false), &format!("An nhận ack, seq {}", ack.as_ref().map(|v| v["seq"].clone()).unwrap_or(Value::Null)));
    rep.check(got.as_ref().is_some_and(|v| v["text"] == "chào Bình"), &format!("Bình nhận tin qua server khác sau {} ms", t0.elapsed().as_millis()));
    let seq = ack.map(|v| v["seq"].as_i64().unwrap()).unwrap_or(0);

    println!("— Gửi lại đúng tin đó (mất mạng trước khi nhận ack)");
    send(&mut a, json!({"t":"send","conv":1,"cid":cid,"text":"chào Bình"})).await;
    let dup = expect(&mut a, "ack", 3000).await;
    let again = expect(&mut b, "msg", 800).await;
    rep.check(dup.as_ref().is_some_and(|v| v["duplicate"] == true && v["seq"].as_i64() == Some(seq)), "server nhận ra tin trùng, trả lại seq cũ");
    rep.check(again.is_none(), "Bình không nhận tin lần hai");

    println!("— Đang gõ và đã xem");
    send(&mut b, json!({"t":"typing","conv":1})).await;
    rep.check(expect(&mut a, "typing", 2000).await.is_some_and(|v| v["uid"] == 2), "An thấy Bình đang gõ");
    send(&mut b, json!({"t":"read","conv":1,"seq":seq})).await;
    rep.check(expect(&mut a, "read", 2000).await.is_some_and(|v| v["uid"] == 2 && v["seq"].as_i64() == Some(seq)), "An thấy Bình đã xem");

    println!("— Nhóm 4 người: một tin tới mọi thành viên đang online");
    let (tc, td) = (http.login(3).await, http.login(4).await);
    let (mut c, _) = http.open(&tc, None).await;
    let (mut d, _) = http.open(&td, None).await;
    expect(&mut c, "hello", 2000).await;
    expect(&mut d, "hello", 2000).await;
    send(&mut c, json!({"t":"send","conv":2,"cid":format!("g-{}", now_ms()),"text":"họp lúc 3 giờ nhé"})).await;
    let mut n = 0;
    for ws in [&mut a, &mut b, &mut d] {
        if expect(ws, "msg", 3000).await.is_some_and(|v| v["conv"] == 2) {
            n += 1;
        }
    }
    rep.check(n == 3, &format!("{n}/3 thành viên khác nhận được"));

    println!("— Bình rời đi: An thấy offline; An gửi khi Bình offline; Bình quay lại lấy tin thiếu");
    drop(b);
    let off = expect(&mut a, "presence", 3000).await;
    rep.check(off.as_ref().is_some_and(|v| v["uid"] == 2 && v["online"] == false), "An thấy Bình offline");
    send(&mut a, json!({"t":"send","conv":1,"cid":format!("off-{}", now_ms()),"text":"lúc bạn vắng"})).await;
    let ack2 = expect(&mut a, "ack", 3000).await;
    let (mut b2, _) = http.open(&tb, None).await;
    expect(&mut b2, "hello", 2000).await;
    let on = expect(&mut a, "presence", 3000).await;
    rep.check(on.as_ref().is_some_and(|v| v["uid"] == 2 && v["online"] == true), "An thấy Bình online lại");
    let missed = http.call("GET", &format!("/api/messages?conv=1&after={seq}"), None, Some(&tb)).await;
    let texts: Vec<String> = missed.as_array().map(|a| a.iter().map(|m| m["text"].as_str().unwrap_or("").to_string()).collect()).unwrap_or_default();
    rep.check(texts == vec!["lúc bạn vắng".to_string()] && ack2.is_some(), &format!("Bình lấy được tin thiếu sau seq {seq}: {texts:?}"));

    println!("— Không phải thành viên thì không gửi được, không đọc được");
    let (tm, _) = (http.login(5).await, ());
    let (mut m, _) = http.open(&tm, None).await;
    expect(&mut m, "hello", 2000).await;
    send(&mut m, json!({"t":"send","conv":1,"cid":"x","text":"chen vào"})).await;
    rep.check(expect(&mut m, "error", 2000).await.is_some(), "Mai gửi vào cuộc trò chuyện An–Bình: bị từ chối");
    let forbidden = http.call("GET", "/api/messages?conv=1", None, Some(&tm)).await;
    rep.check(forbidden.get("raw").is_some(), "Mai đọc lịch sử An–Bình: bị từ chối");

    let _ = (c, d, b2);
    println!("\nKết quả: {} đạt, {} lỗi", rep.pass, rep.fail);
    rep.fail == 0
}

async fn load(http: Http, clients: i64, senders: i64, each: i64) {
    let stats = http.call("GET", "/api/stats", None, None).await;
    let base = stats["load_base"].as_i64().unwrap();
    let conv = stats["load_conv"].as_i64().unwrap();
    let max = stats["load_users"].as_i64().unwrap();
    let clients = clients.min(max);
    let senders = senders.min(clients);
    println!("{clients} kết nối, {senders} người gửi × {each} tin vào phòng {conv} ({clients} thành viên online)");
    let http = Arc::new(http);
    let lat = Arc::new(Mutex::new(Vec::<i64>::new()));
    let per_server = Arc::new(Mutex::new(HashMap::<String, i64>::new()));
    let mut readers = Vec::new();
    let mut writers = Vec::new();
    let t_connect = Instant::now();
    let (go_tx, go_rx) = tokio::sync::watch::channel(false);
    for i in 1..=clients {
        let token = http.login(base + i).await;
        let (ws, server) = http.open(&token, None).await;
        *per_server.lock().await.entry(server).or_default() += 1;
        let (mut tx, mut rx) = ws.split();
        let lat = lat.clone();
        readers.push(tokio::spawn(async move {
            let mut got = 0i64;
            while let Ok(Some(Ok(Message::Text(t)))) = tokio::time::timeout(Duration::from_secs(5), rx.next()).await {
                let v: Value = serde_json::from_str(&t).unwrap();
                if v["t"] == "msg" {
                    if let Some(sent) = v["text"].as_str().and_then(|s| s.strip_prefix("t=")).and_then(|s| s.parse::<i64>().ok()) {
                        lat.lock().await.push(now_ms() - sent);
                    }
                    got += 1;
                }
            }
            got
        }));
        if i <= senders {
            let mut go = go_rx.clone();
            writers.push(tokio::spawn(async move {
                // start only when every client is connected, so all of them can receive everything
                let _ = go.wait_for(|v| *v).await;
                for k in 0..each {
                    let text = format!("t={}", now_ms());
                    let _ = tx.send(Message::Text(json!({"t":"send","conv":conv,"cid":format!("l{i}-{k}-{}", now_ms()),"text":text}).to_string().into())).await;
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
                tx
            }));
        } else {
            writers.push(tokio::spawn(async move { tx }));
        }
    }
    println!("mở xong {clients} kết nối trong {} ms; phân bổ: {:?}", t_connect.elapsed().as_millis(), per_server.lock().await);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let _ = go_tx.send(true);
    let mut keep = Vec::new();
    for w in writers {
        keep.push(w.await.unwrap());
    }
    let mut delivered = 0;
    for r in readers {
        delivered += r.await.unwrap();
    }
    let mut l = lat.lock().await.clone();
    l.sort();
    let p = |q: f64| l.get(((l.len() as f64 - 1.0) * q).round() as usize).copied().unwrap_or(0);
    let expected = senders * each * clients;
    println!("đã giao {delivered}/{expected} tin; độ trễ gửi→nhận p50 {} ms, p95 {} ms, p99 {} ms, max {} ms",
             p(0.5), p(0.95), p(0.99), l.last().copied().unwrap_or(0));
    drop(keep);
}

/// Connect `clients` load users, then wait. When a server shuts down (close code
/// 1012) each affected client asks discovery again and reconnects. Once a
/// reconnect has happened, one client sends a marker message and we count how
/// many clients got it.
async fn failover(http: Http, clients: i64, wait_secs: u64) -> bool {
    use std::sync::atomic::{AtomicI64, Ordering};
    let reconnects = Arc::new(AtomicI64::new(0));
    let got = Arc::new(AtomicI64::new(0));
    let first = Arc::new(Mutex::new(std::collections::BTreeMap::<String, i64>::new()));
    let after = Arc::new(Mutex::new(std::collections::BTreeMap::<String, i64>::new()));
    let (go_tx, go_rx) = tokio::sync::watch::channel(String::new());
    let mut tasks = Vec::new();
    for i in 1..=clients {
        let http = http.clone();
        let (reconnects, got, first, after) = (reconnects.clone(), got.clone(), first.clone(), after.clone());
        let mut go = go_rx.clone();
        tasks.push(tokio::spawn(async move {
            let uid = 1000 + i;
            let token = http.login(uid).await;
            let (mut ws, server) = http.open(&token, None).await;
            *first.lock().await.entry(server.clone()).or_default() += 1;
            let mut current = server;
            loop {
                tokio::select! {
                    msg = ws.next() => match msg {
                        Some(Ok(Message::Text(txt))) => {
                            let v: Value = serde_json::from_str(&txt).unwrap_or_default();
                            if v["t"] == "msg" && v["text"].as_str().is_some_and(|t| t.starts_with("failover-")) {
                                got.fetch_add(1, Ordering::SeqCst);
                                return;
                            }
                        }
                        Some(Ok(_)) => {}
                        _ => {
                            // closed: the server went away, ask discovery for another one
                            reconnects.fetch_add(1, Ordering::SeqCst);
                            tokio::time::sleep(Duration::from_millis(200 + (i as u64 % 10) * 50)).await;
                            let (w, s) = http.open(&token, None).await;
                            ws = w;
                            current = s;
                        }
                    },
                    _ = go.changed() => {
                        *after.lock().await.entry(current.clone()).or_default() += 1;
                        if i == 1 {
                            let marker = go.borrow().clone();
                            send(&mut ws, json!({ "t": "send", "conv": 100, "cid": marker, "text": marker })).await;
                        }
                    }
                }
            }
        }));
    }
    tokio::time::sleep(Duration::from_millis(1500)).await;
    println!("đã nối {clients} client; phân bổ: {:?}", first.lock().await);
    println!("SẴN SÀNG: hãy dừng một server (SIGTERM). Chờ tối đa {wait_secs}s...");
    let deadline = Instant::now() + Duration::from_secs(wait_secs);
    while reconnects.load(Ordering::SeqCst) == 0 && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let started = Instant::now();
    let mut last = -1;
    loop {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let n = reconnects.load(Ordering::SeqCst);
        if n == last || started.elapsed() > Duration::from_secs(15) {
            break;
        }
        last = n;
    }
    let n = reconnects.load(Ordering::SeqCst);
    println!("{n} client đã nối lại sau {} ms", started.elapsed().as_millis());
    tokio::time::sleep(Duration::from_millis(800)).await;
    let _ = go_tx.send(format!("failover-{}", now_ms()));
    tokio::time::sleep(Duration::from_secs(3)).await;
    println!("phân bổ sau khi nối lại: {:?}", after.lock().await);
    let g = got.load(Ordering::SeqCst);
    println!("tin kiểm tra tới {g}/{clients} client");
    for t in tasks {
        t.abort();
    }
    n > 0 && g == clients
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mode = args.get(1).map(String::as_str).unwrap_or("check");
    let base = args.get(2).cloned().or_else(|| std::env::var("BASE").ok()).unwrap_or_else(|| "http://localhost:3000".into());
    let http = Http { base };
    match mode {
        "check" => {
            if !check(http).await {
                std::process::exit(1);
            }
        }
        "load" => {
            let n = |i: usize, d: i64| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            load(http, n(3, 200), n(4, 10), n(5, 20)).await;
        }
        "failover" => {
            let n = |i: usize, d: i64| args.get(i).and_then(|s| s.parse().ok()).unwrap_or(d);
            if !failover(http, n(3, 100), n(4, 30) as u64).await {
                std::process::exit(1);
            }
        }
        _ => eprintln!("usage: loadgen check|load|failover [BASE] [clients] [senders|wait_secs] [messages_each]"),
    }
}
