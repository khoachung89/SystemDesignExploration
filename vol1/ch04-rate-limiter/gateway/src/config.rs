use std::{collections::HashMap, net::IpAddr, path::Path};

use serde::{Deserialize, Serialize};

use crate::algorithms::{Algorithm, Params};

/// What to do when Redis cannot be reached.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OnRedisError {
    /// Let traffic through unlimited (protects availability, risks overload).
    #[default]
    Allow,
    /// Reject with 503 (protects the backend, but the limiter becomes an outage).
    Deny,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Rule {
    pub name: String,
    /// The first rule whose prefix matches the request path wins.
    pub path_prefix: String,
    pub algorithm: Algorithm,
    #[serde(flatten)]
    pub params: Params,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Plan {
    /// Multiplies the rule's limit (and rate) for callers on this plan.
    pub multiplier: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Config {
    #[serde(default)]
    pub on_redis_error: OnRedisError,
    /// Only trust X-Forwarded-For when the direct peer is in one of these
    /// networks (our own proxy), e.g. "10.0.0.0/8" or "10.0.0.1".
    /// Anyone else could put any IP in that header.
    #[serde(default)]
    pub trusted_proxies: Vec<String>,
    /// Plan used for requests without a known API key.
    pub anonymous_plan: String,
    pub plans: HashMap<String, Plan>,
    /// API key -> plan name. Demo keys only; real keys belong in a secret store.
    #[serde(default)]
    pub api_keys: HashMap<String, String>,
    pub rules: Vec<Rule>,
}

/// Who a request counts against, and the effective limits for it.
#[derive(Debug, Clone)]
pub struct Match<'a> {
    pub rule: &'a Rule,
    pub plan: String,
    /// Counter key, e.g. `fixed:key:demo-pro` or `fixed:ip:10.0.0.7`.
    pub key: String,
    pub params: Params,
}

impl Config {
    pub fn from_toml(text: &str) -> Result<Self, String> {
        let c: Config = toml::from_str(text).map_err(|e| e.to_string())?;
        c.validate()?;
        Ok(c)
    }

    pub fn load(path: &Path) -> Result<Self, String> {
        let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
        Self::from_toml(&text)
    }

    fn validate(&self) -> Result<(), String> {
        if !self.plans.contains_key(&self.anonymous_plan) {
            return Err(format!("anonymous_plan '{}' is not in [plans]", self.anonymous_plan));
        }
        for (k, plan) in &self.api_keys {
            if !self.plans.contains_key(plan) {
                return Err(format!("api key '{k}' uses unknown plan '{plan}'"));
            }
        }
        for net in &self.trusted_proxies {
            parse_network(net).ok_or_else(|| format!("trusted_proxies: '{net}' is not an IP or CIDR"))?;
        }
        for r in &self.rules {
            if r.params.limit == 0 {
                return Err(format!("rule '{}': limit must be > 0", r.name));
            }
            let windowed = matches!(
                r.algorithm,
                Algorithm::FixedWindow | Algorithm::SlidingLog | Algorithm::SlidingCounter
            );
            if windowed && r.params.window_ms == 0 {
                return Err(format!("rule '{}': {} needs window_ms", r.name, r.algorithm.name()));
            }
            if !windowed && r.params.rate_per_sec <= 0.0 {
                return Err(format!("rule '{}': {} needs rate_per_sec", r.name, r.algorithm.name()));
            }
        }
        Ok(())
    }

    /// Client IP: the peer address, or the left-most X-Forwarded-For entry
    /// when the peer is a trusted proxy.
    pub fn client_ip(&self, peer: IpAddr, forwarded_for: Option<&str>) -> IpAddr {
        if self.trusted_proxies.iter().any(|net| in_network(peer, net))
            && let Some(first) = forwarded_for.and_then(|v| v.split(',').next())
            && let Ok(ip) = first.trim().parse()
        {
            return ip;
        }
        peer
    }

    pub fn resolve(&self, path: &str, api_key: Option<&str>, ip: IpAddr) -> Option<Match<'_>> {
        let rule = self.rules.iter().find(|r| path.starts_with(&r.path_prefix))?;
        let (plan, who) = match api_key.and_then(|k| self.api_keys.get(k).map(|p| (k, p))) {
            Some((k, p)) => (p.clone(), format!("key:{k}")),
            // An unknown key is treated like no key, so made-up keys don't get their own counters.
            None => (self.anonymous_plan.clone(), format!("ip:{ip}")),
        };
        let m = self.plans[&plan].multiplier;
        let params = Params {
            limit: ((rule.params.limit as f64) * m).round().max(1.0) as u64,
            window_ms: rule.params.window_ms,
            rate_per_sec: rule.params.rate_per_sec * m,
        };
        Some(Match { rule, plan, key: format!("{}:{who}", rule.name), params })
    }

    /// Same config with API keys hidden, for the admin endpoint.
    pub fn redacted(&self) -> Config {
        let mut c = self.clone();
        c.api_keys = c
            .api_keys
            .iter()
            .map(|(k, p)| {
                let shown: String = k.chars().take(5).collect();
                (format!("{shown}…"), p.clone())
            })
            .collect();
        c
    }
}

