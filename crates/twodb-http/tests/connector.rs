use rcgen::{BasicConstraints, CertificateParams, IsCa, Issuer, KeyPair};
use std::sync::{Arc, OnceLock};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};
use tokio_rustls::{TlsAcceptor, rustls::{ServerConfig, crypto::aws_lc_rs, pki_types::PrivateKeyDer}};
use twodb_http::{Connector, Stream};

type Issued = (rcgen::Certificate, KeyPair);

/// A certificate authority that this program takes for a public one.
fn authority() -> &'static Issuer<'static, KeyPair> {
    static ALL: OnceLock<Issuer<'static, KeyPair>> = OnceLock::new();
    ALL.get_or_init(|| {
        let mut p = CertificateParams::new(vec![]).unwrap();
        p.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let key = KeyPair::generate().unwrap();
        let file = tempfile::NamedTempFile::new().unwrap().into_temp_path().keep().unwrap();
        std::fs::write(&file, p.self_signed(&key).unwrap().pem()).unwrap();
        // Every test calls this first, and nothing else reads the environment meanwhile.
        unsafe { std::env::set_var("SSL_CERT_FILE", file) };
        Issuer::new(p, key)
    })
}
fn issued(name: &str, end: i32) -> Issued {
    let mut p = CertificateParams::new(vec![name.into()]).unwrap();
    p.not_after = rcgen::date_time_ymd(end, 1, 1);
    let key = KeyPair::generate().unwrap();
    (p.signed_by(&key, authority()).unwrap(), key)
}
fn made_by_itself(name: &str) -> Issued {
    let key = KeyPair::generate().unwrap();
    (CertificateParams::new(vec![name.into()]).unwrap().self_signed(&key).unwrap(), key)
}
/// Says hello, encrypted at once or after a line of plain text.
async fn server((cert, key): Issued, first: bool) -> u16 {
    let config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider())).with_safe_default_protocol_versions().unwrap();
    let config = config.with_no_client_auth().with_single_cert(vec![cert.der().clone()], PrivateKeyDer::Pkcs8(key.serialize_der().into())).unwrap();
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    tokio::spawn(async move {
        let tls = TlsAcceptor::from(Arc::new(config));
        loop {
            let (mut c, _) = l.accept().await.unwrap();
            if first {
                c.write_all(b"plain").await.unwrap();
            }
            if let Ok(mut c) = tls.accept(c).await {
                let _ = c.write_all(b"hello").await;
                let _ = c.shutdown().await;
            }
        }
    });
    port
}
async fn hello(mut s: Box<dyn Stream>) -> String {
    let mut text = String::new();
    s.read_to_string(&mut text).await.unwrap();
    text
}
fn local() -> Connector {
    authority();
    Connector::new(&["localhost".into(), "127.0.0.1".into()]).unwrap()
}
async fn code(c: &Connector, host: &str, port: u16) -> String {
    c.tls(host, port).await.map_or_else(|e| e.code.to_string(), |_| "ok".into())
}

#[tokio::test]
async fn certificates() {
    let c = local();
    let good = server(issued("localhost", 2100), false).await;
    assert_eq!(hello(c.tls("LOCALHOST.", good).await.unwrap()).await, "hello");
    assert_eq!(code(&c, "127.0.0.1", good).await, "certificate.unknown", "it is for another name");
    assert_eq!(code(&c, "localhost", server(issued("localhost", 2020), false).await).await, "certificate.unknown", "it is too old");
    assert_eq!(code(&c, "localhost", server(made_by_itself("localhost"), false).await).await, "certificate.unknown");
}

#[tokio::test]
async fn upgrade_checks_the_certificate_too() {
    let c = local();
    for (cert, fine) in [(issued("localhost", 2100), true), (made_by_itself("localhost"), false)] {
        let mut s = c.plain("localhost", server(cert, true).await).await.unwrap();
        let mut line = [0; 5];
        s.read_exact(&mut line).await.unwrap();
        assert_eq!(&line, b"plain");
        let done = c.upgrade(s, "localhost").await;
        assert_eq!(done.is_ok(), fine);
        if let Ok(s) = done {
            assert_eq!(hello(s).await, "hello");
        }
    }
}

