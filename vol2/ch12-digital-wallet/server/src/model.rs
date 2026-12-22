//! Máy trạng thái của một shard: thuần túy, không I/O.
//!
//! `decide` đọc trạng thái và một lệnh, trả về sự kiện sẽ ghi (hoặc lý do từ chối).
//! `apply` áp một sự kiện đã ghi vào trạng thái, không kiểm tra gì, không bao giờ lỗi.
//! Vì `apply` là hàm thuần, phát lại cùng dãy sự kiện luôn ra cùng trạng thái:
//! đó là nền của event sourcing.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
    Open { account: String, owner: String },
    Deposit { account: String, amount: i64, req_id: String },
    Withdraw { account: String, amount: i64, req_id: String },
    /// Bước 1 của chuyển tiền khác shard: trừ tiền ví nguồn.
    Debit { account: String, amount: i64, transfer_id: String },
    /// Bước 2: cộng tiền ví đích.
    Credit { account: String, amount: i64, transfer_id: String },
    /// Bù trừ: trả lại ví nguồn khi bước 2 bị từ chối.
    Refund { account: String, amount: i64, transfer_id: String },
    /// Chuyển tiền khi cả hai ví cùng shard: một sự kiện duy nhất.
    Move { from: String, to: String, amount: i64, transfer_id: String },
    SetFrozen { account: String, frozen: bool },
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    Opened { account: String, owner: String },
    Deposited { account: String, amount: i64, req_id: String },
    Withdrawn { account: String, amount: i64, req_id: String },
    Debited { account: String, amount: i64, transfer_id: String },
    Credited { account: String, amount: i64, transfer_id: String },
    Refunded { account: String, amount: i64, transfer_id: String },
    Moved { from: String, to: String, amount: i64, transfer_id: String },
    FrozenSet { account: String, frozen: bool },
}

