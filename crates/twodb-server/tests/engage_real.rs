//! Engage in a real browser with everything real: the plugin, a mail server (Dovecot) and a file storage (RustFS).
//! Only the server that sends mail is made up, so nothing leaves this computer. Needs Node.js, `CHROMIUM`, `DOVECOT`
//! and `RUSTFS`, and built `webapp/twodb-hub` and `webapp/engage`. With `PICTURES`, it writes pictures of the screens there.
mod common;
#[path = "../../../plugins/engage/core/tests/provider/made_up.rs"]
#[allow(dead_code)]
mod made_up;
#[path = "../../../plugins/engage/core/tests/provider/server.rs"]
mod server;
use axum::{extract::Path, routing::post};
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};
use std::{process::{Child, Command, Stdio}, time::Duration};
use tokio::{net::TcpListener, sync::Mutex};
use twodb_server::Server;

struct Storage(Child, #[allow(dead_code)] tempfile::TempDir);
impl Drop for Storage {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
/// With an empty bucket that this website may use.
async fn storage(program: &str, website: &str) -> (Storage, String) {
    let (folder, port) = (tempfile::tempdir().unwrap(), server::free());
    let child = Command::new(program)
        .args(["server", "--address", &format!("127.0.0.1:{port}"), "--access-key", "test-access", "--secret-key", "test-secret-key"])
        .arg(folder.path())
        .env("RUSTFS_CONSOLE_ENABLE", "false")
        .env("RUSTFS_CORS_ALLOWED_ORIGINS", website)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap_or_else(|e| panic!("{program}: {e}"));
    let (storage, url) = (Storage(child, folder), format!("http://127.0.0.1:{port}"));
    let bucket = Bucket::new(url.parse().unwrap(), UrlStyle::Path, "files", "us-east-1").unwrap();
    let credentials = Credentials::new("test-access", "test-secret-key");
    for i in 0.. {
        match reqwest::Client::new().put(bucket.create_bucket(&credentials).sign(Duration::from_secs(60))).send().await {
            Ok(r) if r.status().is_success() => break,
            r => assert!(i < 150, "rustfs does not start: {r:?}"),
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    (storage, url)
}
fn mail(id: &str, from: &str, subject: &str, more: &str, body: &str) -> Vec<u8> {
    format!("Message-ID: <{id}@else.example>\r\nFrom: {from}\r\nTo: Asha <u@me.example>\r\nSubject: {subject}\r\n{more}\r\n{body}\r\n").into_bytes()
}
/// An 8 by 8 picture inside the text, and a file.
const WITH_FILES: &str = "--x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>The <b>beds</b> for spring</p><script>window.hacked = 1</script><img src=\"cid:bed\">\r\n\
    --x\r\nContent-Type: image/png\r\nContent-ID: <bed>\r\nContent-Disposition: inline; filename=bed.png\r\nContent-Transfer-Encoding: base64\r\n\r\n\
    iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGMw7nDBihiGlgQA5PA/wTrpPEYAAAAASUVORK5CYII=\r\n\
    --x\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename=\"seeds.txt\"\r\nContent-Transfer-Encoding: base64\r\n\r\ndG9tYXRvZXMgYW5kIGJlYW5z\r\n--x--";

#[tokio::test(flavor = "multi_thread")]
async fn from_an_account_to_an_answer() {
    let (true, Ok(rustfs)) = (std::env::var_os("CHROMIUM").is_some(), std::env::var("RUSTFS")) else { return eprintln!("skipped: CHROMIUM or RUSTFS is not set") };
    let Some(dovecot) = server::Dovecot::start().await else { return };
    let (smtp, mut hand) = (made_up::Smtp::start().await, dovecot.hand().await);
    let multipart = "MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n";
    hand.put("INBOX", "", 1, &mail("garden", "Bruno Silva <bruno@else.example>", "Garden plan", multipart, WITH_FILES)).await;
    hand.put("INBOX", "\\Seen", 2, &mail("lunch", "Carla <carla@else.example>", "Lunch", "", "Tomorrow at the harbour?")).await;
    let hand = std::sync::Arc::new(Mutex::new(hand));

    let folder = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let url = format!("http://localhost:{port}");
    let (_storage, files) = storage(&rustfs, &url).await;
    let more = [
        ("TWODB_S3_ENDPOINT", &*files), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key"), ("TWODB_PRIVATE_HOSTS", "127.0.0.1"),
        ("GOOGLE_CLIENT_ID", "of-the-server"), ("GOOGLE_CLIENT_SECRET", "server-secret"),
    ];
    let server = Server::new(common::settings(folder.path(), port, &more), twodb_server::plugins).await.unwrap_or_else(|e| panic!("{e:?}"));
    let (s, code) = (server.clone(), server.identity().setup_code().await.unwrap().unwrap());
    let running = tokio::spawn(async move { s.run(listener, std::future::pending()).await });

    let control = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let control_port = control.local_addr().unwrap().port();
    let sender = smtp.clone();
    let act = async move |Path(what): Path<String>| match &*what {
        "sent" => serde_json::to_string(&sender.mails().iter().map(|m| String::from_utf8_lossy(m).into_owned()).collect::<Vec<_>>()).unwrap(),
        "asked" => sender.lines().join("\n"),
        // Bruno answers to the last mail that was sent to him.
        "answer" => {
            let last = String::from_utf8_lossy(sender.mails().last().unwrap()).into_owned();
            let id = last.lines().find_map(|l| l.strip_prefix("Message-ID: ")).unwrap().trim().to_string();
            hand.lock().await.arrive("INBOX", &mail("again", "Bruno Silva <bruno@else.example>", "Re: Garden plan", &format!("In-Reply-To: {id}\r\nReferences: {id}\r\n"), "Peas as well")).await;
            String::new()
        }
        _ => panic!("{what}"),
    };
    tokio::spawn(async move { axum::serve(control, axum::Router::new().route("/{what}", post(act))).await });

    let profile = tempfile::tempdir().unwrap();
    let mut test = tokio::process::Command::new("node");
    test.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/engage_real.mjs"))
        .env("URL_START", &url)
        .env("CONTROL", format!("http://127.0.0.1:{control_port}/"))
        .env("FOLDER", profile.path())
        .env("IMAP", dovecot.tls.to_string())
        .env("SMTP", smtp.port.to_string())
        .env("SETUP", code);
    assert!(test.status().await.unwrap().success());
    running.abort();
}
