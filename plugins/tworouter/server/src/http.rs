//! `/v1/..`, for everything that expects the API of OpenAI.
use crate::{TwoRouter, accounts, chat, quotas};
use bytes::Bytes;
use futures_util::stream;
use serde_json::{Value, json};
use twodb_sdk::{HttpReply, HttpRequest, http_types::{HeaderValue, StatusCode}, prelude::*};
use tworouter_api::{AllModels, ModelOf};
use tworouter_core::{ChatRequest, Kind, Pieces, RouterError, audio::Recording};

type Cx = twodb_sdk::prelude::Cx<TwoRouter>;

/// Images are in the request.
const CHAT: usize = 32 << 20;
const RECORDING: usize = 50 << 20;
const QUIET: Duration = Duration::from_secs(15);

pub async fn answer(cx: Cx, r: HttpRequest) -> HttpReply {
    let path = r.path.trim_end_matches('/').to_string();
    let done = match (r.method.as_str(), &*path) {
        ("POST", "/v1/chat/completions") => completions(cx, r).await,
        ("GET", "/v1/models") => models(cx, None).await,
        ("GET", p) if p.starts_with("/v1/models/") => models(cx, p.strip_prefix("/v1/models/")).await,
        ("GET", "/v1/quotas") => left(cx, &r.query).await,
        ("POST", "/v1/audio/transcriptions") => transcriptions(cx, r).await,
        (_, "/v1/chat/completions" | "/v1/models" | "/v1/quotas" | "/v1/audio/transcriptions") => return plain(StatusCode::METHOD_NOT_ALLOWED, "method_not_allowed", "Use another HTTP method."),
        _ => return plain(StatusCode::NOT_FOUND, "not_found", "There is nothing at this address."),
    };
    done.unwrap_or_else(|e| {
        let mut reply = HttpReply::json(StatusCode::from_u16(e.http_status()).unwrap_or(StatusCode::BAD_GATEWAY), &told(&e));
        if let Some(s) = e.retry_after {
            reply.headers.insert("retry-after", s.into());
        }
        reply
    })
}
fn plain(status: StatusCode, code: &str, why: &str) -> HttpReply {
    HttpReply::json(status, &json!({ "error": { "message": why, "type": "invalid_request_error", "code": code } }))
}
fn told(e: &RouterError) -> Value {
    let kind = match e.http_status() {
        429 => "rate_limit_error",
        s if s < 500 => "invalid_request_error",
        _ => "server_error",
    };
    let mut v = json!({ "error": { "message": e.message, "type": kind, "code": e.code(), "provider_status": e.status } });
    // Inside a reply there are no headers any more.
    if let Some(s) = e.retry_after {
        v["error"]["resets_in_seconds"] = s.into();
    }
    v
}
fn unreadable(e: Error) -> RouterError {
    // Then a caller can shorten the conversation.
    RouterError::new(if e.code == "body.too_large" { Kind::TooLong } else { Kind::Request }, e.message)
}

async fn completions(cx: Cx, r: HttpRequest) -> Result<HttpReply, RouterError> {
    let r = ChatRequest::parse(r.json(CHAT).await.map_err(unreadable)?)?;
    let reply = chat::start(&cx, &r).await?;
    let headers = [("x-tworouter-connection", reply.connection.clone()), ("x-tworouter-ignored", reply.ignored.join(", "))];
    let mut answer = if r.stream == Some(true) {
        let body = stream::unfold(Some((reply, Pieces::new(&r.model, r.wants_usage()))), sse);
        HttpReply::stream(StatusCode::OK, "text/event-stream", body)
    } else {
        HttpReply::json(StatusCode::OK, &chat::fold(reply, &r.model).await?)
    };
    for (k, v) in headers {
        if let Some(v) = HeaderValue::from_str(&v).ok().filter(|v| !v.is_empty()) {
            answer.headers.insert(k, v);
        }
    }
    Ok(answer)
}
async fn sse(state: Option<(chat::Reply, Pieces)>) -> Option<(Result<Bytes>, Option<(chat::Reply, Pieces)>)> {
    let line = |v: &Value| format!("data: {v}\n\n");
    let (mut reply, mut pieces) = state?;
    loop {
        // Some models think for minutes without a word, and callers or proxies would give up.
        let Ok(next) = tokio::time::timeout(QUIET, reply.next()).await else {
            return Some((Ok(": still working\n\n".into()), Some((reply, pieces))));
        };
        match next {
            Some(Ok(e)) => {
                if let Some(p) = pieces.event(e) {
                    return Some((Ok(line(&p).into()), Some((reply, pieces))));
                }
            }
            // The status was sent long ago. Without `[DONE]` at the end, clients know that something is missing.
            Some(Err(e)) => return Some((Ok(line(&told(&e)).into()), None)),
            None => {
                let last: String = pieces.end().iter().map(line).collect();
                return Some((Ok((last + "data: [DONE]\n\n").into()), None));
            }
        }
    }
}

