//! Event-time tumbling windows with de-duplication, a watermark and a simple
//! invalid-traffic rule. No I/O here, so every rule can be unit-tested.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Click {
    pub click_id: String,
    pub ad_id: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub ip: String,
    #[serde(default)]
    pub country: String,
    pub ts: i64,
    #[serde(default)]
    pub recv: i64,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct Window {
    /// click_ids already counted in this window (the de-duplication set)
    pub seen: HashSet<String>,
    /// "ad|country|ip" -> distinct clicks
    pub per: HashMap<String, u64>,
    pub events: u64,
    pub dups: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    pub minute: i64,
    pub ad_id: String,
    pub country: String,
    pub valid: i64,
    pub invalid: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Closed {
    pub minute: i64,
    pub rows: Vec<Row>,
    pub events: i64,
    pub dups: i64,
    pub invalid: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct Rules {
    pub window_ms: i64,
    pub lateness_ms: i64,
    /// more than this many clicks from one IP on one ad in one window = invalid
    pub bot_threshold: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct State {
    pub windows: BTreeMap<i64, Window>,
    /// highest event time seen, minus allowed lateness
    pub watermark: i64,
    pub max_event_ts: i64,
}

pub enum Outcome {
    Counted,
    Duplicate,
    /// the click's window had already been closed and written
    Late(i64),
}

impl State {
    pub fn start(&self, ts: i64, r: &Rules) -> i64 {
        ts.div_euclid(r.window_ms) * r.window_ms
    }

    pub fn add(&mut self, c: &Click, r: &Rules) -> Outcome {
        let start = self.start(c.ts, r);
        if c.ts > self.max_event_ts {
            self.max_event_ts = c.ts;
            self.watermark = self.watermark.max(c.ts - r.lateness_ms);
        }
        if start + r.window_ms <= self.watermark && !self.windows.contains_key(&start) {
            return Outcome::Late(start);
        }
        let w = self.windows.entry(start).or_default();
        w.events += 1;
        if !w.seen.insert(c.click_id.clone()) {
            w.dups += 1;
            return Outcome::Duplicate;
        }
        *w.per.entry(format!("{}|{}|{}", c.ad_id, c.country, c.ip)).or_default() += 1;
        Outcome::Counted
    }

    /// A partition with no traffic still has to close its windows, so the
    /// watermark may also move with the wall clock while the input is idle.
    pub fn idle_advance(&mut self, to: i64) {
        self.watermark = self.watermark.max(to);
    }

    /// Remove and summarise every window whose end the watermark has passed.
    pub fn close_ready(&mut self, r: &Rules) -> Vec<Closed> {
        let ready: Vec<i64> = self
            .windows
            .keys()
            .copied()
            .filter(|s| s + r.window_ms <= self.watermark)
            .collect();
        ready
            .into_iter()
            .map(|s| summarise(s, self.windows.remove(&s).unwrap(), r))
            .collect()
    }
}

pub fn summarise(minute: i64, w: Window, r: &Rules) -> Closed {
    // total per (ad, ip) across countries decides whether the IP is a bot for that ad
    let mut per_ad_ip: HashMap<(String, String), u64> = HashMap::new();
    for (k, n) in &w.per {
        let mut it = k.splitn(3, '|');
        let (ad, _c, ip) = (it.next().unwrap(), it.next().unwrap(), it.next().unwrap());
        *per_ad_ip.entry((ad.to_string(), ip.to_string())).or_default() += n;
    }
    let mut agg: BTreeMap<(String, String), (i64, i64)> = BTreeMap::new();
    let mut invalid = 0i64;
    for (k, n) in &w.per {
        let mut it = k.splitn(3, '|');
        let (ad, country, ip) = (it.next().unwrap(), it.next().unwrap(), it.next().unwrap());
        let e = agg.entry((ad.to_string(), country.to_string())).or_default();
        if per_ad_ip[&(ad.to_string(), ip.to_string())] > r.bot_threshold {
            e.1 += *n as i64;
            invalid += *n as i64;
        } else {
            e.0 += *n as i64;
        }
    }
    Closed {
        minute,
        rows: agg
            .into_iter()
            .map(|((ad_id, country), (valid, inv))| Row { minute, ad_id, country, valid, invalid: inv })
            .collect(),
        events: w.events as i64,
        dups: w.dups as i64,
        invalid,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const R: Rules = Rules { window_ms: 60_000, lateness_ms: 20_000, bot_threshold: 3 };

    fn c(id: &str, ad: &str, ip: &str, ts: i64) -> Click {
        Click { click_id: id.into(), ad_id: ad.into(), user_id: "u".into(), ip: ip.into(), country: "VN".into(), ts, recv: ts }
    }

    #[test]
    fn counts_and_dedups_within_a_minute() {
        let mut s = State::default();
        s.add(&c("a", "ad1", "1", 1_000), &R);
        s.add(&c("b", "ad1", "2", 2_000), &R);
        assert!(matches!(s.add(&c("a", "ad1", "1", 1_000), &R), Outcome::Duplicate));
        s.add(&c("x", "ad1", "1", 90_000), &R); // watermark 70s: minute 0 closes
        let out = s.close_ready(&R);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].rows, vec![Row { minute: 0, ad_id: "ad1".into(), country: "VN".into(), valid: 2, invalid: 0 }]);
        assert_eq!((out[0].events, out[0].dups), (3, 1));
    }

    #[test]
    fn waits_for_allowed_lateness_then_rejects() {
        let mut s = State::default();
        s.add(&c("a", "ad1", "1", 50_000), &R);
        s.add(&c("b", "ad1", "1", 75_000), &R); // watermark 55s: minute 0 still open
        assert!(s.close_ready(&R).is_empty());
        assert!(matches!(s.add(&c("late-ok", "ad1", "2", 10_000), &R), Outcome::Counted));
        s.add(&c("c", "ad1", "1", 81_000), &R); // watermark 61s: closes minute 0
        assert_eq!(s.close_ready(&R)[0].rows[0].valid, 2);
        assert!(matches!(s.add(&c("too-late", "ad1", "3", 20_000), &R), Outcome::Late(0)));
    }

    #[test]
    fn one_ip_hammering_one_ad_is_invalid() {
        let mut s = State::default();
        for i in 0..5 {
            s.add(&c(&format!("bot{i}"), "ad1", "6.6.6.6", 1_000 + i), &R);
        }
        s.add(&c("human", "ad1", "1.1.1.1", 2_000), &R);
        s.add(&c("other-ad", "ad2", "6.6.6.6", 3_000), &R); // same IP, other ad: still fine
        s.idle_advance(100_000);
        let out = s.close_ready(&R).remove(0);
        let ad1 = out.rows.iter().find(|r| r.ad_id == "ad1").unwrap();
        let ad2 = out.rows.iter().find(|r| r.ad_id == "ad2").unwrap();
        assert_eq!((ad1.valid, ad1.invalid, ad2.valid), (1, 5, 1));
        assert_eq!(out.invalid, 5);
    }

    #[test]
    fn snapshot_round_trip_keeps_dedup_state() {
        let mut s = State::default();
        s.add(&c("a", "ad1", "1", 1_000), &R);
        let json = serde_json::to_string(&s).unwrap();
        let mut back: State = serde_json::from_str(&json).unwrap();
        assert!(matches!(back.add(&c("a", "ad1", "1", 1_000), &R), Outcome::Duplicate));
        assert_eq!(back.watermark, s.watermark);
    }
}
