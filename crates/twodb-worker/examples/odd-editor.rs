//! Takes the place of code-server in tests: tells what it gets.
use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{Request, WebSocketUpgrade, ws::Message},
    http::header,
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::{Map, Value, json};

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let after = |name: &str| args.iter().position(|a| a == name).map(|i| args[i + 1].clone()).unwrap();
    if std::env::var_os("ODD_BROKEN").is_some() {
        eprintln!("the editor is broken");
        std::process::exit(3);
    }
    let started = args.clone();
    let tell = async move |r: Request| -> Response {
        let (p, body) = r.into_parts();
        let headers: Map<String, Value> = p.headers.iter().map(|(k, v)| (k.to_string(), v.to_str().unwrap_or_default().into())).collect();
        let secret = std::env::var_os("TWODB_SECRET").is_some();
        let body = to_bytes(body, usize::MAX).await.unwrap();
        let v = json!({ "method": p.method.as_str(), "uri": p.uri.to_string(), "headers": headers, "body": body.len(), "args": started, "pid": std::process::id(), "secret": secret });
        ([("service-worker-allowed", "/"), ("content-security-policy", "script-src 'self'"), ("keep-alive", "timeout=5")], Json(v)).into_response()
    };
    let ws = async |ws: WebSocketUpgrade| {
        ws.max_message_size(64 << 20).on_upgrade(async |mut s| {
            while let Some(Ok(m)) = s.recv().await {
                if matches!(m, Message::Text(_) | Message::Binary(_)) && s.send(m).await.is_err() {
                    break;
                }
            }
        })
    };
    let page = async || ([(header::CONTENT_TYPE, "text/html")], "<!doctype html><title>Editor</title><h1>The editor</h1><script src=\"./script.js\"></script>");
    // Says where it is, and whether it gets a cookie of the page around it.
    let script = async || {
        let text = "const p=document.createElement('p');p.textContent='cookies:'+document.cookie+' folder:'+new URLSearchParams(location.search).get('folder');document.body.append(p);\
            const w=new WebSocket(location.href.replace('http','ws').replace(/\\/\\?.*/,'/ws'));w.onopen=()=>w.send('over a socket');w.onmessage=m=>{const q=document.createElement('p');q.textContent=m.data;document.body.append(q)}";
        ([(header::CONTENT_TYPE, "text/javascript")], text)
    };
    let big = async || Body::from(vec![b'x'; 30 << 20]);
    let app = Router::new().route("/ws", get(ws)).route("/", get(page)).route("/script.js", get(script)).route("/big", get(big)).fallback(tell);
    let listener = tokio::net::UnixListener::bind(after("--socket")).unwrap();
    axum::serve(listener, app).await.unwrap();
}
