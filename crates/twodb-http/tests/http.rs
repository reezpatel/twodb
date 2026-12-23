use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};
use twodb_http::Http;

fn code(h: &Http, url: &str) -> String {
    h.check(url).map_or_else(|e| e.code.to_string(), |_| "ok".into())
}

#[test]
fn addresses() {
    let h = Http::new(&[]).unwrap();
    for own in [
        "http://localhost:1", "http://LOCALHOST./", "http://a.localhost", "http://127.0.0.1", "http://2130706433", "http://0x7f.1", "http://10.1.2.3",
        "http://100.69.219.240:4000", "http://172.16.0.1", "http://192.168.2.2", "http://169.254.169.254/latest", "http://0.0.0.0", "http://[::1]", "http://[::]",
        "http://[::ffff:10.0.0.1]", "http://[fd00::1]", "http://[fe80::1]", "http://[64:ff9b::7f00:1]", "http://[2002:7f00:1::]", "http://255.255.255.255",
    ] {
        assert_eq!(code(&h, own), "address.private", "{own}");
    }
    for fine in ["https://api.openai.com/v1", "http://1.1.1.1", "https://100.128.0.1", "https://172.32.0.1", "https://[2606:4700::1111]", " https://example.com "] {
        assert_eq!(code(&h, fine), "ok", "{fine}");
    }
    for wrong in ["", "example.com", "ftp://example.com", "file:///etc/passwd", "https://user:pw@example.com", "https://user@example.com"] {
        assert_eq!(code(&h, wrong), "address.invalid", "{wrong}");
    }
}

#[tokio::test]
async fn names_are_checked_when_they_are_looked_up() {
    // This computer's own name, which leads to itself.
    let Ok(name) = std::fs::read_to_string("/proc/sys/kernel/hostname") else { return };
    let name = name.trim();
    let Ok(mut found) = tokio::net::lookup_host((name, 0)).await else { return eprintln!("skipped: {name} is not known") };
    if !found.all(|a| a.ip().is_loopback()) {
        return eprintln!("skipped: {name} is somewhere else");
    }
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{name}:{}/", l.local_addr().unwrap().port());
    let e = Http::new(&[]).unwrap().get(&url).unwrap().send().await.unwrap_err();
    assert!(format!("{e:?}").contains("address.private"), "{e:?}");
}

#[tokio::test]
async fn allowed_hosts_and_redirects() {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut c, _) = l.accept().await.unwrap();
            let _ = c.read(&mut [0; 2000]).await;
            c.write_all(b"HTTP/1.1 302 Found\r\nlocation: http://169.254.169.254/\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await.unwrap();
        }
    });
    for (allowed, url) in [("localhost", format!("http://localhost:{port}/")), ("127.0.0.1", format!("http://127.0.0.1:{port}/"))] {
        let h = Http::new(&[allowed.into()]).unwrap();
        assert_eq!(h.get(&url).unwrap().send().await.unwrap().status(), 302, "it is not followed");
        assert_eq!(code(&h, "http://192.168.0.1"), "address.private");
    }
}
