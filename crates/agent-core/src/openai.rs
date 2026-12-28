//! Any provider with the API of OpenAI, e.g. TwoRouter.
mod reply;

use crate::{Effort, Image, Message, Model, ModelError, ModelInfo, ModelRequest, ModelStream, Part, Problem, Quota, Reply};
use async_trait::async_trait;
use bytes::Bytes;
use futures_util::{StreamExt, stream::{self, BoxStream}};
use reqwest::{Client, RequestBuilder, Response, Url, dns, header::{AUTHORIZATION, HeaderMap, HeaderValue}, redirect::Policy};
use serde_json::{Map, Value, json};
use std::{collections::HashMap, fmt, net::{IpAddr, SocketAddr}, sync::{Arc, Mutex, MutexGuard}, time::{Duration, Instant, SystemTime}};

/// Some models think for minutes without a word.
const SILENCE: Duration = Duration::from_secs(300);
const HOUR: Duration = Duration::from_secs(3600);
/// TwoRouter itself waits for 8 seconds at most.
const QUOTA: Duration = Duration::from_secs(15);
/// After the list of models could not be read.
const MINUTE: Duration = Duration::from_secs(60);
/// The most that is read, in bytes: of a reply, of the list of models, of an error.
const REPLY: usize = 64 << 20;
const MODELS: usize = 16 << 20;
const ERROR: usize = 64 << 10;

/// Speaks `/chat/completions` and `/models`, and `/quotas` of TwoRouter.
pub struct OpenAi {
    address: String,
    key: Key,
    http: Client,
    silence: Duration,
    /// What each model does not take.
    refused: Mutex<HashMap<String, Refused>>,
    models: tokio::sync::Mutex<Option<(Instant, Duration, Arc<HashMap<String, Known>>)>>,
    /// The models of which is known that they see no images.
    blind: Mutex<Arc<HashMap<String, Known>>>,
}
struct Known {
    /// In the list of the provider.
    place: usize,
    name: String,
    info: ModelInfo,
    blind: bool,
}
/// Options that not all providers know. They are left out once they were refused.
#[derive(Clone, Copy, Default, PartialEq)]
struct Refused {
    effort: bool,
    usage: bool,
    cache: bool,
    /// It wants the newer name of `max_tokens`.
    max: bool,
}

