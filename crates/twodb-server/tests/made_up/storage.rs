//! S3 as far as the server and the website need it. Browsers only get what a bucket with the CORS rules
//! from the README of `webapp/engage` allows.
use axum::{
    Router,
    body::Bytes,
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::net::TcpListener;

#[derive(Default)]
pub struct Files {
    pub all: HashMap<String, Vec<u8>>,
    /// Only this website may use it from a browser.
    pub origin: String,
    /// Makes the next upload slow, so that its progress can be seen.
    pub slow: bool,
}

/// A link to a file that belongs to a sample mail.
pub fn link(name: &str, kind: &str) -> String {
    format!("{}/files/sample/{name}?response-content-type={kind}", super::STORAGE.get().unwrap())
}

pub async fn storage(origin: String) -> (String, Arc<Mutex<Files>>) {
    let mut files = Files { origin, ..Default::default() };
    for (name, bytes) in super::sample::files() {
        files.all.insert(format!("/files/sample/{name}"), bytes);
    }
    let files = Arc::new(Mutex::new(files));
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let app = Router::new().fallback(answer).with_state(files.clone());
    tokio::spawn(async move { axum::serve(l, app).await });
    (url, files)
}

async fn answer(State(files): State<Arc<Mutex<Files>>>, r: Request) -> Response {
    let (head, body) = r.into_parts();
    let origin = head.headers.get(header::ORIGIN).cloned();
    let slow = std::mem::take(&mut files.lock().unwrap().slow) && head.method == Method::PUT;
    let body = if slow { tokio::time::sleep(std::time::Duration::from_millis(700)).await; axum::body::to_bytes(body, usize::MAX).await } else { axum::body::to_bytes(body, usize::MAX).await };
    let mut reply = do_it(&mut files.lock().unwrap(), &head.method, head.uri.path(), head.uri.query().unwrap_or_default(), &head.headers, body.unwrap());
    if let Some(origin) = origin.filter(|o| *o == files.lock().unwrap().origin) {
        for (name, value) in [("access-control-allow-origin", origin), ("access-control-allow-methods", HeaderValue::from_static("GET, PUT")), ("access-control-allow-headers", HeaderValue::from_static("content-type, if-none-match"))] {
            reply.headers_mut().insert(HeaderName::from_static(name), value);
        }
    }
    reply
}

fn do_it(f: &mut Files, method: &Method, path: &str, query: &str, headers: &HeaderMap, body: Bytes) -> Response {
    match *method {
        Method::OPTIONS => StatusCode::OK.into_response(),
        Method::GET if query.contains("list-type=2") => {
            let xml = "<?xml version=\"1.0\"?><ListBucketResult xmlns=\"http://s3.amazonaws.com/doc/2006-03-01/\"><Name>files</Name><MaxKeys>2</MaxKeys><IsTruncated>false</IsTruncated></ListBucketResult>";
            ([(header::CONTENT_TYPE, "application/xml")], xml).into_response()
        }
        Method::PUT if headers.contains_key(header::IF_NONE_MATCH) && f.all.contains_key(path) => StatusCode::PRECONDITION_FAILED.into_response(),
        Method::PUT => {
            f.all.insert(path.into(), body.to_vec());
            StatusCode::OK.into_response()
        }
        Method::HEAD | Method::GET => match f.all.get(path) {
            None => StatusCode::NOT_FOUND.into_response(),
            Some(b) => ([(header::CONTENT_DISPOSITION, "attachment")], b.clone()).into_response(),
        },
        _ => {
            f.all.remove(path);
            StatusCode::NO_CONTENT.into_response()
        }
    }
}
