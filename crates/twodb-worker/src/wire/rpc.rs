//! JSON-RPC 2.0, as the server speaks it.
use serde_json::{Map, Value, json};
use twodb_contract::{Error, Request as Method, Result};

pub(super) struct Request {
    /// Without one, no reply is wanted.
    pub id: Option<Value>,
    pub method: String,
    pub params: Value,
}
impl Request {
    /// The error is the reply.
    pub fn read(text: &str) -> Result<Request, Value> {
        let invalid = |id: Option<Value>, why| reply(&id.unwrap_or_default(), Err(Error::new("invalid_request", why)));
        let mut o = match serde_json::from_str(text) {
            Ok(Value::Object(o)) => o,
            Ok(_) => return Err(invalid(None, "A request must be an object.")),
            Err(_) => return Err(reply(&Value::Null, Err(Error::new("invalid_json", "This is not JSON.")))),
        };
        let id = o.remove("id");
        if !matches!(id, None | Some(Value::String(_) | Value::Number(_) | Value::Null)) {
            return Err(invalid(None, "The id must be a text or a number."));
        }
        if o.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
            return Err(invalid(id, "\"jsonrpc\" must be \"2.0\"."));
        }
        let Some(Value::String(method)) = o.remove("method") else { return Err(invalid(id, "The method is missing.")) };
        Ok(Request { id, method, params: o.remove("params").unwrap_or_default() })
    }
}

pub(super) fn reply(id: &Value, result: Result<Value>) -> Value {
    match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(e) => {
            if let Some(detail) = &e.detail {
                tracing::error!(code = %e.code, detail, "a call failed");
            }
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
pub(super) fn piece(id: &Value, piece: Value) -> Value {
    json!({ "jsonrpc": "2.0", "method": "kernel.piece", "params": { "id": id, "piece": piece } })
}

/// A request without fields may be sent as `{}`, `null` or not at all.
pub(super) fn params<M: Method>(v: Value) -> Result<M> {
    let other = match &v {
        Value::Null => Some(Value::Object(Map::new())),
        Value::Object(o) if o.is_empty() => Some(Value::Null),
        _ => None,
    };
    M::deserialize(v).or_else(|e| other.and_then(|v| M::deserialize(v).ok()).ok_or(e)).map_err(|e| Error::new("invalid_params", e.to_string()))
}
