//! Demo tokens: "<uid>.<HMAC-SHA256(uid) cut to 16 bytes, base64url>".
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;

pub fn sign(uid: i64, secret: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("any key length works");
    mac.update(uid.to_string().as_bytes());
    let tag = mac.finalize().into_bytes();
    format!("{uid}.{}", URL_SAFE_NO_PAD.encode(&tag[..16]))
}

pub fn verify(token: &str, secret: &str) -> Option<i64> {
    let (uid, _) = token.split_once('.')?;
    let uid: i64 = uid.parse().ok()?;
    let want = sign(uid, secret);
    // constant-time compare of equal-length strings
    if want.len() != token.len() {
        return None;
    }
    let diff = want.bytes().zip(token.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b));
    (diff == 0).then_some(uid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_forgery() {
        let t = sign(7, "s");
        assert_eq!(verify(&t, "s"), Some(7));
        assert_eq!(verify(&t, "other"), None);
        let forged = format!("8.{}", t.split_once('.').unwrap().1);
        assert_eq!(verify(&forged, "s"), None);
        assert_eq!(verify("nonsense", "s"), None);
    }
}
