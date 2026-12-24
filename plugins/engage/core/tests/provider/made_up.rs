//! Servers for mail with a certificate of their own, and connections that break.
use engage_core::provider::{Outgoing, imap::{ImapAccount, Security, Server}};
use rcgen::{CertificateParams, KeyPair};
use std::sync::{Arc, Mutex, atomic::{AtomicI64, AtomicUsize, Ordering::SeqCst}};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, net::{TcpListener, TcpStream}, sync::broadcast};
use tokio_rustls::{TlsAcceptor, rustls::{ServerConfig, crypto::aws_lc_rs, pki_types::PrivateKeyDer}, server::TlsStream};
use twodb_http::Connector;

pub struct Cert {
    pub pem: String,
    pub key: String,
    pub print: String,
    tls: TlsAcceptor,
}
pub fn cert() -> Cert {
    let key = KeyPair::generate().unwrap();
    let cert = CertificateParams::new(vec!["bridge".into()]).unwrap().self_signed(&key).unwrap();
    let config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider())).with_safe_default_protocol_versions().unwrap();
    let config = config.with_no_client_auth().with_single_cert(vec![cert.der().clone()], PrivateKeyDer::Pkcs8(key.serialize_der().into())).unwrap();
    let print = <sha2::Sha256 as sha2::Digest>::digest(cert.der()).iter().map(|b| format!("{b:02x}")).collect();
    Cert { pem: cert.pem(), key: key.serialize_pem(), print, tls: TlsAcceptor::from(Arc::new(config)) }
}
pub fn connector() -> Connector {
    Connector::new(&["127.0.0.1".into()]).unwrap()
}
pub fn at(port: u16, security: Security, print: &str) -> Server {
    Server { fingerprint: Some(print.into()), ..Server::new("127.0.0.1", port, security) }
}
pub fn account(imap: Server, smtp: Server, user: &str) -> ImapAccount {
    ImapAccount { imap, smtp, user: user.into(), password: "pw".into() }
}
pub fn mail(n: u32, more: &str) -> Vec<u8> {
    format!("Message-ID: <{n}@made.up>\r\nFrom: a@made.up\r\nTo: b@made.up\r\nSubject: Mail {n}\r\n\r\nHello {n}\r\n{more}").into_bytes()
}
pub fn outgoing(n: u32, text: &str) -> Outgoing {
    Outgoing { header_id: format!("<{n}@made.up>"), sender: "a@made.up".into(), recipients: vec!["b@made.up".into(), "hidden@made.up".into()], bytes: mail(n, text).into() }
}

/// Passes everything on, until so many bytes came from the server on one connection.
#[derive(Clone)]
pub struct Cable {
    pub port: u16,
    pub cut_after: Arc<AtomicI64>,
    pub connections: Arc<AtomicUsize>,
    pull: broadcast::Sender<()>,
}
impl Cable {
    pub async fn to(server: u16) -> Cable {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let c = Cable { port: l.local_addr().unwrap().port(), cut_after: Arc::new(AtomicI64::new(i64::MAX)), connections: Arc::default(), pull: broadcast::channel(9).0 };
        let me = c.clone();
        tokio::spawn(async move {
            loop {
                let (ours, _) = l.accept().await.unwrap();
                me.connections.fetch_add(1, SeqCst);
                let (mut left, mut pulled) = (me.cut_after.load(SeqCst), me.pull.subscribe());
                tokio::spawn(async move {
                    let Ok(theirs) = TcpStream::connect(("127.0.0.1", server)).await else { return };
                    let ((mut or, mut ow), (mut tr, mut tw)) = (ours.into_split(), theirs.into_split());
                    let down = async {
                        let mut b = [0; 4096];
                        while left > 0 {
                            let most = left.min(4096) as usize;
                            let Ok(n @ 1..) = tr.read(&mut b[..most]).await else { return };
                            left -= n as i64;
                            if ow.write_all(&b[..n]).await.is_err() {
                                return;
                            }
                        }
                    };
                    tokio::select! {
                        _ = down => {}
                        _ = async { let _ = tokio::io::copy(&mut or, &mut tw).await; std::future::pending::<()>().await } => {}
                        _ = pulled.recv() => {}
                    }
                });
            }
        });
        c
    }
    pub fn pull(&self) {
        let _ = self.pull.send(());
    }
}