/// Without `Debug`, so that it cannot get into a log.
#[derive(Clone)]
struct Key(Arc<str>);
impl Key {
    /// Some providers repeat the key in their errors.
    fn clean(&self, text: &str) -> String {
        if self.0.is_empty() { text.into() } else { text.replace(&*self.0, "[key]") }
    }
    /// An error with a text from outside.
    fn error(&self, problem: Problem, text: &str) -> ModelError {
        let clean = self.clean(text);
        let mut short: String = clean.chars().take(500).collect();
        if short.len() < clean.len() {
            short.push('…');
        }
        ModelError::new(problem, short)
    }
}
impl fmt::Debug for OpenAi {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("OpenAi").field("address", &self.address).finish_non_exhaustive()
    }
}
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl OpenAi {
    /// `address`: with the version, e.g. `https://api.openai.com/v1`. Without encryption only to this computer and to private
    /// addresses. `key`: may be empty.
    pub fn new(address: &str, key: &str) -> Result<Self, ModelError> {
        let wrong = |why: &str| ModelError::new(Problem::Request, why);
        let url = Url::parse(address.trim()).map_err(|_| wrong("The address of the provider is wrong. It looks like https://api.openai.com/v1."))?;
        if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
            return Err(wrong("The address of the provider must not contain a user, a password, `?` or `#`."));
        }
        let mut headers = HeaderMap::new();
        let key = key.trim();
        if !key.is_empty() {
            let mut v = HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| wrong("The key contains characters that no key has."))?;
            v.set_sensitive(true);
            headers.insert(AUTHORIZATION, v);
        }
        let mut http = Client::builder().default_headers(headers).redirect(Policy::none()).connect_timeout(Duration::from_secs(20));
        http = match (url.scheme(), url.host_str()) {
            ("https", Some(_)) => http,
            ("http", Some(host)) => {
                let ip = host.trim_matches(['[', ']']).parse::<IpAddr>();
                if ip.is_ok_and(|ip| !is_private(ip)) {
                    return Err(wrong("Without encryption, only this computer and private addresses can be used. Use https."));
                }
                // Names are checked when they are looked up. A proxy could be anywhere.
                http.no_proxy().dns_resolver(Arc::new(OnlyPrivate))
            }
            _ => return Err(wrong("The address of the provider must start with https://.")),
        };
        let http = http.build().map_err(|e| ModelError::new(Problem::Request, e.without_url().to_string()))?;
        let address = url.as_str().trim_end_matches('/').to_string();
        let (refused, models, blind) = Default::default();
        Ok(OpenAi { address, key: Key(key.into()), http, silence: SILENCE, refused, models, blind })
    }
    /// How long the provider may send nothing at all. 5 minutes if not set.
    pub fn silence(mut self, most: Duration) -> Self {
        self.silence = most;
        self
    }

    async fn send(&self, r: RequestBuilder) -> Result<Response, ModelError> {
        let sent = tokio::time::timeout(self.silence, r.send()).await.map_err(|_| silent())?;
        let r = sent.map_err(|e| broken(&self.key, e))?;
        if r.status().is_redirection() {
            return Err(ModelError::new(Problem::Request, "The provider sends requests on to another address. Use that one."));
        }
        Ok(r)
    }
    /// The reply, or the error with the whole text of the provider.
    async fn ask(&self, r: &ModelRequest, without: Refused) -> Result<Response, (ModelError, String)> {
        let post = self.http.post(format!("{}/chat/completions", self.address)).json(&body(r, without, self.is_blind(&r.model)));
        let reply = self.send(post).await.map_err(|e| (e, String::new()))?;
        if reply.status().is_success() {
            return Ok(reply);
        }
        let (status, wait) = (reply.status().as_u16(), retry_after(reply.headers()));
        let text = tokio::time::timeout(Duration::from_secs(10), whole(&self.key, reply, ERROR)).await;
        let text = text.ok().and_then(Result::ok).unwrap_or_default();
        let mut e = refusal(&self.key, status, &text);
        e.retry_after = wait.or(e.retry_after);
        Err((e, text))
    }
    async fn list(&self) -> Result<HashMap<String, Known>, ModelError> {
        let r = self.send(self.http.get(format!("{}/models", self.address)).timeout(Duration::from_secs(30))).await?;
        if !r.status().is_success() {
            return Err(ModelError::new(Problem::Server, "There is no list of models."));
        }
        let v: Value = serde_json::from_str(&whole(&self.key, r, MODELS).await?).unwrap_or_default();
        let all = v["data"].as_array().or(v.as_array()).into_iter().flatten();
        Ok(all.enumerate().filter_map(|(place, m)| Some((m["id"].as_str()?.to_string(), known(place, m)))).collect())
    }
    /// The list of the provider is kept for an hour.
    async fn kept(&self) -> Arc<HashMap<String, Known>> {
        let mut kept = self.models.lock().await;
        if let Some((at, valid, all)) = &*kept
            && at.elapsed() <= *valid
        {
            return all.clone();
        }
        let (valid, all) = match self.list().await {
            Ok(all) => (HOUR, Arc::new(all)),
            Err(_) => (MINUTE, kept.take().map(|k| k.2).unwrap_or_default()),
        };
        *lock(&self.blind) = all.clone();
        *kept = Some((Instant::now(), valid, all.clone()));
        all
    }
    /// Id, name and what is known of each model, in the order of the provider. Empty if there is no list.
    pub async fn models(&self) -> Vec<(String, String, ModelInfo)> {
        let all = self.kept().await;
        let mut all: Vec<_> = all.iter().collect();
        all.sort_by_key(|(_, k)| k.place);
        all.into_iter().map(|(id, k)| (id.clone(), k.name.clone(), k.info.clone())).collect()
    }
    /// What is left on the account of this model. Only TwoRouter tells it, so `None` with others.
    pub async fn quota(&self, model: &str) -> Result<Option<Quota>, ModelError> {
        let mut url = Url::parse(&format!("{}/quotas", self.address)).map_err(|e| ModelError::new(Problem::Request, e.to_string()))?;
        url.query_pairs_mut().append_pair("model", model);
        let r = self.send(self.http.get(url).timeout(QUOTA)).await?;
        let status = r.status().as_u16();
        let text = whole(&self.key, r, ERROR).await?;
        match status {
            200..300 => {}
            // It does not know the address, or not the model.
            404 | 405 => return Ok(None),
            _ => return Err(refusal(&self.key, status, &text)),
        }
        let v: Value = serde_json::from_str(&text).unwrap_or_default();
        // Others may answer anything, e.g. a page.
        let (Some(account), Ok(limits)) = (v["connection"].as_str(), serde_json::from_value(v["quotas"].clone())) else { return Ok(None) };
        let problem = v["problem"].as_str().map(|p| self.key.clean(p));
        Ok(Some(Quota { account: account.into(), limits, checked: v["checked"].as_i64(), problem }))
    }
    /// What is sent to `/chat/completions` if nothing is known about the provider. For those who bring it there themselves, see [`Replies`].
    pub fn plain_body(r: &ModelRequest, sees_images: bool) -> Value {
        body(r, Refused::default(), !sees_images)
    }
    /// What is sent to `/chat/completions` for this request, as far as it is known by now which options the provider refuses.
    pub fn body(&self, r: &ModelRequest) -> Value {
        body(r, lock(&self.refused).get(&r.model).copied().unwrap_or_default(), self.is_blind(&r.model))
    }
    fn is_blind(&self, model: &str) -> bool {
        lock(&self.blind).get(model).is_some_and(|k| k.blind)
    }
}

