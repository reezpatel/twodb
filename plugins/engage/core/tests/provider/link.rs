use axum::{Router, extract::State, http::{HeaderMap, StatusCode, Uri}, response::{IntoResponse, Response}};
use engage_core::{Http, provider::{ProviderError, link::{Fetched, fetch}}};
use std::sync::{Arc, Mutex};

const ICS: &str = "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n";
type Seen = Arc<Mutex<Vec<String>>>;

async fn answer(State(seen): State<Seen>, uri: Uri, h: HeaderMap) -> Response {
    seen.lock().unwrap().push(uri.to_string());
    let has = |n: &str| h.get(n).map(|v| v.to_str().unwrap().to_string());
    let to = |code: u16, to: &str| (StatusCode::from_u16(code).unwrap(), [("location", to.to_string())]).into_response();
    match uri.path() {
        "/fine" if has("if-none-match").as_deref() == Some("\"1\"") => StatusCode::NOT_MODIFIED.into_response(),
        "/fine" => ([("etag", "\"1\""), ("last-modified", "Mon, 01 Jan 2024 00:00:00 GMT")], ICS).into_response(),
        "/dated" if has("if-modified-since").as_deref() == Some("Mon, 01 Jan 2024 00:00:00 GMT") => StatusCode::NOT_MODIFIED.into_response(),
        "/dated" => ([("last-modified", "Mon, 01 Jan 2024 00:00:00 GMT"), ("content-type", "text/html; charset=utf-8")], ICS).into_response(),
        "/wednesday" if has("if-modified-since").as_deref() == Some("Wed, 03 Jan 2024 00:00:00 GMT") => StatusCode::NOT_MODIFIED.into_response(),
        "/wednesday" => ([("last-modified", "Wed, 03 Jan 2024 00:00:00 GMT")], ICS).into_response(),
        "/page" => ([("content-type", "text/html")], "please sign in").into_response(),
        "/page2" => ([("content-type", "text/calendar")], "\r\n <!doctype html>").into_response(),
        "/huge" => ([("content-type", "text/calendar")], vec![b'a'; (20 << 20) + 1]).into_response(),
        // Without telling the size first.
        "/endless" => {
            let parts = futures_util::stream::repeat_with(|| Ok::<_, std::io::Error>(vec![b'a'; 1 << 20]));
            axum::body::Body::from_stream(parts).into_response()
        }
        "/full" => vec![b'a'; 20 << 20].into_response(),
        "/not-modified" => StatusCode::NOT_MODIFIED.into_response(),
        "/private" => to(302, "http://169.254.169.254/latest"),
        "/file" => to(302, "file:///etc/passwd"),
        "/nowhere" => StatusCode::FOUND.into_response(),
        "/busy" => (StatusCode::TOO_MANY_REQUESTS, [("retry-after", "77")]).into_response(),
        p => {
            if let Some(n) = p.strip_prefix("/hop/").and_then(|n| n.parse::<u32>().ok()) {
                return if n == 0 { ICS.into_response() } else { to([301, 302, 303, 307, 308][n as usize % 5], &format!("../hop/{}", n - 1)) };
            }
            StatusCode::from_u16(p[1..].parse().unwrap()).unwrap().into_response()
        }
    }
}

#[tokio::test]
async fn calendar_links() {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let at = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
    let seen = Seen::default();
    tokio::spawn(axum::serve(l, Router::new().fallback(answer).with_state(seen.clone())).into_future());
    let http = Http::new(&["127.0.0.1".into()]).unwrap();
    let get = async |path: &str, etag: Option<&str>| fetch(&http, &format!("{at}{path}"), etag).await;
    let ics = |etag: Option<&str>| Ok(Fetched::Calendar { bytes: ICS.into(), etag: etag.map(String::from) });

    assert_eq!(get("/fine", None).await, ics(Some("\"1\"")));
    // A name that leads here, as this computer's own often does. It is only known once it is looked up.
    let name = std::fs::read_to_string("/proc/sys/kernel/hostname").unwrap_or_default().trim().to_string();
    let found: Vec<_> = tokio::net::lookup_host((&*name, 0)).await.map(|f| f.collect()).unwrap_or_default();
    if !found.is_empty() && found.iter().all(|a| a.ip().is_loopback()) {
        let e = fetch(&http, &format!("{}/fine", at.replace("127.0.0.1", &name)), None).await;
        assert_eq!(e, Err(ProviderError::Refused { why: "This address is in the network of the server.".into() }));
    } else {
        eprintln!("skipped: {name} does not lead here");
    }
    assert_eq!(get("/fine", Some("\"1\"")).await, Ok(Fetched::NotModified));
    assert_eq!(get("/fine", Some("\"0\"")).await, ics(Some("\"1\"")));
    let date = "Mon, 01 Jan 2024 00:00:00 GMT";
    assert_eq!(get("/dated", None).await, ics(Some(date)), "it is a calendar, whatever the server calls it");
    assert_eq!(get("/dated", Some(date)).await, Ok(Fetched::NotModified));
    let date = "Wed, 03 Jan 2024 00:00:00 GMT";
    assert_eq!(get("/wednesday", None).await, ics(Some(date)));
    assert_eq!(get("/wednesday", Some(date)).await, Ok(Fetched::NotModified), "it begins like a weak etag, but is a date");
    assert_eq!(get("/hop/5", None).await, ics(None));
    assert!(matches!(get("/full", None).await, Ok(Fetched::Calendar { bytes, .. }) if bytes.len() == 20 << 20));

    for (path, says) in [
        ("/hop/6", "without an end"), ("/page", "web page"), ("/page2", "web page"), ("/huge", "20 MB"), ("/endless", "20 MB"), ("/private", "network of the server"),
        ("/file", "not a web address"), ("/nowhere", "does not say which"), ("/401", "sign-in"), ("/403", "sign-in"), ("/404", "no calendar"), ("/410", "no calendar"), ("/400", "(400)"), ("/not-modified", "(304)"),
    ] {
        let e = get(path, None).await;
        assert!(matches!(&e, Err(ProviderError::Refused { why }) if why.contains(says) && !why.contains(path)), "{path}: {:?}", e.map(|_| ()));
    }
    assert_eq!(get("/busy", None).await, Err(ProviderError::Later { seconds: 77 }));
    assert_eq!(get("/503", None).await, Err(ProviderError::Later { seconds: 3600 }));
    assert!(matches!(get("/500", None).await, Err(ProviderError::Connection { .. })));

    // `webcal` is https, which this server does not speak. It must not fall back.
    seen.lock().unwrap().clear();
    let secret = fetch(&http, &format!("{}/fine?secret", at.replace("http", "webcal")), None).await.unwrap_err();
    assert!(matches!(&secret, ProviderError::Connection { why } if !why.contains("secret")), "{secret:?}");
    assert!(seen.lock().unwrap().is_empty());
    for own in ["http://10.0.0.1/", "webcal://localhost/", "ftp://a/b", "", "nothing"] {
        assert!(matches!(fetch(&http, own, None).await, Err(ProviderError::Refused { .. })), "{own}");
    }
}
