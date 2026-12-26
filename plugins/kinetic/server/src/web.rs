//! The HTTP step.
use crate::{Cx, credentials, engine::Fail};
use base64::{Engine, prelude::BASE64_STANDARD};
use futures_util::StreamExt;
use kinetic_api::*;
use kinetic_core::{MOST_VALUE, words::{self, Around}};
use reqwest::{Method, Url, header::{HeaderMap, HeaderName, HeaderValue}};
use serde_json::{Map, Value, json};
use std::{collections::BTreeMap, time::Duration};
use twodb_sdk::prelude::*;

const REDIRECTS: usize = 5;

pub struct Ask<'a> {
    pub method: &'a str,
    pub url: &'a str,
    pub headers: &'a BTreeMap<String, String>,
    pub query: &'a BTreeMap<String, String>,
    pub body: Option<&'a Value>,
    pub credential: Option<Id<Credential>>,
    pub any_status: bool,
}

/// Every occurrence as `***`, also as the parts of a header.
pub fn hidden(text: &str, secrets: &[String]) -> String {
    secrets.iter().filter(|s| s.len() >= 4).fold(text.to_string(), |t, s| if t.contains(&**s) { t.replace(&**s, "***") } else { t })
}
pub fn hide(v: &mut Value, secrets: &[String]) {
    match v {
        Value::String(s) => *s = hidden(s, secrets),
        Value::Array(all) => all.iter_mut().for_each(|v| hide(v, secrets)),
        Value::Object(o) => {
            let names: Vec<String> = o.keys().filter(|k| hidden(k, secrets) != **k).cloned().collect();
            for n in names {
                if let Some(v) = o.remove(&n) {
                    o.insert(hidden(&n, secrets), v);
                }
            }
            o.values_mut().for_each(|v| hide(v, secrets));
        }
        _ => {}
    }
}

pub fn host_fits(url: &Url, hosts: &[String]) -> bool {
    let Some(host) = url.host_str() else { return false };
    let host = host.to_ascii_lowercase();
    let with_port = url.port().map(|p| format!("{host}:{p}"));
    hosts.iter().map(|h| h.trim().to_ascii_lowercase()).any(|h| h == host || Some(&h) == with_port.as_ref())
}

/// The header of a credential, and what must not be shown.
fn sign_in(how: &How, secret: &str) -> Result<(HeaderName, HeaderValue, Vec<String>), String> {
    let bad = |_| "The secret of this credential cannot be sent in a header.".to_string();
    let mut hide = vec![secret.to_string()];
    let (name, value) = match how {
        How::Bearer => (reqwest::header::AUTHORIZATION, format!("Bearer {secret}")),
        How::Basic { user } => {
            let both = BASE64_STANDARD.encode(format!("{user}:{secret}"));
            hide.push(both.clone());
            (reqwest::header::AUTHORIZATION, format!("Basic {both}"))
        }
        How::Header { name } => (HeaderName::from_bytes(name.as_bytes()).map_err(|_| format!("\"{name}\" is no name of a header."))?, secret.to_string()),
        How::Plain => return Err("This credential is only for signatures, code and commands.".into()),
    };
    let mut value = HeaderValue::from_str(&value).map_err(bad)?;
    value.set_sensitive(true);
    Ok((name, value, hide))
}