impl Event {
    pub fn kind(&self) -> &'static str {
        match self {
            Event::Opened { .. } => "opened",
            Event::Deposited { .. } => "deposited",
            Event::Withdrawn { .. } => "withdrawn",
            Event::Debited { .. } => "debited",
            Event::Credited { .. } => "credited",
            Event::Refunded { .. } => "refunded",
            Event::Moved { .. } => "moved",
            Event::FrozenSet { .. } => "frozen_set",
        }
    }

    /// (ví, thay đổi số dư) mà sự kiện gây ra. Dùng cho bảng đọc và lịch sử.
    pub fn deltas(&self) -> Vec<(String, i64)> {
        match self {
            Event::Deposited { account, amount, .. }
            | Event::Credited { account, amount, .. }
            | Event::Refunded { account, amount, .. } => vec![(account.clone(), *amount)],
            Event::Withdrawn { account, amount, .. } | Event::Debited { account, amount, .. } => {
                vec![(account.clone(), -*amount)]
            }
            Event::Moved { from, to, amount, .. } => {
                vec![(from.clone(), -*amount), (to.clone(), *amount)]
            }
            Event::Opened { account, .. } | Event::FrozenSet { account, .. } => {
                vec![(account.clone(), 0)]
            }
        }
    }

    pub fn transfer_id(&self) -> Option<&str> {
        match self {
            Event::Debited { transfer_id, .. }
            | Event::Credited { transfer_id, .. }
            | Event::Refunded { transfer_id, .. }
            | Event::Moved { transfer_id, .. } => Some(transfer_id),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Account {
    pub owner: String,
    pub balance: i64,
    pub frozen: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct State {
    /// Số thứ tự của sự kiện cuối cùng đã áp.
    pub seq: i64,
    pub accounts: BTreeMap<String, Account>,
    /// Các bước đã làm, để lệnh gửi lại không làm hai lần: "dep:<req>", "debit:<id>"...
    pub done: BTreeSet<String>,
}

#[derive(Debug, PartialEq)]
pub enum Outcome {
    Applied(Event),
    /// Bước này đã làm rồi. Với người gọi, như là thành công.
    Duplicate,
    Rejected(String),
}

fn reject(why: &str) -> Outcome {
    Outcome::Rejected(why.to_string())
}

impl State {
    fn usable(&self, account: &str) -> Result<&Account, Outcome> {
        match self.accounts.get(account) {
            None => Err(reject("không có ví này")),
            Some(a) if a.frozen => Err(reject("ví đang bị khóa")),
            Some(a) => Ok(a),
        }
    }

    pub fn decide(&self, cmd: &Command) -> Outcome {
        let positive = |amount: i64| amount > 0;
        match cmd {
            Command::Open { account, owner } => {
                if self.accounts.contains_key(account) {
                    return Outcome::Duplicate;
                }
                if owner.trim().is_empty() {
                    return reject("thiếu tên chủ ví");
                }
                Outcome::Applied(Event::Opened { account: account.clone(), owner: owner.trim().to_string() })
            }
            Command::Deposit { account, amount, req_id } => {
                if self.done.contains(&format!("dep:{req_id}")) {
                    return Outcome::Duplicate;
                }
                if !positive(*amount) {
                    return reject("số tiền phải lớn hơn 0");
                }
                if let Err(o) = self.usable(account) {
                    return o;
                }
                Outcome::Applied(Event::Deposited { account: account.clone(), amount: *amount, req_id: req_id.clone() })
            }
            Command::Withdraw { account, amount, req_id } => {
                if self.done.contains(&format!("wd:{req_id}")) {
                    return Outcome::Duplicate;
                }
                if !positive(*amount) {
                    return reject("số tiền phải lớn hơn 0");
                }
                match self.usable(account) {
                    Err(o) => o,
                    Ok(a) if a.balance < *amount => reject("không đủ số dư"),
                    Ok(_) => Outcome::Applied(Event::Withdrawn {
                        account: account.clone(),
                        amount: *amount,
                        req_id: req_id.clone(),
                    }),
                }
            }
            Command::Debit { account, amount, transfer_id } => {
                if self.done.contains(&format!("debit:{transfer_id}")) {
                    return Outcome::Duplicate;
                }
                if !positive(*amount) {
                    return reject("số tiền phải lớn hơn 0");
                }
                match self.usable(account) {
                    Err(o) => o,
                    Ok(a) if a.balance < *amount => reject("không đủ số dư"),
                    Ok(_) => Outcome::Applied(Event::Debited {
                        account: account.clone(),
                        amount: *amount,
                        transfer_id: transfer_id.clone(),
                    }),
                }
            }
            Command::Credit { account, amount, transfer_id } => {
                if self.done.contains(&format!("credit:{transfer_id}")) {
                    return Outcome::Duplicate;
                }
                if !positive(*amount) {
                    return reject("số tiền phải lớn hơn 0");
                }
                if let Err(o) = self.usable(account) {
                    return o;
                }
                Outcome::Applied(Event::Credited { account: account.clone(), amount: *amount, transfer_id: transfer_id.clone() })
            }
            Command::Refund { account, amount, transfer_id } => {
                if self.done.contains(&format!("refund:{transfer_id}")) {
                    return Outcome::Duplicate;
                }
                // Chỉ hoàn được khoản đã trừ ở chính shard này. Ví bị khóa vẫn nhận hoàn:
                // bước bù trừ không được phép thất bại.
                if !self.done.contains(&format!("debit:{transfer_id}")) {
                    return reject("chưa từng trừ tiền cho lần chuyển này");
                }
                if !self.accounts.contains_key(account) {
                    return reject("không có ví này");
                }
                Outcome::Applied(Event::Refunded { account: account.clone(), amount: *amount, transfer_id: transfer_id.clone() })
            }
            Command::Move { from, to, amount, transfer_id } => {
                if self.done.contains(&format!("move:{transfer_id}")) {
                    return Outcome::Duplicate;
                }
                if !positive(*amount) {
                    return reject("số tiền phải lớn hơn 0");
                }
                if from == to {
                    return reject("ví nguồn và ví đích trùng nhau");
                }
                if let Err(o) = self.usable(to) {
                    return o;
                }
                match self.usable(from) {
                    Err(o) => o,
                    Ok(a) if a.balance < *amount => reject("không đủ số dư"),
                    Ok(_) => Outcome::Applied(Event::Moved {
                        from: from.clone(),
                        to: to.clone(),
                        amount: *amount,
                        transfer_id: transfer_id.clone(),
                    }),
                }
            }
            Command::SetFrozen { account, frozen } => match self.accounts.get(account) {
                None => reject("không có ví này"),
                Some(a) if a.frozen == *frozen => Outcome::Duplicate,
                Some(_) => Outcome::Applied(Event::FrozenSet { account: account.clone(), frozen: *frozen }),
            },
        }
    }

    pub fn apply(&mut self, ev: &Event) {
        self.seq += 1;
        match ev {
            Event::Opened { account, owner } => {
                self.accounts.insert(account.clone(), Account { owner: owner.clone(), balance: 0, frozen: false });
            }
            Event::Deposited { account, amount, req_id } => {
                self.add(account, *amount);
                self.done.insert(format!("dep:{req_id}"));
            }
            Event::Withdrawn { account, amount, req_id } => {
                self.add(account, -*amount);
                self.done.insert(format!("wd:{req_id}"));
            }
            Event::Debited { account, amount, transfer_id } => {
                self.add(account, -*amount);
                self.done.insert(format!("debit:{transfer_id}"));
            }
            Event::Credited { account, amount, transfer_id } => {
                self.add(account, *amount);
                self.done.insert(format!("credit:{transfer_id}"));
            }
            Event::Refunded { account, amount, transfer_id } => {
                self.add(account, *amount);
                self.done.insert(format!("refund:{transfer_id}"));
            }
            Event::Moved { from, to, amount, transfer_id } => {
                self.add(from, -*amount);
                self.add(to, *amount);
                self.done.insert(format!("move:{transfer_id}"));
            }
            Event::FrozenSet { account, frozen } => {
                if let Some(a) = self.accounts.get_mut(account) {
                    a.frozen = *frozen;
                }
            }
        }
    }

    fn add(&mut self, account: &str, delta: i64) {
        if let Some(a) = self.accounts.get_mut(account) {
            a.balance += delta;
        }
    }

    pub fn total(&self) -> i64 {
        self.accounts.values().map(|a| a.balance).sum()
    }

    /// Dấu vân tay của trạng thái, để so trạng thái đang chạy với trạng thái dựng lại.
    pub fn digest(&self) -> String {
        format!("{:016x}", fnv1a(serde_json::to_string(self).unwrap_or_default().as_bytes()))
    }
}

pub fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// Ví thuộc shard nào: băm id ví, lấy dư. Cả gateway và shard dùng chung hàm này.
pub fn shard_of(account: &str, shards: usize) -> usize {
    (fnv1a(account.as_bytes()) % shards as u64) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(s: &mut State, c: Command) -> Outcome {
        let o = s.decide(&c);
        if let Outcome::Applied(e) = &o {
            s.apply(e);
        }
        o
    }

    fn opened(names: &[&str]) -> State {
        let mut s = State::default();
        for n in names {
            run(&mut s, Command::Open { account: n.to_string(), owner: n.to_uppercase() });
            run(&mut s, Command::Deposit { account: n.to_string(), amount: 100, req_id: format!("seed-{n}") });
        }
        s
    }

    #[test]
    fn duplicate_steps_do_nothing() {
        let mut s = opened(&["a"]);
        let d = Command::Debit { account: "a".into(), amount: 30, transfer_id: "t1".into() };
        assert!(matches!(run(&mut s, d.clone()), Outcome::Applied(_)));
        assert_eq!(run(&mut s, d), Outcome::Duplicate);
        assert_eq!(s.accounts["a"].balance, 70);
        let dep = Command::Deposit { account: "a".into(), amount: 5, req_id: "seed-a".into() };
        assert_eq!(run(&mut s, dep), Outcome::Duplicate);
    }

    #[test]
    fn rejects_overdraft_and_frozen() {
        let mut s = opened(&["a", "b"]);
        let big = Command::Debit { account: "a".into(), amount: 101, transfer_id: "t".into() };
        assert_eq!(run(&mut s, big), Outcome::Rejected("không đủ số dư".into()));
        run(&mut s, Command::SetFrozen { account: "b".into(), frozen: true });
        let c = Command::Credit { account: "b".into(), amount: 1, transfer_id: "t".into() };
        assert_eq!(run(&mut s, c), Outcome::Rejected("ví đang bị khóa".into()));
    }

    #[test]
    fn refund_needs_debit_and_works_on_frozen() {
        let mut s = opened(&["a"]);
        let r = Command::Refund { account: "a".into(), amount: 10, transfer_id: "t".into() };
        assert!(matches!(run(&mut s, r.clone()), Outcome::Rejected(_)));
        run(&mut s, Command::Debit { account: "a".into(), amount: 10, transfer_id: "t".into() });
        run(&mut s, Command::SetFrozen { account: "a".into(), frozen: true });
        assert!(matches!(run(&mut s, r.clone()), Outcome::Applied(_)));
        assert_eq!(run(&mut s, r), Outcome::Duplicate);
        assert_eq!(s.accounts["a"].balance, 100);
    }

    #[test]
    fn replay_rebuilds_same_state() {
        let mut live = opened(&["a", "b", "c"]);
        let mut log = Vec::new();
        for i in 0..200 {
            let from = ["a", "b", "c"][i % 3];
            let to = ["a", "b", "c"][(i + 1) % 3];
            let c = Command::Move { from: from.into(), to: to.into(), amount: (i as i64 % 40) + 1, transfer_id: format!("m{i}") };
            if let Outcome::Applied(e) = live.decide(&c) {
                live.apply(&e);
                log.push(e);
            }
        }
        // Dựng lại từ trạng thái sau khi mở ví (giả lập bản chụp) cộng phần đuôi.
        let mut rebuilt = opened(&["a", "b", "c"]);
        for e in &log {
            rebuilt.apply(e);
        }
        assert_eq!(rebuilt, live);
        assert_eq!(rebuilt.digest(), live.digest());
        assert_eq!(live.total(), 300);
    }

    #[test]
    fn shard_routing_is_stable_and_spread() {
        let mut counts = [0usize; 3];
        for i in 0..3000 {
            counts[shard_of(&format!("TG-{i:06}"), 3)] += 1;
        }
        assert!(counts.iter().all(|c| *c > 800), "{counts:?}");
        assert_eq!(shard_of("TG-000042", 3), shard_of("TG-000042", 3));
    }
}
