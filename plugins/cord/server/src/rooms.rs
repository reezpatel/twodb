//! The rooms in which calls happen, on a LiveKit server.
use async_trait::async_trait;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::Sha256;
use std::sync::{Arc, LazyLock, PoisonError, RwLock};
use std::time::Duration;
use twodb_sdk::{Error, Http, Result, UserId};

/// How long a ticket can be used for getting in. Whoever is in can stay.
const TICKET: i64 = 2 * 60;
/// How long the server's own requests are good for.
const OWN: i64 = 60;

#[async_trait]
pub trait Rooms: Send + Sync {
    /// Where apps connect to, e.g. `wss://calls.example.com`.
    fn address(&self) -> String;
    /// Lets one user into one room. `now` is in seconds.
    fn ticket(&self, room: &str, user: UserId, name: &str, now: i64) -> Result<String>;
    /// The ids of those who are in it. Nobody, if there is no such room.
    async fn people(&self, http: &Http, room: &str) -> Result<Vec<String>>;
    /// Everybody has to leave. Fine if it is gone already.
    async fn close(&self, http: &Http, room: &str) -> Result<()>;
}

static ROOMS: LazyLock<RwLock<Option<Arc<dyn Rooms>>>> = LazyLock::new(RwLock::default);
/// Address, key and secret of LiveKit. Without them, there are no calls.
pub fn configure(livekit: Option<(String, String, String)>) {
    set(livekit.map(|(address, key, secret)| Arc::new(LiveKit::new(&address, &key, &secret)) as _));
}
/// Where apps connect to for calls. Their websites have to allow it.
pub fn calls_address() -> Option<String> {
    rooms().map(|r| r.address())
}
/// Only for tests: other rooms than those of LiveKit, for all servers of this process.
pub fn use_rooms(r: impl Rooms + 'static) {
    set(Some(Arc::new(r)));
}
fn set(r: Option<Arc<dyn Rooms>>) {
    *ROOMS.write().unwrap_or_else(PoisonError::into_inner) = r;
}
pub(crate) fn rooms() -> Option<Arc<dyn Rooms>> {
    ROOMS.read().unwrap_or_else(PoisonError::into_inner).clone()
}

