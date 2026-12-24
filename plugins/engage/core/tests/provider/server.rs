//! Runs Dovecot for a test. The plugin and the server use it in their tests as well.
#![allow(dead_code)]
use super::made_up::{Cert, account, at, cert, connector};
use engage_core::provider::imap::{Imap, Security};
use std::{process::Command, sync::atomic::{AtomicU32, Ordering::SeqCst}, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use twodb_http::Stream;

pub struct Dovecot {
    pub dir: tempfile::TempDir,
    program: String,
    child: std::process::Child,
    pub cert: Cert,
    pub tls: u16,
    pub plain: u16,
}
impl Drop for Dovecot {
    fn drop(&mut self) {
        let _ = Command::new(format!("{}/bin/doveadm", self.program)).arg("-c").arg(self.dir.path().join("conf")).arg("stop").output();
        let _ = self.child.wait();
    }
}
fn id(what: &str) -> String {
    String::from_utf8(Command::new("id").arg(what).output().unwrap().stdout).unwrap().trim().into()
}
/// Below those that the system gives to others, or a test running at the same time could get it first.
pub fn free() -> u16 {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    loop {
        let port = (10_000 + (std::process::id() * 40 + NEXT.fetch_add(1, SeqCst)) % 20_000) as u16;
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
}
impl Dovecot {
    pub async fn start() -> Option<Dovecot> {
        let Ok(program) = std::env::var("DOVECOT") else {
            eprintln!("skipped: DOVECOT is not set");
            return None;
        };
        // Its sockets need a short path.
        let dir = tempfile::Builder::new().prefix("dove").tempdir_in("/tmp").unwrap();
        let (d, cert, tls, plain) = (dir.path().display().to_string(), cert(), free(), free());
        std::fs::write(format!("{d}/cert"), &cert.pem).unwrap();
        std::fs::write(format!("{d}/key"), &cert.key).unwrap();
        let (user, group, uid, gid) = (id("-un"), id("-gn"), id("-u"), id("-g"));
        let conf = format!("
dovecot_config_version = 2.4.0
dovecot_storage_version = 2.4.0
base_dir = {d}/base
state_dir = {d}/state
log_path = {d}/log
protocols = imap
listen = 127.0.0.1
ssl_server_cert_file = {d}/cert
ssl_server_key_file = {d}/key
default_internal_user = {user}
default_internal_group = {group}
default_login_user = {user}
mail_uid = {uid}
mail_gid = {gid}
first_valid_uid = 1
mail_home = {d}/mail/%{{user}}
mail_driver = maildir
mail_path = ~/Maildir
passdb static {{
  password = pw
}}
service anvil {{
  chroot =
}}
service imap-login {{
  chroot =
  inet_listener imap {{
    port = {plain}
  }}
  inet_listener imaps {{
    port = {tls}
  }}
}}
namespace inbox {{
  inbox = yes
  separator = /
  mailbox Outbox {{
    special_use = \\Sent
    auto = create
  }}
  mailbox Drafts {{
    special_use = \\Drafts
    auto = create
  }}
  mailbox Spam {{
    special_use = \\Junk
    auto = create
  }}
  mailbox Trash {{
    special_use = \\Trash
    auto = create
  }}
}}
");
        std::fs::write(format!("{d}/conf"), conf).unwrap();
        let child = Command::new(format!("{program}/bin/dovecot")).args(["-F", "-c", &format!("{d}/conf")]).spawn().unwrap();
        let me = Dovecot { dir, program, child, cert, tls, plain };
        for _ in 0..100 {
            if tokio::net::TcpStream::connect(("127.0.0.1", tls)).await.is_ok() {
                return Some(me);
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("Dovecot did not start: {}", std::fs::read_to_string(me.dir.path().join("log")).unwrap_or_default());
    }
    pub fn mail(&self) -> Imap {
        self.through(self.tls)
    }
    pub fn through(&self, port: u16) -> Imap {
        let s = at(port, Security::Tls, &self.cert.print);
        Imap::new(connector(), account(s.clone(), s, "u"))
    }
    pub async fn hand(&self) -> Hand {
        let s = connector().accept("127.0.0.1", &self.cert.print).unwrap().tls("127.0.0.1", self.tls).await.unwrap();
        let mut h = Hand(BufReader::new(s));
        h.line().await;
        h.run("LOGIN u pw").await;
        h
    }
}
/// Another mail program of the same user.
pub struct Hand(BufReader<Box<dyn Stream>>);
impl Hand {
    pub async fn line(&mut self) -> String {
        let mut l = vec![];
        self.0.read_until(b'\n', &mut l).await.unwrap();
        String::from_utf8_lossy(&l).into()
    }
    pub async fn run(&mut self, command: &str) -> String {
        self.0.write_all(format!("t {command}\r\n").as_bytes()).await.unwrap();
        self.done(command).await
    }
    pub async fn done(&mut self, command: &str) -> String {
        self.0.flush().await.unwrap();
        let mut all = String::new();
        loop {
            let l = self.line().await;
            assert!(!l.is_empty(), "closed after {command}");
            if let Some(end) = l.strip_prefix("t ") {
                assert!(end.starts_with("OK"), "{command}: {end}");
                return all;
            }
            all += &l;
        }
    }
    /// It arrives now.
    pub async fn arrive(&mut self, folder: &str, bytes: &[u8]) {
        self.0.write_all(format!("t APPEND \"{folder}\" {{{}+}}\r\n", bytes.len()).as_bytes()).await.unwrap();
        self.0.write_all(bytes).await.unwrap();
        self.0.write_all(b"\r\n").await.unwrap();
        self.done("APPEND").await;
    }
    /// `at` are minutes in January 2024.
    pub async fn put(&mut self, folder: &str, flags: &str, at: u32, bytes: &[u8]) {
        let head = format!("t APPEND \"{folder}\" ({flags}) \"{:02}-Jan-2024 {:02}:{:02}:00 +0000\" {{{}+}}\r\n", 1 + at / 1440, at / 60 % 24, at % 60, bytes.len());
        self.0.write_all(head.as_bytes()).await.unwrap();
        self.0.write_all(bytes).await.unwrap();
        self.0.write_all(b"\r\n").await.unwrap();
        self.done("APPEND").await;
    }
}