#[tokio::test]
async fn a_certificate_by_its_fingerprint() {
    let c = local();
    let port = server(made_by_itself("bridge"), false).await;
    let e = c.tls("127.0.0.1", port).await.unwrap_err();
    let print = e.data.as_ref().unwrap()["fingerprint"].as_str().unwrap().to_string();
    let colons: Vec<_> = print.as_bytes().chunks(2).map(|b| String::from_utf8_lossy(b).to_uppercase()).collect();
    for written in [print.clone(), colons.join(":")] {
        let own = c.accept("127.0.0.1", &written).unwrap();
        assert_eq!(hello(own.tls("127.0.0.1", port).await.unwrap()).await, "hello");
        assert_eq!(code(&own, "localhost", port).await, "certificate.unknown", "only for that host");
        let other = server(made_by_itself("bridge"), false).await;
        assert_eq!(code(&own, "127.0.0.1", other).await, "certificate.unknown", "only that certificate");
    }
    assert_eq!(code(&c, "127.0.0.1", port).await, "certificate.unknown", "the original did not change");
    assert_eq!(c.accept("mail.example.com", &print).err().unwrap().code, "certificate.not_allowed");
    for wrong in ["", "ab", &print[1..], &format!("{}x", &print[1..])] {
        assert_eq!(c.accept("127.0.0.1", wrong).err().unwrap().code, "certificate.fingerprint");
    }
}

#[tokio::test]
async fn addresses() {
    authority();
    let c = Connector::new(&["127.0.0.1".into()]).unwrap();
    let port = server(issued("localhost", 2100), false).await;
    for own in ["localhost", "a.localhost", "127.0.0.2", "[::1]", "10.1.2.3", "100.69.219.240", "169.254.169.254", "::ffff:10.0.0.1"] {
        assert_eq!(code(&c, own, port).await, "address.private", "{own}");
        assert_eq!(c.plain(own, port).await.unwrap_err().code, "address.private", "{own}");
    }
    for wrong in ["", " ", "a b", "http://example.com", "example.com:993", "a\r\nb", "x/y"] {
        assert_eq!(code(&c, wrong, port).await, "address.invalid", "{wrong:?}");
        assert_eq!(c.plain(wrong, port).await.unwrap_err().code, "address.invalid", "{wrong:?}");
    }
    let name = std::fs::read_to_string("/proc/sys/kernel/hostname").unwrap_or_default();
    let found: Vec<_> = tokio::net::lookup_host((name.trim(), 0)).await.map(|f| f.collect()).unwrap_or_default();
    if !found.is_empty() && found.iter().all(|a| a.ip().is_loopback()) {
        assert_eq!(code(&c, &name, port).await, "address.private", "a name that leads here");
    }
}

#[tokio::test]
async fn nobody_there_or_no_tls() {
    let c = local();
    let free = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
    let e = c.tls("127.0.0.1", free).await.unwrap_err();
    assert_eq!((&*e.code, &*e.message), ("connection.failed", &*format!("127.0.0.1:{free} does not answer.")));
    assert_eq!(code(&c, "does-not-exist.invalid", 1).await, "connection.failed");

    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = l.local_addr().unwrap().port();
    tokio::spawn(async move {
        let mut open = vec![];
        for n in 0.. {
            let (mut s, _) = l.accept().await.unwrap();
            if n == 0 {
                s.write_all(b"220 mail.example.com ESMTP\r\n").await.unwrap();
            }
            open.push(s);
        }
    });
    assert_eq!(code(&c, "127.0.0.1", port).await, "connection.not_encrypted");
    let started = std::time::Instant::now();
    assert_eq!(code(&c, "127.0.0.1", port).await, "connection.not_encrypted", "a server that says nothing");
    assert!((9..15).contains(&started.elapsed().as_secs()));
}

/// Asks a real server. Run it by hand: `cargo test -p twodb-http -- --ignored`
#[tokio::test]
#[ignore]
async fn a_real_server() {
    // The other tests change the authorities, so this has to run alone.
    let mut s = Connector::new(&[]).unwrap().tls("imap.fastmail.com", 993).await.unwrap();
    let mut b = [0; 4];
    s.read_exact(&mut b).await.unwrap();
    assert_eq!(&b, b"* OK");
}
