//! Requests to the server.
use bytes::Bytes;
use reqwest::{Client, Response, StatusCode, Url, header};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{collections::VecDeque, marker::PhantomData, time::Duration};
use twodb_contract::{Error, Result, SpaceId};

/// The server gives up after 60 seconds.
const CALL_LIMIT: Duration = Duration::from_secs(75);
/// A stream says something at least every 30 seconds, and a file arrives all the time.
const SILENCE: Duration = Duration::from_secs(90);
/// A page of a sync has a few megabytes, and edits up to 64.
const SYNC_LIMIT: Duration = Duration::from_secs(10 * 60);

/// The network, or a server that is not itself at the moment. Never a reason to delete anything.
pub(crate) const UNREACHABLE: &str = "server.unreachable";
pub(crate) const FAILED: &str = "server.failed";
pub(crate) const WRONG_CERTIFICATE: &str = "server.wrong_certificate";

pub(crate) struct Http {
    client: Client,
    /// For sending much: with the other one, all of it would have to be sent within `SILENCE`.
    patient: Client,
}
/// In the slowest network, so much is sent in time.
const MUCH: usize = 256 * 1024;

pub(crate) struct Synced {
    pub reply: Vec<u8>,
    /// The clock of the server, in milliseconds since 1970.
    pub server_time: Option<i64>,
}

fn is_local(host: &str) -> bool {
    ["localhost", "127.0.0.1", "[::1]"].contains(&host)
}
/// A link to the file storage, which the server has made.
fn safe(link: &str) -> Result<Url> {
    let url = Url::parse(link).map_err(failed)?;
    match url.scheme() {
        "https" => Ok(url),
        "http" if url.host_str().is_some_and(is_local) => Ok(url),
        _ => Err(Error::new(
            "address.insecure",
            "The file storage of the server does not use https://. Others in the network could read the file.",
        )),
    }
}

/// Turns what a user types into the address of a server: `twodb.example.com` -> `https://twodb.example.com`.
pub(crate) fn clean_address(typed: &str) -> Result<String> {
    let wrong = || Error::new("address.invalid", "This is not the address of a server. It looks like https://twodb.example.com.");
    let typed = typed.trim();
    let full = if typed.contains("://") {
        typed.to_string()
    } else {
        let host = typed.split(['/', ':']).next().unwrap_or_default();
        format!("{}://{typed}", if is_local(host) { "http" } else { "https" })
    };
    let url = Url::parse(&full).map_err(|_| wrong())?;
    let host = url.host_str().filter(|h| !h.is_empty()).ok_or_else(wrong)?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(wrong());
    }
    match url.scheme() {
        "https" => {}
        "http" if is_local(host) => {}
        "http" => {
            return Err(Error::new(
                "address.insecure",
                "The address must start with https://. Otherwise others in the network could read everything.",
            ));
        }
        _ => return Err(wrong()),
    }
    Ok(url.origin().ascii_serialization())
}

fn unreachable(e: reqwest::Error) -> Error {
    // A link to a file is a password, so no address in the log.
    let detail = format!("{:?}", e.without_url());
    let e = match detail.contains("InvalidCertificate") {
        true => Error::new(WRONG_CERTIFICATE, "This is not the right server, or its certificate is not valid. Nothing was sent."),
        false => Error::new(UNREACHABLE, "The server cannot be reached."),
    };
    Error { detail: Some(detail), ..e }
}
pub(crate) fn failed(detail: impl std::fmt::Display) -> Error {
    Error { detail: Some(detail.to_string()), ..Error::new(FAILED, "The server does not answer as it should.") }
}