fn parse_network(net: &str) -> Option<(IpAddr, u32)> {
    let (ip, bits) = match net.split_once('/') {
        Some((ip, bits)) => (ip.parse::<IpAddr>().ok()?, bits.parse::<u32>().ok()?),
        None => {
            let ip: IpAddr = net.parse().ok()?;
            (ip, if ip.is_ipv4() { 32 } else { 128 })
        }
    };
    let max = if ip.is_ipv4() { 32 } else { 128 };
    (bits <= max).then_some((ip, bits))
}

fn in_network(ip: IpAddr, net: &str) -> bool {
    let Some((base, bits)) = parse_network(net) else { return false };
    let ip = match ip {
        // Docker and k8s often show IPv4 peers as ::ffff:a.b.c.d
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(ip),
        v4 => v4,
    };
    match (ip, base) {
        (IpAddr::V4(a), IpAddr::V4(b)) => {
            let mask = if bits == 0 { 0 } else { u32::MAX << (32 - bits) };
            (u32::from(a) & mask) == (u32::from(b) & mask)
        }
        (IpAddr::V6(a), IpAddr::V6(b)) => {
            let mask = if bits == 0 { 0 } else { u128::MAX << (128 - bits) };
            (u128::from(a) & mask) == (u128::from(b) & mask)
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"
anonymous_plan = "anonymous"
trusted_proxies = ["10.0.0.0/24"]
[plans.anonymous]
multiplier = 1
[plans.pro]
multiplier = 5
[api_keys]
demo-pro = "pro"
[[rules]]
name = "login"
path_prefix = "/api/login"
algorithm = "sliding_log"
limit = 3
window_ms = 60000
[[rules]]
name = "default"
path_prefix = "/api/"
algorithm = "token_bucket"
limit = 10
rate_per_sec = 2
"#;

    #[test]
    fn first_matching_rule_wins() {
        let c = Config::from_toml(SAMPLE).unwrap();
        let ip = "1.2.3.4".parse().unwrap();
        assert_eq!(c.resolve("/api/login", None, ip).unwrap().rule.name, "login");
        assert_eq!(c.resolve("/api/orders", None, ip).unwrap().rule.name, "default");
        assert!(c.resolve("/healthz", None, ip).is_none());
    }

    #[test]
    fn plan_multiplies_limits_and_key_isolates_counters() {
        let c = Config::from_toml(SAMPLE).unwrap();
        let ip = "1.2.3.4".parse().unwrap();
        let anon = c.resolve("/api/x", None, ip).unwrap();
        let pro = c.resolve("/api/x", Some("demo-pro"), ip).unwrap();
        assert_eq!((anon.params.limit, anon.key.as_str()), (10, "default:ip:1.2.3.4"));
        assert_eq!((pro.params.limit, pro.params.rate_per_sec), (50, 10.0));
        assert_eq!(pro.key, "default:key:demo-pro");
        // Unknown key: anonymous, counted by IP.
        assert_eq!(c.resolve("/api/x", Some("made-up"), ip).unwrap().key, "default:ip:1.2.3.4");
    }

    #[test]
    fn forwarded_for_only_trusted_from_our_proxy() {
        let c = Config::from_toml(SAMPLE).unwrap();
        let proxy = "10.0.0.1".parse().unwrap();
        let stranger = "8.8.8.8".parse().unwrap();
        assert_eq!(c.client_ip(proxy, Some("5.5.5.5, 10.0.0.1")).to_string(), "5.5.5.5");
        assert_eq!(c.client_ip(stranger, Some("5.5.5.5")).to_string(), "8.8.8.8");
        let mapped = "::ffff:10.0.0.9".parse().unwrap();
        assert_eq!(c.client_ip(mapped, Some("6.6.6.6")).to_string(), "6.6.6.6");
        assert!(!in_network("10.0.1.1".parse().unwrap(), "10.0.0.0/24"));
    }

    #[test]
    fn rejects_bad_rules() {
        let bad = SAMPLE.replace("rate_per_sec = 2", "");
        assert!(Config::from_toml(&bad).unwrap_err().contains("rate_per_sec"));
    }
}
