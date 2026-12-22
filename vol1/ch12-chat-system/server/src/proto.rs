//! What travels over the WebSocket, as JSON with a "t" (type) field.
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ClientMsg {
    /// `cid` is the client's own id for the message, so a resend after a
    /// dropped connection is recognised and not stored twice.
    Send { conv: i64, cid: String, text: String },
    Read { conv: i64, seq: i64 },
    Typing { conv: i64 },
    Ping,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ServerMsg {
    Hello { server: String, uid: i64 },
    /// Only to the sender: the message is stored and has this sequence number.
    Ack { conv: i64, cid: String, seq: i64, ts: i64, duplicate: bool },
    Msg { conv: i64, seq: i64, sender: i64, text: String, ts: i64, cid: String },
    Read { conv: i64, uid: i64, seq: i64 },
    Typing { conv: i64, uid: i64 },
    Presence { uid: i64, online: bool, last_seen: Option<i64> },
    Pong,
    Error { message: String },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_client_messages() {
        let m: ClientMsg = serde_json::from_str(r#"{"t":"send","conv":1,"cid":"a1","text":"chào"}"#).unwrap();
        assert_eq!(m, ClientMsg::Send { conv: 1, cid: "a1".into(), text: "chào".into() });
        assert_eq!(serde_json::from_str::<ClientMsg>(r#"{"t":"ping"}"#).unwrap(), ClientMsg::Ping);
        assert!(serde_json::from_str::<ClientMsg>(r#"{"t":"nope"}"#).is_err());
    }

    #[test]
    fn server_messages_have_a_type_tag() {
        let s = serde_json::to_string(&ServerMsg::Typing { conv: 2, uid: 3 }).unwrap();
        assert_eq!(s, r#"{"t":"typing","conv":2,"uid":3}"#);
    }
}
