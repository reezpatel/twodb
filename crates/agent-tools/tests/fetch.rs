mod common;
use common::*;
use serde_json::json;
use std::{sync::{Arc, atomic::{AtomicUsize, Ordering}}, time::{Duration, Instant}};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

/// A small server. Gives its address and counts the requests.
async fn server() -> (String, Arc<AtomicUsize>) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (at, count) = (format!("http://{}", l.local_addr().unwrap()), Arc::new(AtomicUsize::new(0)));
    let counter = count.clone();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = l.accept().await.unwrap();
            counter.fetch_add(1, Ordering::SeqCst);
            tokio::spawn(async move {
                let mut head = vec![];
                while !head.ends_with(b"\r\n\r\n") {
                    head.push(s.read_u8().await?);
                }
                let path = String::from_utf8_lossy(&head).split(' ').nth(1).unwrap().to_owned();
                let ok = |kind: &str, body: &[u8]| [format!("HTTP/1.1 200 OK\r\ncontent-type: {kind}\r\nconnection: close\r\n\r\n").as_bytes(), body].concat();
                let to = |to: &str| format!("HTTP/1.1 302 Found\r\nlocation: {to}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").into_bytes();
                let hop = path.strip_prefix("/hop/").and_then(|n| n.parse::<u32>().ok());
                let reply = match &path[..] {
                    "/page" => ok("text/html; charset=utf-8", "<html><head><title>T</title><style>.x{}</style></head><body><h1>Tïtle</h1>\
                        <script>bad()</script><p>A <a href=\"/x\">link</a></p><img src=\"data:image/png;base64,AAAA\"></body></html>".as_bytes()),
                    "/latin" => ok("text/html", b"<meta charset=\"iso-8859-1\"><p>caf\xe9</p>"),
                    "/utf16" => ok("text/plain; charset=utf-16le", b"h\0i\0"),
                    "/json" => ok("application/json", b"{\"a\": \"<b>\"}"),
                    "/image" => ok("text/plain", PNG),
                    "/pdf" => ok("application/pdf", b"%PDF-1.7\n"),
                    "/long" => ok("text/plain", "word \n".repeat(20_000).as_bytes()),
                    "/huge" => ok("text/plain", &vec![b'a'; 7_000_000]),
                    "/deep" => ok("text/html", "<div>".repeat(200_000).as_bytes()),
                    "/missing" => b"HTTP/1.1 404 Not Found\r\ncontent-length: 7\r\nconnection: close\r\n\r\nno page".to_vec(),
                    "/file" => to("file:///etc/passwd"),
                    "/hang" => return { tokio::time::sleep(Duration::from_secs(100)).await; std::io::Result::Ok(()) },
                    _ => match hop {
                        Some(0) => to("/page"),
                        Some(n) => to(&format!("{}", n - 1)),
                        None => ok("text/plain", path.as_bytes()),
                    },
                };
                s.write_all(&reply).await?;
                s.shutdown().await
            });
        }
    });
    (at, count)
}

#[tokio::test]
async fn pages() {
    let (at, _) = server().await;
    let b = bench();
    let get = |p: &str| json!({ "url": format!("{at}{p}") });
    let text = b.ok("fetch", get("/page")).await;
    has(&text, "# Tïtle");
    has(&text, "[link](/x)");
    for part in ["bad()", ".x{}", "base64"] {
        lacks(&text, part);
    }
    has(&b.ok("fetch", get("/latin")).await, "café");
    has(&b.ok("fetch", get("/utf16")).await, "hi");
    has(&b.ok("fetch", get("/json")).await, "{\"a\": \"<b>\"}");
    let o = b.run("fetch", get("/image")).await;
    assert_eq!((o.failed, &o.images[0].kind[..]), (false, "image/png"));
    has(&b.fails("fetch", get("/pdf")).await, "application/pdf");
    let text = b.fails("fetch", get("/missing")).await;
    has(&text, "404");
    has(&text, "no page");

    let text = b.ok("fetch", get("/long")).await;
    let path = text.split("All of it is in ").nth(1).unwrap().split(". Use").next().unwrap();
    assert_eq!(std::fs::read_to_string(path).unwrap().matches("word").count(), 20_000);
    has(&b.ok("fetch", get("/huge")).await, "Only the first 5 MB were read");
    // It must not take the whole program down.
    b.run("fetch", get("/deep")).await;

    has(&b.ok("fetch", get("/hop/4")).await, "# Tïtle");
    has(&b.fails("fetch", get("/hop/5")).await, "more than 5 times");
    has(&b.fails("fetch", get("/file")).await, "not a web address");
    for url in ["file:///etc/passwd", "etc", "ftp://example.com", ""] {
        has(&b.fails("fetch", json!({ "url": url })).await, "not a web address");
    }
    has(&b.fails("fetch", json!({ "url": "http://127.0.0.1:1/" })).await, "could not be read");
}

#[tokio::test]
async fn private_addresses() {
    let (at, count) = server().await;
    let port = at.rsplit(':').next().unwrap().to_owned();
    let b = bench_with(|s| s.private_addresses = false);
    for host in ["127.0.0.1", "localhost", "[::1]", "0.0.0.0", "[::ffff:127.0.0.1]", "2130706433", "0x7f.1", "10.0.0.1", "169.254.169.254", "100.64.0.1"] {
        has(&b.fails("fetch", json!({ "url": format!("http://{host}:{port}/page") })).await, "private network");
    }
    assert_eq!(count.load(Ordering::SeqCst), 0, "nothing was asked");
}

#[tokio::test]
async fn cancelled() {
    let (at, _) = server().await;
    let b = bench();
    let start = Instant::now();
    let stop = async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        b.cancel.cancel();
    };
    let (o, _) = tokio::join!(b.run("fetch", json!({ "url": format!("{at}/hang") })), stop);
    assert!(o.failed && start.elapsed() < Duration::from_secs(5));
    has(&o.text, "Cancelled");
}

/// Takes 30 seconds.
#[tokio::test]
async fn too_slow() {
    let (at, _) = server().await;
    has(&bench().fails("fetch", json!({ "url": format!("{at}/hang") })).await, "within 30 seconds");
}