#[async_trait]
impl Model for OpenAi {
    async fn stream(&self, r: ModelRequest) -> Result<ModelStream, ModelError> {
        let mut without = lock(&self.refused).get(&r.model).copied().unwrap_or_default();
        loop {
            match self.ask(&r, without).await {
                Ok(reply) => {
                    lock(&self.refused).insert(r.model, without);
                    return reply::read(reply, self.key.clone(), self.silence).await;
                }
                Err((e, text)) => {
                    let less = without.also(&text, &r);
                    if e.problem != Problem::Request || less == without {
                        return Err(e);
                    }
                    without = less;
                }
            }
        }
    }
    async fn info(&self, model: &str) -> Option<ModelInfo> {
        self.kept().await.get(model).map(|k| k.info.clone())
    }
}

/// Reads the pieces of one reply, `chat.completion.chunk`, that came some other way than over HTTP, e.g. by a call inside of a server.
pub struct Replies(reply::Decoder);
impl Default for Replies {
    fn default() -> Self {
        Replies(reply::Decoder::new())
    }
}
impl Replies {
    pub fn piece(&mut self, v: &Value) -> Result<Vec<crate::ModelEvent>, ModelError> {
        self.0.piece(v)
    }
    /// Nothing more comes, and nothing went wrong.
    pub fn end(mut self) -> Result<Vec<crate::ModelEvent>, ModelError> {
        self.0.done = true;
        self.0.end()
    }
    /// `code`: one of those that an API like that of OpenAI has, e.g. `rate_limit_exceeded`.
    pub fn error(code: &str, message: &str) -> ModelError {
        ModelError::new(problem(None, code, message), message)
    }
}

impl Refused {
    /// Looks in an error for the names of the options that were sent.
    fn also(mut self, text: &str, r: &ModelRequest) -> Self {
        let text = text.to_lowercase();
        let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
        self.usage |= has(&["stream_options", "include_usage"]);
        self.cache |= has(&["prompt_cache_key"]);
        self.max |= r.max_output.is_some() && has(&["max_completion_tokens"]);
        self.effort |= r.effort.is_some() && has(&["effort", "reasoning", "thinking"]);
        self
    }
}