async fn models(cx: Cx, only: Option<&str>) -> Result<HttpReply, RouterError> {
    let one = |m: ModelOf| {
        let i = m.model;
        json!({
            "id": m.id, "object": "model", "created": 0, "owned_by": m.provider, "name": i.name, "context_window": i.context, "max_output_tokens": i.max_output, "thinking": i.thinks,
            "reasoning_efforts": i.efforts, "input_modalities": i.input, "output_modalities": i.output,
            "pricing_per_million": { "input": i.price_input, "output": i.price_output, "cached_input": i.price_cached },
        })
    };
    let all = accounts::all_models(cx, AllModels).await.map_err(chat::inside)?;
    let Some(id) = only else {
        return Ok(HttpReply::json(StatusCode::OK, &json!({ "object": "list", "data": all.into_iter().map(one).collect::<Vec<_>>() })));
    };
    let found = all.into_iter().find(|m| m.id == id).ok_or_else(|| RouterError::new(Kind::ModelNotFound, format!("There is no model `{id}`.")))?;
    Ok(HttpReply::json(StatusCode::OK, &one(found)))
}

/// `?model=<id>`. Not a part of the API of OpenAI.
async fn left(cx: Cx, query: &str) -> Result<HttpReply, RouterError> {
    let model = form_urlencoded::parse(query.as_bytes()).find(|(k, _)| k == "model").map(|(_, v)| v.into_owned());
    let model = model.filter(|m| !m.trim().is_empty()).ok_or_else(|| RouterError::new(Kind::Request, "`model` is needed."))?;
    let (connection, q) = quotas::current(&cx, &model).await?;
    Ok(HttpReply::json(StatusCode::OK, &json!({ "object": "quotas", "connection": connection, "quotas": q.quotas, "checked": q.checked, "problem": q.problem })))
}

async fn transcriptions(cx: Cx, r: HttpRequest) -> Result<HttpReply, RouterError> {
    let wrong = |why: String| RouterError::new(Kind::Request, why);
    let kind = r.headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let boundary = multer::parse_boundary(kind).map_err(|_| wrong("Send the recording as multipart/form-data.".into()))?;
    let body = r.bytes(RECORDING).await.map_err(unreadable)?;
    let mut form = multer::Multipart::new(stream::iter([Ok::<_, std::io::Error>(body)]), boundary);
    let (mut out, mut has_file) = (Recording::default(), false);
    while let Some(f) = form.next_field().await.map_err(|e| wrong(e.to_string()))? {
        match f.name().unwrap_or_default().to_string().as_str() {
            "file" => {
                has_file = true;
                out.name = f.file_name().unwrap_or("recording").into();
                out.kind = f.content_type().map(|k| k.to_string()).unwrap_or_default();
                out.data = f.bytes().await.map_err(|e| wrong(e.to_string()))?;
            }
            "model" => out.model = f.text().await.map_err(|e| wrong(e.to_string()))?,
            "" => {}
            name => {
                let name = name.to_string();
                out.more.push((name, f.text().await.map_err(|e| wrong(e.to_string()))?));
            }
        }
    }
    if !has_file || out.model.trim().is_empty() {
        return Err(wrong("`file` and `model` are needed.".into()));
    }
    if out.more.iter().any(|(k, v)| k == "stream" && v == "true") {
        return Err(RouterError::new(Kind::Unsupported, "`stream` does not work for recordings."));
    }
    let done = chat::speech(&cx, out).await?;
    Ok(HttpReply::new(StatusCode::OK, &done.kind, done.body))
}