#[derive(Deserialize)]
struct Reply {
    jsonrpc: Option<String>,
    #[serde(default)]
    result: Value,
    error: Option<Problem>,
    /// Of a piece of a stream.
    method: Option<String>,
    #[serde(default)]
    params: Value,
}
#[derive(Deserialize)]
struct Problem {
    message: String,
    data: Option<Code>,
}
#[derive(Deserialize)]
struct Code {
    code: String,
    data: Option<Value>,
}
impl Problem {
    fn into_error(self) -> Error {
        match self.data {
            Some(d) => Error { data: d.data, ..Error::new(d.code, self.message) },
            None => failed(self.message),
        }
    }
}
/// What it says went wrong, also if it is not our server that answers.
async fn refused(r: Response) -> Error {
    let status = r.status();
    match r.bytes().await.map(|b| serde_json::from_slice::<Reply>(&b)) {
        Ok(Ok(Reply { error: Some(e), .. })) => e.into_error(),
        _ => failed(status),
    }
}

impl Http {
    pub fn new() -> Result<Http> {
        Ok(Http { client: Http::client(Some(SILENCE))?, patient: Http::client(None)? })
    }
    fn client(silence: Option<Duration>) -> Result<Client> {
        let b = Client::builder().redirect(reqwest::redirect::Policy::none()).connect_timeout(Duration::from_secs(10));
        let b = if let Some(s) = silence { b.read_timeout(s) } else { b };
        #[cfg(target_os = "android")]
        let b = {
            let roots = webpki_root_certs::TLS_SERVER_ROOT_CERTS.iter().map(|c| reqwest::Certificate::from_der(c));
            let b = b.tls_certs_only(roots.collect::<Result<Vec<_>, _>>().map_err(Error::internal)?);
            // An open connection wakes the radio with each sign of life, also while the phone has stopped the app. Streams notice
            // by their silence that they are dead.
            b.tcp_keepalive(None).pool_idle_timeout(Duration::from_secs(20))
        };
        b.build().map_err(Error::internal)
    }