fn body(r: &ModelRequest, without: Refused, blind: bool) -> Value {
    let mut messages = vec![];
    if !r.system.is_empty() {
        messages.push(json!({ "role": "system", "content": &*r.system }));
    }
    // Only texts are allowed in results, and nothing else between them.
    let mut images = vec![];
    for m in &r.messages {
        if !matches!(m, Message::Result { .. }) {
            messages.extend(images_of_results(&mut images));
        }
        messages.push(match m {
            Message::User(parts) => json!({ "role": "user", "content": content(parts, blind) }),
            Message::Reply(r) => reply(r),
            Message::Result { call, name, text, images: own, failed } => {
                if !own.is_empty() {
                    images.push(json!({ "type": "text", "text": format!("Images in the result of `{name}`, call {call}:") }));
                    images.extend(own.iter().map(|i| image(i, blind)));
                }
                let text = if text.is_empty() { "(no output)" } else { text };
                json!({ "role": "tool", "tool_call_id": call, "content": if *failed { format!("Error: {text}") } else { text.into() } })
            }
        });
    }
    messages.extend(images_of_results(&mut images));
    let mut b = json!({ "model": r.model, "stream": true, "messages": messages });
    if !without.usage {
        b["stream_options"] = json!({ "include_usage": true });
    }
    if !without.cache && !r.session.is_empty() {
        b["prompt_cache_key"] = r.session.as_str().into();
    }
    if let Some(max) = r.max_output {
        b[if without.max { "max_completion_tokens" } else { "max_tokens" }] = max.into();
    }
    if let Some(e) = r.effort.filter(|_| !without.effort) {
        b["reasoning_effort"] = match e {
            Effort::Off => "none",
            Effort::Low => "low",
            Effort::Medium => "medium",
            Effort::High => "high",
            Effort::Max => "xhigh",
        }.into();
    }
    if !r.tools.is_empty() {
        let tool = |t: &crate::ToolInfo| json!({ "type": "function", "function": { "name": t.name, "description": t.description, "parameters": t.input } });
        b["tools"] = r.tools.iter().map(tool).collect();
    }
    b
}
fn images_of_results(images: &mut Vec<Value>) -> Option<Value> {
    if images.is_empty() { None } else { Some(json!({ "role": "user", "content": std::mem::take(images) })) }
}
fn content(parts: &[Part], blind: bool) -> Value {
    if let [Part::Text { text }] = parts {
        return text.as_str().into();
    }
    parts.iter().map(|p| match p {
        Part::Text { text } => json!({ "type": "text", "text": text }),
        Part::Image(i) => image(i, blind),
    }).collect()
}
fn image(i: &Image, blind: bool) -> Value {
    if blind {
        return json!({ "type": "text", "text": "[An image was left out, since this model sees no images.]" });
    }
    json!({ "type": "image_url", "image_url": { "url": format!("data:{};base64,{}", i.kind, i.data) } })
}
fn reply(r: &Reply) -> Value {
    let mut m = r.more.clone();
    // The same name as it had, see `reply::Decoder`.
    let name = if m.remove("reasoning").is_some() { "reasoning" } else { "reasoning_content" };
    if !r.thinking.is_empty() {
        m.insert(name.into(), r.thinking.as_str().into());
    }
    m.insert("role".into(), "assistant".into());
    m.insert("content".into(), if r.text.is_empty() && !r.calls.is_empty() { Value::Null } else { r.text.as_str().into() });
    if !r.calls.is_empty() {
        let calls = r.calls.iter().map(|c| {
            let mut v: Map<_, _> = c.more.clone();
            v.extend([("id".into(), c.id.as_str().into()), ("type".into(), "function".into())]);
            v.insert("function".into(), json!({ "name": c.name, "arguments": c.input }));
            Value::Object(v)
        });
        m.insert("tool_calls".into(), calls.collect());
    }
    m.into()
}