type Tls = BufReader<TlsStream<TcpStream>>;
async fn line(s: &mut Tls) -> Option<String> {
    let mut l = String::new();
    (s.read_line(&mut l).await.ok()? > 0).then(|| l.trim_end_matches(['\r', '\n']).to_string())
}
async fn say(s: &mut Tls, text: &str) {
    let _ = s.write_all(text.as_bytes()).await;
    let _ = s.flush().await;
}

/// Encrypts after STARTTLS, and answers that with `says`. Gives the port, the fingerprint, and all lines it got.
pub async fn start_tls(hello: &'static str, says: &'static str) -> (u16, String, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (c, port, got) = (cert(), l.local_addr().unwrap().port(), Arc::new(Mutex::new(vec![])));
    let (print, mine) = (c.print.clone(), got.clone());
    tokio::spawn(async move {
        loop {
            let (s, _) = l.accept().await.unwrap();
            let mut s = BufReader::new(s);
            s.write_all(hello.as_bytes()).await.unwrap();
            loop {
                let mut l = String::new();
                if s.read_line(&mut l).await.unwrap_or(0) == 0 {
                    break;
                }
                mine.lock().unwrap().push(l.trim_end().to_string());
                if l.contains("STARTTLS") {
                    // In one piece, so that it is read at once.
                    s.write_all(says.as_bytes()).await.unwrap();
                    let Ok(tls) = c.tls.accept(s.into_inner()).await else { break };
                    if let Some(l) = line(&mut BufReader::new(tls)).await {
                        mine.lock().unwrap().push(format!("encrypted: {l}"));
                    }
                    break;
                }
                s.write_all(b"250-made.up\r\n250 STARTTLS\r\n").await.unwrap();
            }
        }
    });
    (port, print, got)
}

/// What a server for SMTP does, and what it got.
#[derive(Clone, Default)]
pub struct Smtp {
    pub port: u16,
    pub print: String,
    pub has: Arc<Mutex<SmtpState>>,
}
#[derive(Default)]
pub struct SmtpState {
    /// Closes the connection instead of answering a line that starts like this. `end` is the end of the mail, `text` the middle of it.
    pub breaks_at: &'static str,
    /// Answers a line that starts like this.
    pub says: Vec<(&'static str, &'static str)>,
    pub can: Vec<&'static str>,
    pub lines: Vec<String>,
    pub mails: Vec<Vec<u8>>,
}
impl Smtp {
    pub async fn start() -> Smtp {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let c = cert();
        let me = Smtp { port: l.local_addr().unwrap().port(), print: c.print.clone(), has: Arc::default() };
        me.set(|s| s.can = vec!["AUTH LOGIN PLAIN", "8BITMIME", "SIZE 1000000"]);
        let mine = me.clone();
        tokio::spawn(async move {
            loop {
                let (s, _) = l.accept().await.unwrap();
                let (me, tls) = (mine.clone(), c.tls.clone());
                tokio::spawn(async move {
                    if let Ok(s) = tls.accept(s).await {
                        me.serve(BufReader::new(s)).await;
                    }
                });
            }
        });
        me
    }
    pub fn set(&self, f: impl FnOnce(&mut SmtpState)) {
        f(&mut self.has.lock().unwrap());
    }
    pub fn mails(&self) -> Vec<Vec<u8>> {
        self.has.lock().unwrap().mails.clone()
    }
    pub fn lines(&self) -> Vec<String> {
        std::mem::take(&mut self.has.lock().unwrap().lines)
    }
    pub fn server(&self) -> Server {
        at(self.port, Security::Tls, &self.print)
    }
    async fn serve(self, mut s: Tls) {
        say(&mut s, "220-hello\r\n220 there\r\n").await;
        let mut login = 0;
        while let Some(l) = line(&mut s).await {
            let answer = |l: &str| {
                let has = self.has.lock().unwrap();
                if !has.breaks_at.is_empty() && l.starts_with(has.breaks_at) {
                    return None;
                }
                Some(has.says.iter().find(|(p, _)| l.starts_with(p)).map(|p| p.1.to_string()))
            };
            self.set(|s| s.lines.push(l.clone()));
            let Some(set) = answer(&l) else { return };
            let reply = match set {
                Some(r) => r,
                None if l.starts_with("EHLO") => {
                    let can = self.has.lock().unwrap().can.clone();
                    ["made.up"].into_iter().chain(can.iter().copied()).map(|c| format!("250-{c}\r\n")).collect::<String>() + "250 HELP"
                }
                None if l == "AUTH LOGIN" => { login = 2; "334 VXNlcm5hbWU6".into() }
                None if login == 2 => { login = 1; "334 UGFzc3dvcmQ6".into() }
                None if login == 1 => { login = 0; if l == "cHc=" { "235 fine" } else { "535 5.7.8 wrong password" }.into() }
                // `\0u\0pw`
                None if l.starts_with("AUTH PLAIN") => if l.ends_with("AHUAcHc=") { "235 fine" } else { "535 5.7.8 wrong password" }.into(),
                None if l == "DATA" => {
                    say(&mut s, "354 go on\r\n").await;
                    let mut all = vec![];
                    if self.has.lock().unwrap().breaks_at == "text" {
                        let _ = s.read_exact(&mut [0; 1000]).await;
                        return;
                    }
                    loop {
                        let mut l = vec![];
                        if s.read_until(b'\n', &mut l).await.unwrap_or(0) == 0 {
                            return;
                        }
                        if l == b".\r\n" {
                            break;
                        }
                        all.extend_from_slice(l.strip_prefix(b".").unwrap_or(&l));
                    }
                    let end = answer("end");
                    // It has the mail, even if the answer gets lost.
                    if end.as_ref().is_none_or(|e| e.is_none()) {
                        self.set(|s| s.mails.push(all));
                    }
                    let Some(end) = end else { return };
                    end.unwrap_or("250 queued".into())
                }
                None if l == "QUIT" => return say(&mut s, "221 bye\r\n").await,
                None => "250 ok".into(),
            };
            say(&mut s, &(reply + "\r\n")).await;
        }
    }
}