    fn request(
        &self,
        server: &str,
        key: Option<&str>,
        method: &str,
        params: Value,
        spaces: &[SpaceId],
        session: Option<&str>,
    ) -> reqwest::RequestBuilder {
        let mut body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params });
        if !spaces.is_empty() {
            body["scope"] = json!({ "spaces": spaces });
        }
        if let Some(s) = session {
            body["session"] = s.into();
        }
        let r = self.client.post(format!("{server}/api/rpc")).body(body.to_string());
        if let Some(key) = key { r.bearer_auth(key) } else { r }
    }
    pub async fn call(
        &self,
        server: &str,
        key: Option<&str>,
        method: &str,
        params: Value,
        spaces: &[SpaceId],
        session: Option<&str>,
    ) -> Result<Value> {
        let r = self.request(server, key, method, params, spaces, session).timeout(CALL_LIMIT).send().await.map_err(unreachable)?;
        if !r.status().is_success() {
            return Err(refused(r).await);
        }
        let reply: Reply = serde_json::from_slice(&r.bytes().await.map_err(unreachable)?).map_err(failed)?;
        match reply.error {
            Some(e) => Err(e.into_error()),
            // Any other JSON would look like a method that gives nothing back.
            None if reply.jsonrpc.as_deref() != Some("2.0") => Err(failed("this is no reply to a call")),
            None => Ok(reply.result),
        }
    }
    pub async fn stream<T: DeserializeOwned>(
        &self,
        server: &str,
        key: &str,
        method: &str,
        params: Value,
        spaces: &[SpaceId],
    ) -> Result<Pieces<T>> {
        let r = self.request(server, Some(key), method, params, spaces, None).send().await.map_err(unreachable)?;
        let streams = r.headers().get(header::CONTENT_TYPE).is_some_and(|t| t.as_bytes().starts_with(b"text/event-stream"));
        if !r.status().is_success() || !streams {
            return Err(refused(r).await);
        }
        Ok(Pieces { from: Some(r), waiting: vec![], ready: VecDeque::new(), piece: PhantomData })
    }

    /// One request of `db_sync::Device`. The error also has the status, as only 401 can mean that the key was
    /// taken away.
    pub async fn sync(&self, server: &str, key: &str, request: Vec<u8>) -> Result<Synced, (Error, StatusCode)> {
        let lost = |e| (unreachable(e), StatusCode::OK);
        let client = if request.len() < MUCH { &self.client } else { &self.patient };
        let r = client.post(format!("{server}/api/sync")).bearer_auth(key).body(request).timeout(SYNC_LIMIT).send().await.map_err(lost)?;
        let status = r.status();
        if status != StatusCode::OK {
            return Err((refused(r).await, status));
        }
        let date = r.headers().get(header::DATE).and_then(|d| httpdate::parse_http_date(d.to_str().ok()?).ok());
        let server_time = date.and_then(|d| Some(d.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64));
        Ok(Synced { reply: r.bytes().await.map_err(lost)?.to_vec(), server_time })
    }

    /// Below `/api/auth`, where errors look simpler.
    pub async fn auth<T: DeserializeOwned>(&self, server: &str, path: &str, body: Value) -> Result<T> {
        let r =
            self.client.post(format!("{server}/api/auth/{path}")).header(header::CONTENT_TYPE, "application/json").body(body.to_string());
        let r = r.timeout(CALL_LIMIT).send().await.map_err(unreachable)?;
        let (status, body) = (r.status(), r.bytes().await.map_err(unreachable)?);
        if status.is_success() {
            serde_json::from_slice(&body).map_err(failed)
        } else {
            Err(serde_json::from_slice::<Error>(&body).unwrap_or_else(|_| failed(status)))
        }
    }

    pub async fn asset_bytes(&self, url: &str, max: usize) -> Result<(Vec<u8>, String)> {
        let mut response = self.get(url).await?;
        let kind =
            response.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_owned();
        let mut bytes = Vec::new();
        while let Some(part) = next_bytes(&mut response).await? {
            if bytes.len() + part.len() > max {
                return Err(Error::new("keeper.asset_too_large", "This image is larger than the app's cache limit."));
            }
            bytes.extend_from_slice(&part);
        }
        Ok((bytes, kind))
    }

    pub async fn get(&self, url: &str) -> Result<Response> {
        let r = self.client.get(safe(url)?).send().await.map_err(unreachable)?;
        if r.status().is_success() { Ok(r) } else { Err(failed(format!("the file storage says {}", r.status()))) }
    }
    /// `body` is streamed as `kind`, unless the signed link already includes Content-Type.
    pub async fn put(&self, url: &str, headers: &[(String, String)], body: reqwest::Body, kind: &str) -> Result<StatusCode> {
        let mut r = self.patient.put(safe(url)?).body(body);
        for (name, value) in headers {
            r = r.header(name, value);
        }
        if !kind.is_empty() && !headers.iter().any(|(name, _)| name.eq_ignore_ascii_case(header::CONTENT_TYPE.as_str())) {
            r = r.header(header::CONTENT_TYPE, kind);
        }
        Ok(r.send().await.map_err(unreachable)?.status())
    }
}
/// How long the server asks to wait.
pub(crate) trait Asked {
    fn wait(&self) -> Duration;
}
impl Asked for Error {
    fn wait(&self) -> Duration {
        let seconds = self.data.as_ref().and_then(|d| d["seconds"].as_u64()).filter(|_| self.code == "too_many_requests");
        Duration::from_secs(seconds.unwrap_or(0).min(3600))
    }
}
pub(crate) async fn next_bytes(r: &mut Response) -> Result<Option<Bytes>> {
    r.chunk().await.map_err(unreachable)
}