pub async fn ask(cx: &Cx, a: Ask<'_>, around: &Around, seed: &str, shown: &mut Option<Value>, secrets: &mut Vec<String>) -> Result<Value, Fail> {
    fn wrong(text: impl Into<String>) -> Fail {
        Fail::for_good(text)
    }
    let text = |t: &str| words::text(t, around).map_err(Fail::for_good);
    let method = Method::from_bytes(a.method.as_bytes()).map_err(|_| wrong("This method does not exist."))?;
    let mut url = Url::parse(text(a.url)?.trim()).map_err(|e| wrong(format!("This is no address: {e}")))?;
    let query: Vec<(&String, String)> = a.query.iter().map(|(k, v)| Ok::<_, Fail>((k, text(v)?))).collect::<Result<_, _>>()?;
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    let mut headers = HeaderMap::new();
    let mut seen = Map::new();
    for (k, v) in a.headers {
        let v = text(v)?;
        seen.insert(k.clone(), v.clone().into());
        let name = HeaderName::from_bytes(k.trim().as_bytes()).map_err(|_| wrong(format!("\"{k}\" is no name of a header.")))?;
        headers.insert(name, HeaderValue::from_str(&v).map_err(|_| wrong(format!("The value of the header \"{k}\" has characters that cannot be sent.")))?);
    }
    let body = a.body.map(|b| words::fill_all(b, around).map_err(Fail::for_good)).transpose()?;
    *shown = Some(json!({ "method": a.method, "url": url.as_str(), "headers": seen, "body": body }));
    // So that a service that knows this header does it only once.
    if !["GET", "HEAD"].contains(&a.method) && !headers.contains_key("idempotency-key") {
        headers.insert("idempotency-key", HeaderValue::from_str(seed).map_err(|_| wrong("The id of the step is wrong."))?);
    }
    if !headers.contains_key(reqwest::header::USER_AGENT) {
        headers.insert(reqwest::header::USER_AGENT, HeaderValue::from_static("TwoDB-Kinetic"));
    }
    let bytes = match &body {
        None => None,
        // A text is sent as it is, e.g. for a form.
        Some(Value::String(s)) => Some(s.clone().into_bytes()),
        Some(v) => {
            headers.entry(reqwest::header::CONTENT_TYPE).or_insert(HeaderValue::from_static("application/json"));
            Some(serde_json::to_vec(v).map_err(|e| wrong(e.to_string()))?)
        }
    };
    let mut signed = None;
    if let Some(id) = a.credential {
        let (row, secret) = credentials::secret(cx, id).await?.ok_or_else(|| wrong("The credential of this step does not exist any more."))?;
        let how = row.how.0.unwrap_or(How::Plain);
        let (name, value, hide) = sign_in(&how, &secret).map_err(Fail::for_good)?;
        secrets.extend(hide);
        if !host_fits(&url, &row.hosts.0) {
            return Err(wrong(format!("The credential \"{}\" may not be sent to {}.", row.name, url.host_str().unwrap_or("this address"))));
        }
        signed = Some((name, value, row.hosts.0));
    }

    let (mut method, mut bytes) = (method, bytes);
    let first = url.clone();
    for n in 0.. {
        let mut request = cx.http().request(method.clone(), url.as_str())?.headers(headers.clone()).timeout(Duration::from_secs(25 * 60));
        if let Some((name, value, hosts)) = &signed
            && host_fits(&url, hosts)
        {
            request = request.header(name, value);
        }
        if let Some(b) = &bytes {
            request = request.body(b.clone());
        }
        let reply = request.send().await.map_err(|e| Fail::new(why(&e)))?;
        let status = reply.status();
        if status.is_redirection()
            && let Some(to) = reply.headers().get(reqwest::header::LOCATION).and_then(|l| l.to_str().ok())
        {
            if n >= REDIRECTS {
                return Err(wrong("The address leads on to others again and again."));
            }
            let next = url.join(to).map_err(|_| wrong("The server leads on to a wrong address."))?;
            if [301, 302, 303].contains(&status.as_u16()) && method != Method::GET && method != Method::HEAD {
                (method, bytes) = (Method::GET, None);
            }
            // What was written for one server is not for another.
            if next.origin() != url.origin() {
                for h in ["authorization", "cookie", "proxy-authorization", "x-api-key"] {
                    headers.remove(h);
                }
            }
            if first.scheme() == "https" && next.scheme() != "https" {
                return Err(wrong("The server leads on to an address without encryption."));
            }
            url = next;
            continue;
        }
        let head: Map<String, Value> =
            reply.headers().iter().filter(|(k, _)| **k != reqwest::header::SET_COOKIE).map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into())).collect();
        let is_json = reply.headers().get(reqwest::header::CONTENT_TYPE).and_then(|t| t.to_str().ok()).is_some_and(|t| t.contains("json"));
        let pause = reply.headers().get(reqwest::header::RETRY_AFTER).and_then(|r| r.to_str().ok()?.trim().parse::<i64>().ok()).filter(|s| (0..=86_400).contains(s));
        let mut all = vec![];
        let mut pieces = reply.bytes_stream();
        while let Some(piece) = pieces.next().await {
            all.extend_from_slice(&piece.map_err(|e| Fail::new(why(&e)))?);
            if all.len() > MOST_VALUE {
                return Err(wrong("The answer has more than 1 MB."));
            }
        }
        let body = match serde_json::from_slice(&all) {
            Ok(v) if is_json => v,
            _ => match String::from_utf8(all) {
                Ok(s) => Value::String(s),
                Err(e) => json!({ "base64": BASE64_STANDARD.encode(e.as_bytes()) }),
            },
        };
        if !status.is_success() && !a.any_status {
            let said = match &body {
                Value::String(s) => s.clone(),
                v => v.to_string(),
            };
            let code = status.as_u16();
            let again = status.is_server_error() || code == 429 || code == 408;
            return Err(Fail { text: format!("The server answered with {status}: {}", crate::short(said.trim(), 500)), again, pause: pause.filter(|_| code == 429 || code == 503).map(|s| s * 1000) });
        }
        return Ok(json!({ "status": status.as_u16(), "headers": head, "body": body }));
    }
    unreachable!("the loop ends by itself")
}
fn why(e: &reqwest::Error) -> String {
    // Without the address, as it could have a secret in it.
    let mut text = if e.is_connect() { "The server cannot be reached".to_string() } else if e.is_timeout() { "The server did not answer in time".into() } else { "The request did not work".into() };
    let mut inner: Option<&dyn std::error::Error> = std::error::Error::source(e);
    let mut last = None;
    while let Some(i) = inner {
        last = Some(i.to_string());
        inner = i.source();
    }
    if let Some(l) = last {
        text += &format!(": {l}");
    }
    text + "."
}
