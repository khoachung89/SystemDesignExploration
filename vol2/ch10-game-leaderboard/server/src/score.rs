//! How a player's place is encoded in one sorted-set score.
//!
//! Two players on the same points are ordered by who got there first. Redis
//! sorts by a single double, so the score packs both: the points in the high
//! digits and "how early in the month" in the low ones, in tenths of a
//! second. A double holds integers exactly up to 2^53 (about 9e15); a month
//! has at most 26,784,000 tenths of a second, so with 10^8 for the time part
//! points can go up to about 90 million.

use chrono::{Datelike, NaiveDate, TimeZone, Utc};

pub const TIME_SPAN: i64 = 100_000_000;

pub fn month_now() -> String {
    Utc::now().format("%Y-%m").to_string()
}

pub fn valid_month(m: &str) -> bool {
    m.len() == 7 && NaiveDate::parse_from_str(&format!("{m}-01"), "%Y-%m-%d").is_ok()
}

/// Unix seconds at the start of a month written "YYYY-MM".
pub fn month_start(m: &str) -> i64 {
    let d = NaiveDate::parse_from_str(&format!("{m}-01"), "%Y-%m-%d").expect("valid month");
    Utc.with_ymd_and_hms(d.year(), d.month(), 1, 0, 0, 0).unwrap().timestamp()
}

/// Tenths of a second since the month began, for a time in milliseconds.
pub fn ticks_into(month: &str, at_ms: i64) -> i64 {
    ((at_ms - month_start(month) * 1000) / 100).clamp(0, TIME_SPAN - 1)
}

pub fn encode(points: i64, at_ms: i64, month: &str) -> f64 {
    (points * TIME_SPAN + (TIME_SPAN - 1 - ticks_into(month, at_ms))) as f64
}

pub fn points_of(score: f64) -> i64 {
    (score as i64).div_euclid(TIME_SPAN)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn more_points_always_wins() {
        let m = "2026-12";
        let start = month_start(m);
        // 1 point more at the very end of the month beats fewer points at the start.
        assert!(encode(11, (start + 2_678_399) * 1000, m) > encode(10, start * 1000, m));
    }

    #[test]
    fn earlier_wins_a_tie() {
        let m = "2026-02";
        let start = month_start(m);
        assert!(encode(500, start * 1000 + 10_000, m) > encode(500, start * 1000 + 10_100, m));
    }

    #[test]
    fn points_round_trip_and_stay_exact() {
        let m = "2026-12";
        for p in [0, 1, 999, 123_456, 89_999_999] {
            let s = encode(p, (month_start(m) + 2_678_399) * 1000 + 999, m);
            assert_eq!(points_of(s), p);
            assert_eq!(s as i64 as f64, s, "score must be an exact integer");
        }
    }

    #[test]
    fn months() {
        assert!(valid_month("2026-12"));
        assert!(!valid_month("2026-13"));
        assert!(!valid_month("26-1"));
        assert_eq!(month_start("2026-01"), 1_767_225_600);
    }
}