/// An old and simple server for IMAP: no UIDPLUS, no marks for folders, no IDLE, and STATUS does not tell UIDNEXT.
#[derive(Clone, Default)]
pub struct OldImap {
    pub port: u16,
    pub print: String,
    pub has: Arc<Mutex<OldState>>,
}
#[derive(Default)]
pub struct OldState {
    pub folders: Vec<(String, Vec<(u32, Vec<u8>)>)>,
    pub commands: Vec<String>,
    /// Answers a command that starts like this.
    pub says: Vec<(String, String)>,
    /// Sent before each answer.
    pub chatter: String,
    /// Added to the UIDVALIDITY of 7.
    pub renewed: u32,
    /// With a command that starts like this, all numbers are new.
    pub renews_at: &'static str,
    /// Said at the start, after "old server".
    pub greeting: &'static str,
}
impl OldImap {
    pub async fn start(folders: &[&str]) -> OldImap {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let c = cert();
        let me = OldImap { port: l.local_addr().unwrap().port(), print: c.print.clone(), has: Arc::default() };
        me.set(|s| s.folders = folders.iter().map(|f| (f.to_string(), vec![])).collect());
        let mine = me.clone();
        tokio::spawn(async move {
            loop {
                let (s, _) = l.accept().await.unwrap();
                let (me, tls) = (mine.clone(), c.tls.clone());
                tokio::spawn(async move {
                    if let Ok(s) = tls.accept(s).await {
                        me.serve(BufReader::new(s)).await;
                    }
                });
            }
        });
        me
    }
    pub fn set<T>(&self, f: impl FnOnce(&mut OldState) -> T) -> T {
        f(&mut self.has.lock().unwrap())
    }
    pub fn server(&self) -> Server {
        at(self.port, Security::Tls, &self.print)
    }
    async fn serve(self, mut s: Tls) {
        let greeting = self.set(|s| s.greeting);
        say(&mut s, &format!("* OK old server{greeting}\r\n")).await;
        let mut open = 0;
        while let Some(l) = line(&mut s).await {
            let Some((tag, command)) = l.split_once(' ') else { return };
            let set = self.set(|s| {
                s.commands.push(command.into());
                if !s.renews_at.is_empty() && command.starts_with(s.renews_at) {
                    (s.renewed, s.renews_at) = (1, "");
                }
                s.says.iter().find(|(p, _)| command.starts_with(p.as_str())).map(|p| p.1.clone())
            });
            let mut out = self.set(|s| s.chatter.clone()).into_bytes();
            let folder = |name: &str| self.set(|s| s.folders.iter().position(|f| f.0 == name));
            let quoted = command.replace("\\\\", "\u{1}").replace("\\\"", "\u{2}").split('"').nth(1).unwrap_or_default().replace('\u{1}', "\\").replace('\u{2}', "\"");
            let mut done = "OK done".to_string();
            if let Some(s) = set {
                done = s;
            } else if command == "CAPABILITY" {
                out.extend(b"* CAPABILITY IMAP4rev1\r\n");
            } else if command.starts_with("LOGIN") {
                if command != "LOGIN \"u\" \"pw\"" {
                    done = "NO wrong".into();
                }
            } else if command.starts_with("LIST") {
                self.set(|s| s.folders.iter().for_each(|f| out.extend(format!("* LIST () \"/\" {{{}}}\r\n{}\r\n", f.0.len(), f.0).bytes())));
            } else if command.starts_with("STATUS") || command.starts_with("EXAMINE") {
                match folder(&quoted) {
                    None => done = "NO no such folder".into(),
                    Some(f) => {
                        let (n, validity) = self.set(|s| (s.folders[f].1.len(), 7 + s.renewed));
                        if command.starts_with("STATUS") {
                            out.extend(format!("* STATUS \"{quoted}\" (MESSAGES {n} UIDVALIDITY {validity})\r\n").bytes());
                        } else {
                            open = f;
                            out.extend(format!("* {n} EXISTS\r\n* OK [UIDVALIDITY {validity}] fine\r\n").bytes());
                        }
                    }
                }
            } else if let Some(rest) = command.strip_prefix("UID FETCH ") {
                let (uids, what) = rest.split_once(' ').unwrap();
                self.set(|s| {
                    let all = &s.folders[open].1;
                    let last = all.last().map_or(0, |m| m.0);
                    let number = |n: &str| if n == "*" { last } else { n.parse().unwrap() };
                    for (i, (uid, bytes)) in all.iter().enumerate() {
                        let wanted = uids.split(',').any(|u| {
                            let (a, b) = u.split_once(':').unwrap_or((u, u));
                            let (a, b) = (number(a), number(b));
                            (a.min(b)..=a.max(b)).contains(uid)
                        });
                        if wanted && what.contains("BODY.PEEK[]") {
                            out.extend(format!("* {} FETCH (FLAGS (\\Seen) UID {uid} INTERNALDATE \" 1-Jan-2024 00:00:{:02} +0000\" BODY[] {{{}}}\r\n", i + 1, uid % 60, bytes.len()).bytes());
                            out.extend(bytes);
                            out.extend(b")\r\n");
                        } else if wanted {
                            out.extend(format!("* {} FETCH (UID {uid} INTERNALDATE \" 1-Jan-2024 00:00:{:02} +0000\" RFC822.SIZE {})\r\n", i + 1, uid % 60, bytes.len()).bytes());
                        }
                    }
                });
            } else if let Some((low, high)) = command.strip_prefix("UID SEARCH UID ").and_then(|r| r.split_once(':')) {
                let (low, high): (u32, u32) = (low.parse().unwrap(), high.parse().unwrap());
                self.set(|s| {
                    let hits = s.folders[open].1.iter().filter(|m| (low..=high).contains(&m.0));
                    out.extend(format!("* SEARCH{}\r\n", hits.map(|m| format!(" {}", m.0)).collect::<String>()).bytes());
                });
            } else if command.starts_with("UID SEARCH") {
                self.set(|s| {
                    let hits = s.folders[open].1.iter().filter(|m| !command.contains("HEADER") || String::from_utf8_lossy(&m.1).contains(&format!("<{quoted}>")));
                    out.extend(format!("* SEARCH{}\r\n", hits.map(|m| format!(" {}", m.0)).collect::<String>()).bytes());
                });
            } else if command.starts_with("APPEND") {
                let size: usize = command.rsplit_once('{').unwrap().1.trim_end_matches('}').parse().unwrap();
                say(&mut s, "+ go on\r\n").await;
                let mut bytes = vec![0; size];
                if s.read_exact(&mut bytes).await.is_err() || line(&mut s).await.is_none() {
                    return;
                }
                let f = folder(&quoted).unwrap();
                self.set(|s| { let next = s.folders[f].1.last().map_or(1, |m| m.0 + 1); s.folders[f].1.push((next, bytes)) });
            }
            if done == "CLOSE" {
                return;
            }
            out.extend(format!("{tag} {done}\r\n").bytes());
            if s.write_all(&out).await.is_err() || s.flush().await.is_err() {
                return;
            }
        }
    }
}
