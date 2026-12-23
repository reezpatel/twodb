//! JSON-RPC 2.0, the same over HTTP and WebSocket.
use crate::{Server, methods::From};
use serde_json::{Map, Value, json};
use std::time::Duration;
use tokio::sync::mpsc;
use twodb_contract::{Error, Result, SpaceId};
use twodb_identity::{Access, KeyKind};
use twodb_kernel::{OutsideCall, SignedIn};

const TIME_LIMIT: Duration = Duration::from_secs(60);
/// How long a removed key may go on in an open connection.
pub(crate) const CHECK_EVERY: Duration = Duration::from_secs(20);

pub(crate) struct Request {
    /// Without one, no reply is wanted.
    pub id: Option<Value>,
    pub method: String,
    pub params: Value,
    pub spaces: Vec<SpaceId>,
    pub session: Option<String>,
}

impl Request {
    /// The error is the reply.
    pub fn read(v: Value) -> Result<Request, Value> {
        let Value::Object(mut o) = v else { return Err(invalid(None, "A request must be an object.")) };
        let id = o.remove("id");
        if !matches!(id, None | Some(Value::String(_) | Value::Number(_) | Value::Null)) {
            return Err(invalid(None, "The id must be a text or a number."));
        }
        let wrong = |why| invalid(id.clone(), why);
        if o.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
            return Err(wrong("\"jsonrpc\" must be \"2.0\"."));
        }
        let Some(Value::String(method)) = o.remove("method") else { return Err(wrong("The method is missing.")) };
        let session = match o.remove("session") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => Some(s),
            _ => return Err(wrong("\"session\" must be a text.")),
        };
        let spaces = match o.remove("scope") {
            None | Some(Value::Null) => vec![],
            Some(scope) => {
                let mut scope = scope.as_object().cloned().unwrap_or_else(|| Map::from_iter([("?".into(), Value::Null)]));
                let spaces = scope.remove("spaces").unwrap_or_else(|| json!([]));
                match serde_json::from_value(spaces) {
                    // A name we do not know could be one that limits something.
                    Ok(spaces) if scope.is_empty() => spaces,
                    _ => return Err(wrong("\"scope\" must look like {\"spaces\": [\"<id>\"]}.")),
                }
            }
        };
        Ok(Request { id, method, params: o.remove("params").unwrap_or_default(), spaces, session })
    }
}
fn invalid(id: Option<Value>, why: &'static str) -> Value {
    reply(&id.unwrap_or_default(), Err(Error::new("invalid_request", why)))
}

pub(crate) fn reply(id: &Value, result: Result<Value>) -> Value {
    match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(e) => {
            // The numbers of JSON-RPC; ours are in `data.code`.
            let number = match &*e.code {
                "invalid_json" => -32700,
                "invalid_request" => -32600,
                "method_not_found" => -32601,
                "invalid_params" => -32602,
                "internal" => -32603,
                _ => -32000,
            };
            let mut data = json!({ "code": e.code });
            if let Some(more) = e.data {
                data["data"] = more;
            }
            json!({ "jsonrpc": "2.0", "id": id, "error": { "code": number, "message": e.message, "data": data } })
        }
    }
}
/// One piece of a method that streams.
pub(crate) fn piece(id: &Value, piece: Value) -> Value {
    json!({ "jsonrpc": "2.0", "method": "kernel.piece", "params": { "id": id, "piece": piece } })
}

impl Server {
    pub(crate) async fn access(&self, key: Option<&str>) -> Result<Access> {
        self.0.identity.check_key(key.ok_or_else(|| Error::new("key.required", "Send a key: \"Authorization: Bearer tdb_..\"."))?).await
    }

    pub(crate) fn streams(&self, method: &str) -> bool {
        self.0.kernel.streams(method)
    }

    pub(crate) async fn call(&self, key: Option<&str>, r: Request) -> Result<Value> {
        let result = match self.0.methods.get(&r.method) {
            Some(answer) => {
                let work = answer(self.clone(), From { key, session: r.session.as_deref() }, r.params);
                tokio::time::timeout(TIME_LIMIT, work).await.unwrap_or_else(|_| Err(Error::new("timeout", "This took too long.")))
            }
            None => {
                let (signed_in, access) = self.sign(key, r.session.as_deref()).await?;
                let call = OutsideCall { signed_in, workspace: access.workspace(), spaces: r.spaces, method: &r.method, params: r.params };
                return self.0.kernel.call_from_outside(call).await;
            }
        };
        result.map_err(|e| {
            if let Some(detail) = &e.detail {
                tracing::error!(method = r.method, code = %e.code, detail, "call failed");
            }
            Error { detail: None, ..e }
        })
    }
    pub(crate) async fn stream(&self, key: Option<&str>, r: Request, to: mpsc::Sender<Value>) -> Result<()> {
        let (signed_in, access) = self.sign(key, r.session.as_deref()).await?;
        let call = OutsideCall { signed_in, workspace: access.workspace(), spaces: r.spaces, method: &r.method, params: r.params };
        self.0.kernel.stream_from_outside(call, to).await
    }

    /// The session adds the rights of a super admin, if it is of the same user.
    async fn sign(&self, key: Option<&str>, session: Option<&str>) -> Result<(SignedIn, Access)> {
        let access = self.access(key).await?;
        let user = access.user();
        let signed_in = match (access.kind(), session) {
            (KeyKind::Api, _) => SignedIn::ApiKey { key: access.key(), user },
            (KeyKind::Device(_), None) => SignedIn::User(user),
            (KeyKind::Device(_), Some(token)) => {
                let account = self.0.identity.session(token).await?;
                if account.user() != user {
                    return Err(Error::new("session.other_user", "The session belongs to another user than the key."));
                }
                if self.0.identity.user(user).await?.super_admin { SignedIn::SuperAdmin(user) } else { SignedIn::User(user) }
            }
        };
        Ok((signed_in, access))
    }

    /// Ends when the key stops working, or the server stops.
    pub(crate) async fn key_ends(&self, key: &str) -> Error {
        let mut stop = self.0.stop.clone();
        loop {
            tokio::select! {
                _ = tokio::time::sleep(CHECK_EVERY) => match self.access(Some(key)).await {
                    Err(e) if e.code != "internal" => return e,
                    _ => {}
                },
                _ = async { stop.wait_for(|s| *s).await.is_ok() } => return Error::new("server.stopping", "The server is stopping. Try again soon."),
            }
        }
    }
}