/// A real one, over its RoomService.
pub struct LiveKit {
    address: String,
    key: String,
    secret: String,
}
impl LiveKit {
    pub fn new(address: &str, key: &str, secret: &str) -> Self {
        LiveKit { address: address.trim_end_matches('/').into(), key: key.into(), secret: secret.into() }
    }
    /// With another beginning: apps use `wss://`, the server `https://`.
    fn with(&self, plain: &str, encrypted: &str) -> String {
        match self.address.split_once("://") {
            Some(("ws" | "http", rest)) => format!("{plain}://{rest}"),
            Some((_, rest)) => format!("{encrypted}://{rest}"),
            None => format!("{encrypted}://{}", self.address),
        }
    }
    /// A JWT with HS256, as LiveKit wants it.
    fn token(&self, mut claims: Value, now: i64, seconds: i64) -> Result<String> {
        claims["iss"] = json!(self.key);
        // The clocks of two servers are never quite the same.
        claims["nbf"] = json!(now - 10);
        claims["exp"] = json!(now + seconds);
        let part = |v: &Value| URL_SAFE_NO_PAD.encode(v.to_string());
        let text = format!("{}.{}", part(&json!({ "alg": "HS256", "typ": "JWT" })), part(&claims));
        let mut mac = Hmac::<Sha256>::new_from_slice(self.secret.as_bytes()).map_err(Error::internal)?;
        mac.update(text.as_bytes());
        Ok(format!("{text}.{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())))
    }
    /// None if there is no such room.
    async fn ask(&self, http: &Http, what: &str, room: &str, grant: Value) -> Result<Option<Value>> {
        let token = self.token(json!({ "video": grant }), cord_core::now() / 1000, OWN)?;
        let url = format!("{}/twirp/livekit.RoomService/{what}", self.with("http", "https"));
        let failed = |why: String| Error::internal(format!("LiveKit, {what}: {why}"));
        let request = http.post(&url)?.bearer_auth(token).header("content-type", "application/json").body(json!({ "room": room }).to_string());
        let reply = request.timeout(Duration::from_secs(10)).send().await.map_err(|e| failed(e.to_string()))?;
        let status = reply.status();
        let body = reply.bytes().await.map_err(|e| failed(e.to_string()))?;
        let body: Value = serde_json::from_slice(&body).unwrap_or_default();
        match status.as_u16() {
            200 => Ok(Some(body)),
            404 if body["code"] == "not_found" => Ok(None),
            n => Err(failed(format!("{n} {}", body["code"]))),
        }
    }
}
#[derive(Deserialize)]
struct Participants {
    #[serde(default)]
    participants: Vec<Participant>,
}
#[derive(Deserialize)]
struct Participant {
    identity: String,
    #[serde(default)]
    state: Value,
}
#[async_trait]
impl Rooms for LiveKit {
    fn address(&self) -> String {
        self.with("ws", "wss")
    }
    fn ticket(&self, room: &str, user: UserId, name: &str, now: i64) -> Result<String> {
        let video = json!({ "room": room, "roomJoin": true, "canPublish": true, "canSubscribe": true, "canPublishData": true });
        self.token(json!({ "sub": user, "name": name, "video": video }), now, TICKET)
    }
    async fn people(&self, http: &Http, room: &str) -> Result<Vec<String>> {
        let Some(all) = self.ask(http, "ListParticipants", room, json!({ "room": room, "roomAdmin": true })).await? else { return Ok(vec![]) };
        let all: Participants = serde_json::from_value(all).map_err(Error::internal)?;
        // 3 is the number of the same.
        Ok(all.participants.into_iter().filter(|p| p.state != "DISCONNECTED" && p.state != 3).map(|p| p.identity).collect())
    }
    async fn close(&self, http: &Http, room: &str) -> Result<()> {
        self.ask(http, "DeleteRoom", room, json!({ "roomCreate": true })).await.map(drop)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use twodb_sdk::Id;

    #[test]
    fn a_ticket() {
        let user: UserId = Id::derived("t", "asha");
        let k = LiveKit::new("wss://calls.example.com/", "key", "secret");
        let token = k.ticket("room", user, "Asha", 1000).unwrap();
        let parts: Vec<_> = token.split('.').collect();
        let read = |p: &str| serde_json::from_slice::<Value>(&URL_SAFE_NO_PAD.decode(p).unwrap()).unwrap();
        assert_eq!(read(parts[0]), json!({ "alg": "HS256", "typ": "JWT" }));
        let video = json!({ "room": "room", "roomJoin": true, "canPublish": true, "canSubscribe": true, "canPublishData": true });
        assert_eq!(read(parts[1]), json!({ "iss": "key", "sub": user, "name": "Asha", "nbf": 990, "exp": 1120, "video": video }));
        let mut mac = Hmac::<Sha256>::new_from_slice(b"secret").unwrap();
        mac.update(format!("{}.{}", parts[0], parts[1]).as_bytes());
        mac.verify_slice(&URL_SAFE_NO_PAD.decode(parts[2]).unwrap()).unwrap();
    }
    #[test]
    fn addresses() {
        for (given, app, server) in [
            ("wss://a.b/", "wss://a.b", "https://a.b"),
            ("https://a.b", "wss://a.b", "https://a.b"),
            ("ws://a:7880", "ws://a:7880", "http://a:7880"),
            ("http://a:7880", "ws://a:7880", "http://a:7880"),
            ("a.b", "wss://a.b", "https://a.b"),
        ] {
            let k = LiveKit::new(given, "k", "s");
            assert_eq!((&*k.address(), &*k.with("http", "https")), (app, server));
        }
    }
}