/// The names of TwoRouter, OpenRouter, vLLM and Mistral.
fn known(place: usize, m: &Value) -> Known {
    let first = |all: &[&Value]| all.iter().find_map(|v| v.as_u64()).filter(|n| *n > 0);
    let input = [&m["input_modalities"], &m["architecture"]["input_modalities"]].into_iter().find_map(Value::as_array);
    let sees = input.map(|i| i.iter().any(|v| v == "image")).or(m["capabilities"]["vision"].as_bool());
    let info = ModelInfo {
        context: first(&[&m["context_window"], &m["top_provider"]["context_length"], &m["context_length"], &m["max_model_len"], &m["max_context_length"]]),
        max_output: first(&[&m["max_output_tokens"], &m["top_provider"]["max_completion_tokens"], &m["max_completion_tokens"]]),
        sees_images: sees == Some(true),
        // Of TwoRouter, OpenRouter and Mistral.
        thinks: m["thinking"] == true || m["capabilities"]["reasoning"] == true || m["supported_parameters"].as_array().is_some_and(|p| p.iter().any(|v| v == "reasoning")),
    };
    // TwoRouter has an empty list if it does not know.
    let name = [&m["name"], &m["display_name"], &m["id"]].into_iter().filter_map(Value::as_str).find(|n| !n.trim().is_empty()).unwrap_or_default();
    Known { place, name: name.into(), info, blind: sees == Some(false) && input.is_none_or(|i| !i.is_empty()) }
}

fn silent() -> ModelError {
    ModelError::new(Problem::Network, "The provider sent nothing for too long.")
}
/// The connection failed. The address is not shown, only the last cause.
fn broken(key: &Key, e: reqwest::Error) -> ModelError {
    if e.is_timeout() {
        return ModelError::new(Problem::Network, "The provider did not answer in time.");
    }
    let e = e.without_url();
    let mut cause: &dyn std::error::Error = &e;
    while let Some(next) = cause.source() {
        cause = next;
    }
    key.error(Problem::Network, &format!("The provider cannot be reached: {cause}"))
}
/// The pieces of a body: not too many, and not too late.
fn pieces(key: Key, r: Response, most: usize, silence: Duration) -> BoxStream<'static, Result<Bytes, ModelError>> {
    stream::unfold(Some((r, 0, key)), move |state| async move {
        let (mut r, read, key) = state?;
        let e = match tokio::time::timeout(silence, r.chunk()).await {
            Err(_) => silent(),
            Ok(Err(e)) => broken(&key, e),
            Ok(Ok(None)) => return None,
            Ok(Ok(Some(b))) if read + b.len() <= most => {
                let read = read + b.len();
                return Some((Ok(b), Some((r, read, key))));
            }
            Ok(Ok(Some(_))) => ModelError::new(Problem::Request, "The provider sent too much."),
        };
        Some((Err(e), None))
    }).boxed()
}
async fn whole(key: &Key, r: Response, most: usize) -> Result<String, ModelError> {
    let mut all = vec![];
    let mut pieces = pieces(key.clone(), r, most, SILENCE);
    while let Some(p) = pieces.next().await {
        all.extend_from_slice(&p?);
    }
    Ok(String::from_utf8_lossy(&all).into_owned())
}

