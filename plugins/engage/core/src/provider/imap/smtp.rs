//! Handing a mail to an SMTP server. The important part is to know whether it may have been sent.
use super::{Security, Server, wire::{Fail, lost}};
use crate::provider::{Outgoing, ProviderError, short};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::time::Duration;
use tokio::{io::{AsyncBufReadExt, AsyncWriteExt, BufReader}, time::timeout};
use twodb_http::{Connector, Stream};

const PATIENCE: Duration = Duration::from_secs(120);
/// Checking a mail for viruses may take long. RFC 5321 wants 10 minutes.
const PATIENCE_AT_THE_END: Duration = Duration::from_secs(600);

struct Reply {
    code: u16,
    lines: Vec<String>,
}
impl Reply {
    fn text(&self) -> String {
        short(&self.lines.join(" "))
    }
    /// 2 and 3 are good, 4 is for now, 5 is for ever.
    fn good(self) -> Result<Reply, Fail> {
        match self.code {
            200..400 => Ok(self),
            400..500 => Err(Fail::Other(ProviderError::Later { seconds: 300 })),
            _ => Err(Fail::Other(ProviderError::Refused { why: self.text() })),
        }
    }
}
pub struct Smtp {
    stream: BufReader<Box<dyn Stream>>,
    can: Vec<String>,
}
impl Smtp {
    /// Encrypted, and signed in.
    pub async fn connect(connector: &Connector, server: &Server, user: &str, password: &str) -> Result<Smtp, Fail> {
        let connector = server.accepting(connector).map_err(Fail::Connect)?;
        let mut s = match server.security {
            Security::Tls => Smtp { stream: BufReader::new(connector.tls(&server.host, server.port).await.map_err(Fail::Connect)?), can: vec![] },
            Security::StartTls => {
                let mut s = Smtp { stream: BufReader::new(connector.plain(&server.host, server.port).await.map_err(Fail::Connect)?), can: vec![] };
                s.reply(PATIENCE).await?.good()?;
                s.hello().await?;
                s.ask("STARTTLS").await?.good()?;
                // Whatever came along with the reply was not encrypted, so somebody else could have written it.
                if !s.stream.buffer().is_empty() {
                    return Err(lost("the server sent too much before the encryption"));
                }
                Smtp { stream: BufReader::new(connector.upgrade(s.stream.into_inner(), &server.host).await.map_err(Fail::Connect)?), can: vec![] }
            }
        };
        if server.security == Security::Tls {
            s.reply(PATIENCE).await?.good()?;
        }
        s.hello().await?;
        s.sign_in(user, password).await?;
        Ok(s)
    }
    async fn hello(&mut self) -> Result<(), Fail> {
        // The name of this computer is nobody's business.
        let r = self.ask("EHLO [127.0.0.1]").await?.good()?;
        self.can = r.lines.into_iter().skip(1).map(|l| l.to_uppercase()).collect();
        Ok(())
    }
    /// What the server says about something it can do.
    fn can(&self, what: &str) -> Option<&str> {
        self.can.iter().find_map(|l| l.strip_prefix(what).filter(|r| r.is_empty() || r.starts_with([' ', '='])).map(str::trim))
    }
    async fn sign_in(&mut self, user: &str, password: &str) -> Result<(), Fail> {
        let ways: Vec<_> = self.can("AUTH").unwrap_or_default().split([' ', '=']).map(String::from).collect();
        let mut r = if !ways.iter().any(|w| w == "PLAIN") && ways.iter().any(|w| w == "LOGIN") {
            let r = self.ask("AUTH LOGIN").await?;
            if r.code == 334 && self.ask(&STANDARD.encode(user)).await?.code == 334 { self.ask(&STANDARD.encode(password)).await? } else { r }
        } else {
            self.ask(&format!("AUTH PLAIN {}", STANDARD.encode(format!("\0{user}\0{password}")))).await?
        };
        // The server gave a reason and wants an empty line.
        if r.code == 334 {
            r = self.ask("").await?;
        }
        match r.code {
            200..300 => Ok(()),
            400..500 => Err(Fail::Other(ProviderError::Later { seconds: 300 })),
            _ => Err(Fail::SignIn(r.text())),
        }
    }

