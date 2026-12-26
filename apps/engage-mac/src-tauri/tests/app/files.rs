use crate::{*, servers::{made_up::Smtp, server::Dovecot}};
use serde_json::{Value as Js, json};

/// 8 by 8.
pub const PICTURE: &str = "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGMw7nDBihiGlgQA5PA/wTrpPEYAAAAASUVORK5CYII=";
pub fn with_files(id: &str) -> Vec<u8> {
    format!(
        "Message-ID: <{id}@else.example>\r\nFrom: Bruno Silva <bruno@else.example>\r\nTo: Asha <u@me.example>\r\nSubject: Garden plan\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n\
         --x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>The <b>beds</b> for spring. <a href=\"https://example.com/seeds\">Seeds</a></p><script>parent.hacked = 1</script><img src=\"cid:bed\">\r\n\
         --x\r\nContent-Type: image/png\r\nContent-ID: <bed>\r\nContent-Disposition: inline; filename=bed.png\r\nContent-Transfer-Encoding: base64\r\n\r\n{PICTURE}\r\n\
         --x\r\nContent-Type: text/plain\r\nContent-Disposition: attachment; filename=\"seeds.txt\"\r\nContent-Transfer-Encoding: base64\r\n\r\ndG9tYXRvZXMgYW5kIGJlYW5z\r\n--x--\r\n"
    )
    .into_bytes()
}
pub fn plain(id: &str, from: &str, subject: &str, text: &str) -> Vec<u8> {
    format!("Message-ID: <{id}@else.example>\r\nFrom: {from}\r\nTo: Asha <u@me.example>\r\nSubject: {subject}\r\n\r\n{text}\r\n").into_bytes()
}
/// A server with a file storage, an address that the network can take away, and a mail account.
pub struct Whole {
    pub hub: Hub,
    pub dovecot: Dovecot,
    pub smtp: Smtp,
    _storage: rustfs::Storage,
}
impl Whole {
    /// None if `DOVECOT` or `RUSTFS` is not set.
    pub async fn start() -> Option<Whole> {
        let Ok(program) = std::env::var("RUSTFS") else {
            eprintln!("skipped: RUSTFS is not set");
            return None;
        };
        let dovecot = Dovecot::start().await?;
        let smtp = Smtp::start().await;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (storage, files) = rustfs::storage(&program, "http://localhost").await;
        let hub = Hub::start_at(listener, &[("TWODB_S3_ENDPOINT", &files), ("TWODB_S3_BUCKET", "files"), ("TWODB_S3_ACCESS_KEY", "test-access"), ("TWODB_S3_SECRET_KEY", "test-secret-key")]).await;
        Some(Whole { hub, dovecot, smtp, _storage: storage })
    }
    pub fn account(&self) -> Js {
        let s = |port| json!({ "host": "127.0.0.1", "port": port, "security": "Tls" });
        json!({ "account": null, "address": "u@me.example", "name": "Asha", "user": "u", "password": "pw", "imap": s(self.dovecot.tls), "smtp": s(self.smtp.port) })
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn files_of_mails() {
    let Some(w) = Whole::start().await else { return };
    let mut hand = w.dovecot.hand().await;
    hand.put("INBOX", "", 1, &with_files("garden")).await;
    let mac = Mac::start(&w.hub).await;
    let spaces = mac.app.call(mac.home, "kernel.spaces", json!({}), &[]).await.unwrap();
    let spaces = [serde_json::from_value(spaces[0]["id"].clone()).unwrap()];
    let call = async |method: &str, params: Js| mac.app.call(mac.home, method, params, &spaces).await;
    call("engage.account.add_imap", w.account()).await.unwrap();
    let list = json!({ "view": "inbox", "accounts": [], "label": null, "unread_only": false, "after": null, "count": 10 });
    let mut found = Js::Null;
    for _ in 0..300 {
        mac.sync().await;
        found = call("engage.thread.list", list.clone()).await.unwrap();
        if found["threads"][0].is_object() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let thread = call("engage.thread.get", json!({ "id": found["threads"][0]["thread"]["id"], "older_texts": false })).await.unwrap();
    let message = thread["messages"][0]["id"].clone();
    let of = |name: &str| thread["attachments"].as_array().unwrap().iter().find(|a| a["name"] == name).unwrap()["id"].clone();
    let open = async |id: &Js, image: Js| call("engage.attachment.open", json!({ "message": message, "id": id, "image": image })).await;

    // Never the address of the storage.
    let link = open(&of("seeds.txt"), Js::Null).await.unwrap();
    assert!(link.as_str().unwrap().starts_with("here:"), "{link}");
    assert_eq!(mac.app.read_file(mac.home, link.as_str().unwrap()).await.unwrap(), b"tomatoes and beans");
    let name = mac.app.save_file(mac.home, link.as_str().unwrap()).await.unwrap();
    assert_eq!(name, "seeds.txt");
    let picture = open(&of("bed.png"), json!("large")).await.unwrap();
    assert!(mac.app.read_file(mac.home, picture.as_str().unwrap()).await.unwrap().len() > 20);
    // A list shows small ones, and must not fetch the whole pictures for that.
    let whole = open(&of("bed.png"), Js::Null).await.unwrap();
    let small = open(&of("bed.png"), json!("small")).await.unwrap();
    assert!(whole != picture && small != picture && small != whole);
    assert_eq!(open(&of("bed.png"), json!("huge")).await.unwrap_err().code, "engage.invalid");
    assert_eq!(open(&json!(Id::<AttachmentRow>::new()), Js::Null).await.unwrap_err().code, "engage.not_found");
    let original = call("engage.message.original", json!({ "id": message })).await.unwrap();
    assert_eq!(mac.app.save_file(mac.home, original.as_str().unwrap()).await.unwrap(), "Garden plan.eml");
    assert!(mac.app.read_file(mac.home, original.as_str().unwrap()).await.unwrap().starts_with(b"Message-ID: <garden"));

    // They were opened before, so they open without the server.
    w.hub.net.set(false);
    let again = open(&of("seeds.txt"), Js::Null).await.unwrap();
    assert_eq!(again, link);
    assert_eq!(mac.app.read_file(mac.home, again.as_str().unwrap()).await.unwrap(), b"tomatoes and beans");
    let e = call("engage.message.image", json!({ "message": message, "url": "https://example.com/a.png" })).await.unwrap_err();
    assert!(e.code == "server.unreachable" && e.message.contains("needs the server"), "{e:?}");
}