fn retry_after(h: &HeaderMap) -> Option<Duration> {
    let of = |name| h.get(name)?.to_str().ok().map(str::trim);
    if let Some(ms) = of("retry-after-ms").and_then(|v| v.parse::<f64>().ok()) {
        return Duration::try_from_secs_f64(ms / 1000.0).ok();
    }
    let v = of("retry-after")?;
    if let Ok(s) = v.parse::<f64>() {
        return Duration::try_from_secs_f64(s).ok();
    }
    // Or a date.
    let at = SystemTime::from(chrono::DateTime::parse_from_rfc2822(v).ok()?);
    Some(at.duration_since(SystemTime::now()).unwrap_or_default())
}
/// An error of the provider, from the body of a reply that is not a success.
fn refusal(key: &Key, status: u16, text: &str) -> ModelError {
    let v: Value = serde_json::from_str(text).unwrap_or_default();
    // Google puts it into a list.
    let v = v.get(0).unwrap_or(&v);
    if !v.is_object() {
        let text = if text.trim_start().starts_with('<') { "" } else { text.trim() };
        // Without the API there is nothing at this address.
        let problem = if status == 404 { Problem::Request } else { problem(Some(status), "", text) };
        return key.error(problem, &format!("The provider answered with {status}. {text}").trim_end());
    }
    told(key, Some(status), v)
}
/// From `{"error": {"message": .., "code": ..}}` and the like.
fn told(key: &Key, status: Option<u16>, v: &Value) -> ModelError {
    let e = v.get("error").filter(|e| !e.is_null()).unwrap_or(v);
    let texts = [&e["message"], &e["detail"], &v["message"], &v["detail"], e];
    let message = texts.into_iter().find_map(|t| t.as_str().map(String::from)).unwrap_or_else(|| e.to_string());
    let codes: Vec<&str> = [&e["code"], &e["type"], &e["status"]].into_iter().filter_map(Value::as_str).collect();
    // OpenRouter has the status as code.
    let status = status.or_else(|| e["code"].as_u64().or(e["status"].as_u64())?.try_into().ok());
    let mut out = key.error(problem(status, &codes.join(" ").to_lowercase(), &message), &format!("The provider answered: {message}"));
    out.retry_after = e["resets_in_seconds"].as_u64().map(Duration::from_secs);
    out
}
fn problem(status: Option<u16>, code: &str, message: &str) -> Problem {
    let has = |words: &[&str]| words.iter().any(|w| code.contains(w));
    let message = message.to_lowercase();
    let says = |words: &[&str]| words.iter().any(|w| message.contains(w));
    let limit = status == Some(429) || has(&["rate_limit", "resource_exhausted"]);
    let too_long = ["context length", "context_length", "context window", "maximum context", "prompt is too long", "input is too long", "input token count", "reduce the length", "too many tokens"];
    if has(&["insufficient_quota", "usage_limit", "billing", "insufficient_balance"]) || status == Some(402) {
        return Problem::Empty;
    }
    if has(&["context_length", "request_too_large", "string_above_max_length"]) || !limit && (status == Some(413) || says(&too_long)) {
        return Problem::TooLong;
    }
    if has(&["sign_in_required", "invalid_api_key", "authentication", "unauthenticated"]) {
        return Problem::SignIn;
    }
    if has(&["model_not_found"]) {
        return Problem::NoModel;
    }
    match status {
        Some(401 | 403) => Problem::SignIn,
        Some(404) => Problem::NoModel,
        Some(429) => Problem::RateLimit,
        Some(408) => Problem::Server,
        Some(300..500) => Problem::Request,
        Some(_) => Problem::Server,
        None if limit => Problem::RateLimit,
        None if has(&["invalid_request", "unsupported"]) => Problem::Request,
        None => Problem::Server,
    }
}

/// This computer, networks at home, and those like Tailscale, which encrypt by themselves.
fn is_private(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(ip) => ip.is_loopback() || ip.is_private() || (ip.octets()[0] == 100 && ip.octets()[1] & 0xc0 == 64),
        IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local(),
    }
}
struct OnlyPrivate;
impl dns::Resolve for OnlyPrivate {
    fn resolve(&self, name: dns::Name) -> dns::Resolving {
        Box::pin(async move {
            let all = tokio::net::lookup_host((name.as_str(), 0)).await.map_err(|e| format!("its name was not found: {e}"))?;
            let found: Vec<SocketAddr> = all.filter(|a| is_private(a.ip())).collect();
            if found.is_empty() {
                return Err("without encryption, only private addresses can be used".into());
            }
            Ok(Box::new(found.into_iter()) as dns::Addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::dns::Resolve;

    /// Numbers are "found" without asking the network.
    #[tokio::test]
    async fn names_only_lead_to_private_addresses() {
        assert!(OnlyPrivate.resolve("8.8.8.8".parse().unwrap()).await.is_err());
        assert_eq!(OnlyPrivate.resolve("127.0.0.1".parse().unwrap()).await.unwrap().count(), 1);
    }
}