/// What a method with `stream` gives back: `while let Some(piece) = pieces.next().await { piece?; }`. It
/// stops when this is dropped.
pub struct Pieces<T> {
    from: Option<Response>,
    /// The start of a line.
    waiting: Vec<u8>,
    ready: VecDeque<Result<T>>,
    piece: PhantomData<fn() -> T>,
}
impl<T: DeserializeOwned> Pieces<T> {
    pub async fn next(&mut self) -> Option<Result<T>> {
        loop {
            if let Some(r) = self.ready.pop_front() {
                return Some(r);
            }
            let got = next_bytes(self.from.as_mut()?).await;
            match got {
                Ok(Some(bytes)) => self.read(&bytes),
                // Without the last message, nobody knows whether that was all.
                Ok(None) => self.end(Some(failed("the stream ended too early"))),
                Err(e) => self.end(Some(e)),
            }
        }
    }
    fn end(&mut self, e: Option<Error>) {
        self.from = None;
        self.ready.extend(e.map(Err));
    }
    /// Server-sent events: each has one line that starts with `data:`. Everything else is there to keep the
    /// connection open.
    fn read(&mut self, bytes: &[u8]) {
        self.waiting.extend_from_slice(bytes);
        let Some(end) = self.waiting.iter().rposition(|b| *b == b'\n') else { return };
        let rest = self.waiting.split_off(end + 1);
        for line in std::mem::replace(&mut self.waiting, rest).split(|b| *b == b'\n') {
            let Some(data) = line.strip_prefix(b"data:") else { continue };
            match serde_json::from_slice::<Reply>(data) {
                Ok(Reply { method: Some(_), mut params, .. }) => match serde_json::from_value(params["piece"].take()) {
                    Ok(piece) => self.ready.push_back(Ok(piece)),
                    Err(e) => return self.end(Some(failed(e))),
                },
                Ok(Reply { error, .. }) => return self.end(error.map(Problem::into_error)),
                Err(e) => return self.end(Some(failed(e))),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        for (typed, clean) in [
            ("twodb.example.com", "https://twodb.example.com"),
            (" https://twodb.example.com/sign-in?x=1 ", "https://twodb.example.com"),
            ("twodb.example.com:8443/", "https://twodb.example.com:8443"),
            ("localhost:4000", "http://localhost:4000"),
            ("http://127.0.0.1:4000", "http://127.0.0.1:4000"),
        ] {
            assert_eq!(clean_address(typed).as_deref(), Ok(clean));
        }
        for (typed, code) in [
            ("", "address.invalid"),
            ("ftp://a.b", "address.invalid"),
            ("https://me:pw@a.b", "address.invalid"),
            ("http://twodb.example.com", "address.insecure"),
            ("http://localhost.example.com", "address.insecure"),
        ] {
            assert_eq!(clean_address(typed).unwrap_err().code, code, "{typed}");
        }
    }

    #[test]
    fn links_to_files() {
        for good in ["https://s3.example.com/a?b", "http://localhost:9000/a", "http://127.0.0.1/a", "http://[::1]/a"] {
            assert!(safe(good).is_ok(), "{good}");
        }
        for (bad, code) in
            [("http://s3.example.com/a", "address.insecure"), ("file:///etc/passwd", "address.insecure"), ("", FAILED), ("<html>", FAILED)]
        {
            assert_eq!(safe(bad).unwrap_err().code, code, "{bad}");
        }
    }

    #[test]
    fn how_long_the_server_asks_to_wait() {
        let e = |code: &'static str, data| Error { data, ..Error::new(code, "") }.wait().as_secs();
        assert_eq!(e("too_many_requests", Some(json!({ "seconds": 7 }))), 7);
        assert_eq!(e("too_many_requests", Some(json!({ "seconds": u64::MAX }))), 3600);
        assert_eq!((e("too_many_requests", None), e("other", Some(json!({ "seconds": 7 })))), (0, 0));
    }

    #[test]
    fn events_that_arrive_in_parts() {
        let text = ": hello\n\ndata: {\"method\":\"kernel.piece\",\"params\":{\"id\":1,\"piece\":\"é\"}}\n\ndata: {\"method\":\"kernel.piece\",\"params\":{\"piece\":\"b\"}}\n\ndata: {\"id\":1,\"error\":{\"code\":-32000,\"message\":\"no\",\"data\":{\"code\":\"a.b\",\"data\":{\"most\":2}}}}\n\n";
        for size in 1..text.len() {
            let mut p = Pieces::<String> { from: None, waiting: vec![], ready: VecDeque::new(), piece: PhantomData };
            text.as_bytes().chunks(size).for_each(|c| p.read(c));
            let error = Error { data: Some(json!({ "most": 2 })), ..Error::new("a.b", "no") };
            assert_eq!(p.ready, [Ok("é".to_string()), Ok("b".to_string()), Err(error)]);
        }
    }
}