    /// `false`: the connection broke when the mail may already have been accepted. After any error it was not sent.
    pub async fn send(mut self, mail: &Outgoing) -> Result<bool, Fail> {
        let refuse = |why: String| Err(Fail::Other(ProviderError::Refused { why }));
        if mail.recipients.is_empty() {
            return refuse("It has no recipients.".into());
        }
        let everybody = || mail.recipients.iter().chain([&mail.sender]);
        if let Some(wrong) = everybody().find(|a| !is_address(a)) {
            return refuse(format!("`{}` is not a mail address.", short(wrong)));
        }
        let bytes = lines(&mail.bytes);
        let mut from = format!("MAIL FROM:<{}>", mail.sender);
        if let Some(limit) = self.can("SIZE") {
            if limit.parse::<u64>().is_ok_and(|l| l > 0 && l < bytes.len() as u64) {
                return refuse(format!("It is too large. This server takes at most {} MB.", limit.parse::<u64>().unwrap_or(0) >> 20));
            }
            from += &format!(" SIZE={}", bytes.len());
        }
        if !bytes.is_ascii() && self.can("8BITMIME").is_some() {
            from += " BODY=8BITMIME";
        }
        if let Some(a) = everybody().find(|a| !a.is_ascii()) {
            if self.can("SMTPUTF8").is_none() {
                return refuse(format!("This server cannot send to or from {a}, because of its letters."));
            }
            from += " SMTPUTF8";
        }
        self.ask(&from).await?.good()?;
        for to in &mail.recipients {
            // All or nobody: with only some, nobody would know who has it.
            let r = self.ask(&format!("RCPT TO:<{to}>")).await?;
            if r.code >= 500 {
                return refuse(format!("{to}: {}", r.text()));
            }
            r.good()?;
        }
        if self.ask("DATA").await?.good()?.code != 354 {
            return Err(lost("the server did not ask for the mail"));
        }
        self.write(&stuffed(&bytes)).await?;
        // Up to here a server must throw it away if the connection breaks. From here on nobody knows.
        if self.write(b".\r\n").await.is_err() {
            return Ok(false);
        }
        let Ok(r) = self.reply(PATIENCE_AT_THE_END).await else {
            return Ok(false);
        };
        if (300..400).contains(&r.code) {
            return Ok(false); // It makes no sense here, so nobody knows.
        }
        r.good()?;
        let _ = self.write(b"QUIT\r\n").await;
        Ok(true)
    }

    async fn ask(&mut self, line: &str) -> Result<Reply, Fail> {
        self.write(format!("{line}\r\n").as_bytes()).await?;
        self.reply(PATIENCE).await
    }
    async fn write(&mut self, bytes: &[u8]) -> Result<(), Fail> {
        for part in bytes.chunks(64 << 10) {
            timeout(PATIENCE, self.stream.write_all(part)).await.map_err(|_| lost("it took too long"))?.map_err(lost)?;
        }
        timeout(PATIENCE, self.stream.flush()).await.map_err(|_| lost("it took too long"))?.map_err(lost)
    }
    async fn reply(&mut self, patience: Duration) -> Result<Reply, Fail> {
        timeout(patience, async {
            let mut lines = vec![];
            loop {
                let mut line = vec![];
                tokio::io::AsyncReadExt::take(&mut self.stream, 10_000).read_until(b'\n', &mut line).await.map_err(lost)?;
                if line.last() != Some(&b'\n') || lines.len() > 1000 {
                    return Err(lost("the server closed the connection"));
                }
                let line = String::from_utf8_lossy(&line).trim_end().to_string();
                let code = line.get(..3).and_then(|c| c.parse().ok()).filter(|c| (200..600).contains(c));
                let code = code.ok_or_else(|| lost("this is not a server for SMTP"))?;
                lines.push(line.get(4..).unwrap_or_default().to_string());
                if line.as_bytes().get(3) != Some(&b'-') {
                    return Ok(Reply { code, lines });
                }
            }
        }).await.map_err(|_| lost("the server does not answer"))?
    }
}

/// Only so much that nothing else can be put into a command.
pub fn is_address(a: &str) -> bool {
    a.rsplit_once('@').is_some_and(|(n, d)| !n.is_empty() && !d.is_empty()) && !a.contains(|c: char| c.is_control() || c.is_whitespace() || "<>,;".contains(c))
}

/// All lines end with CR LF, also the last one. Servers disagree about others, and some take them for the end of the mail.
pub fn lines(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len() + bytes.len() / 50 + 2);
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\r' | b'\n' => {
                out.extend(b"\r\n");
                if bytes[i] == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
                    i += 1;
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    if !out.ends_with(b"\r\n") {
        out.extend(b"\r\n");
    }
    out
}
/// A line with only a dot ends a mail, so dots at the start are doubled.
fn stuffed(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len() + 100);
    for line in bytes.split_inclusive(|b| *b == b'\n') {
        if line[0] == b'.' {
            out.push(b'.');
        }
        out.extend(line);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mails_and_addresses() {
        assert_eq!(lines(b"a\nb\r\nc\rd\n.\n\r\r\ne"), b"a\r\nb\r\nc\r\nd\r\n.\r\n\r\n\r\ne\r\n");
        assert_eq!(lines(b""), b"\r\n");
        assert_eq!(stuffed(b".\r\n..a\r\nb.\r\n"), b"..\r\n...a\r\nb.\r\n");
        for good in ["a@b", "ü@b.de", "\"a@b\"@c", "a+b=c@d.e"] {
            assert!(is_address(good), "{good}");
        }
        for bad in ["", "a", "@b", "a@", "a b@c", "a@b>\r\nRCPT TO:<x@y", "a@b\n", "<a@b>", "a@b,c@d"] {
            assert!(!is_address(bad), "{bad}");
        }
    }
}
