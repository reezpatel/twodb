//! The IMAP protocol: commands, and replies as values.
//!
//! Not `async-imap`, because its lists end the same way when the server is done, says NO, or is gone. We would skip mail without noticing.
use super::{Security, Server};
use crate::provider::{ProviderError, from_twodb, short};
use base64::{Engine, engine::general_purpose::STANDARD};
use bytes::Bytes;
use std::{collections::BTreeSet, time::Duration};
use tokio::{io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader}, time::timeout};
use twodb_http::{Connector, Problem, Stream};

/// How long a server may say nothing.
const PATIENCE: Duration = Duration::from_secs(90);
/// What one command may bring, without mails that were asked for. The numbers of a million mails fit into it.
const ENOUGH: usize = 16 << 20;
/// How many values one reply may have, as small ones need far more memory than they are long.
const MOST_VALUES: usize = 1_100_000;
/// Mails are cut after this. No server sends that much, and it has to fit into memory.
pub const LARGEST: usize = 100 << 20;

#[derive(Debug)]
pub enum Fail {
    /// No connection, or it broke.
    Lost(String),
    /// The server understood and does not want to.
    No { code: String, text: String },
    /// Name or password are wrong.
    SignIn(String),
    /// From the connection, with a code of its own.
    Connect(Problem),
    Other(ProviderError),
}
impl From<Fail> for ProviderError {
    fn from(f: Fail) -> Self {
        match f {
            Fail::Lost(why) => Self::Connection { why },
            Fail::No { code, .. } if later(&code) => Self::Later { seconds: 300 },
            Fail::No { code, .. } if code == "AUTHENTICATIONFAILED" || code == "EXPIRED" => Self::SignIn,
            Fail::No { text, .. } => Self::Connection { why: format!("the server said: {text}") },
            Fail::SignIn(_) => Self::SignIn,
            Fail::Connect(e) => from_twodb(e),
            Fail::Other(e) => e,
        }
    }
}
fn later(code: &str) -> bool {
    ["UNAVAILABLE", "INUSE", "SERVERBUG", "LIMIT", "THROTTLED"].contains(&code.split(' ').next().unwrap_or_default())
}
pub type Did<T> = Result<T, Fail>;
fn too_much() -> Fail {
    lost("the server sent too much")
}
pub fn lost(e: impl std::fmt::Display) -> Fail {
    let why = e.to_string();
    // Without the usual end of the encryption, as many servers do it.
    Fail::Lost(if why.contains("close_notify") { "the server closed the connection".into() } else { why })
}

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Atom(String),
    Text(Bytes),
    List(Vec<Value>),
}
impl Value {
    pub fn text(&self) -> Option<&str> {
        match self {
            Value::Atom(a) => Some(a),
            Value::Text(b) => std::str::from_utf8(b).ok(),
            Value::List(_) => None,
        }
    }
    pub fn number<T: std::str::FromStr>(&self) -> Option<T> {
        self.text()?.parse().ok()
    }
    pub fn is(&self, word: &str) -> bool {
        matches!(self, Value::Atom(a) if a.eq_ignore_ascii_case(word))
    }
    pub fn list(&self) -> &[Value] {
        if let Value::List(l) = self { l } else { &[] }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Reply {
    /// `code` is what stands in brackets, in capital letters.
    State { tag: String, word: String, code: String, text: String },
    /// The server waits for more.
    GoOn,
    Data(Vec<Value>),
}

pub struct Wire {
    stream: BufReader<Box<dyn Stream>>,
    count: u32,
    can: BTreeSet<String>,
    pub greeting: String,
    /// So many bytes may still come for this command.
    left: usize,
}
impl Wire {
    /// Encrypted, and signed in.
    pub async fn connect(connector: &Connector, server: &Server, user: &str, password: &str) -> Did<Wire> {
        let connector = server.accepting(connector).map_err(Fail::Connect)?;
        let mut w = match server.security {
            Security::Tls => Wire::greeted(connector.tls(&server.host, server.port).await.map_err(Fail::Connect)?).await?,
            Security::StartTls => {
                let mut w = Wire::greeted(connector.plain(&server.host, server.port).await.map_err(Fail::Connect)?).await?;
                w.run("STARTTLS", |_| {}).await?;
                // Whatever came along with the reply was not encrypted, so somebody else could have written it.
                if !w.stream.buffer().is_empty() {
                    return Err(lost("the server sent too much before the encryption"));
                }
                let stream = connector.upgrade(w.stream.into_inner(), &server.host).await.map_err(Fail::Connect)?;
                Wire { stream: BufReader::new(stream), can: BTreeSet::new(), ..w }
            }
        };
        w.read_abilities().await?;
        w.sign_in(user, password).await?;
        w.read_abilities().await?;
        Ok(w)
    }
    async fn greeted(stream: Box<dyn Stream>) -> Did<Wire> {
        let mut w = Wire { stream: BufReader::with_capacity(64 << 10, stream), count: 0, can: BTreeSet::new(), greeting: String::new(), left: ENOUGH };
        match state(&w.line().await?) {
            Some(Reply::State { tag, word, text, .. }) if tag == "*" => if word == "OK" { w.greeting = text } else { return Err(Fail::Lost(format!("the server said: {text}"))) },
            _ => return Err(lost("this is not a server for IMAP")),
        }
        Ok(w)
    }
    async fn read_abilities(&mut self) -> Did<()> {
        let mut can = BTreeSet::new();
        self.run("CAPABILITY", |r| {
            if let Reply::Data(v) = r && v[0].is("CAPABILITY") {
                can.extend(v[1..].iter().filter_map(|c| c.text()).map(str::to_uppercase));
            }
        }).await?;
        self.can = can;
        Ok(())
    }
    pub fn can(&self, what: &str) -> bool {
        self.can.contains(what)
    }

    async fn sign_in(&mut self, user: &str, password: &str) -> Did<()> {
        let done = if self.can("AUTH=PLAIN") {
            let secret = STANDARD.encode(format!("\0{user}\0{password}"));
            if self.can("SASL-IR") {
                self.run(&format!("AUTHENTICATE PLAIN {secret}"), |_| {}).await
            } else {
                self.run_with("AUTHENTICATE PLAIN", secret.as_bytes(), |_| {}).await
            }
        } else {
            if [user, password].iter().any(|t| t.contains(['\r', '\n', '\0'])) {
                return Err(Fail::SignIn("name or password have a line break in them".into()));
            }
            self.run(&format!("LOGIN {} {}", quoted(user), quoted(password)), |_| {}).await
        };
        match done {
            Err(Fail::No { code, text }) if !later(&code) => {
                let low = text.to_lowercase();
                if ["too many", "try again later", "temporar"].iter().any(|t| low.contains(t)) {
                    return Err(Fail::Other(ProviderError::Later { seconds: 300 }));
                }
                Err(Fail::SignIn(text))
            }
            other => other.map(|_| ()),
        }
    }

    /// Runs a command until the server says that it is done. Gives the code of that.
    pub async fn run(&mut self, command: &str, each: impl FnMut(&Reply)) -> Did<String> {
        self.run_large(command, 0, each).await
    }
    /// The same for a command that brings so many bytes of mails.
    pub async fn run_large(&mut self, command: &str, bytes: usize, each: impl FnMut(&Reply)) -> Did<String> {
        let tag = self.send(command).await?;
        self.left += bytes;
        self.finish(&tag, each).await
    }
    /// The same, with something the server has to ask for.
    pub async fn run_with(&mut self, command: &str, more: &[u8], each: impl FnMut(&Reply)) -> Did<String> {
        let tag = self.send(command).await?;
        loop {
            match self.reply().await? {
                Reply::GoOn => break,
                Reply::State { tag: t, code, text, .. } if t == tag => return Err(Fail::No { code, text }),
                _ => {}
            }
        }
        self.write(more).await?;
        self.write(b"\r\n").await?;
        self.finish(&tag, each).await
    }
    pub async fn send(&mut self, command: &str) -> Did<String> {
        self.count += 1;
        self.left = ENOUGH;
        let tag = format!("A{}", self.count);
        self.write(format!("{tag} {command}\r\n").as_bytes()).await?;
        Ok(tag)
    }
    pub async fn write(&mut self, bytes: &[u8]) -> Did<()> {
        for part in bytes.chunks(64 << 10) {
            timeout(PATIENCE, self.stream.write_all(part)).await.map_err(|_| lost("it took too long"))?.map_err(lost)?;
        }
        timeout(PATIENCE, self.stream.flush()).await.map_err(|_| lost("it took too long"))?.map_err(lost)
    }
    pub async fn finish(&mut self, tag: &str, mut each: impl FnMut(&Reply)) -> Did<String> {
        let mut bye = None;
        loop {
            let reply = match self.reply().await {
                // The last words say more than "closed".
                Err(Fail::Lost(why)) => return Err(Fail::Lost(bye.unwrap_or(why))),
                r => r?,
            };
            match reply {
                Reply::State { tag: t, word, code, text } if t == tag => return if word == "OK" { Ok(code) } else { Err(Fail::No { code, text }) },
                Reply::State { word, text, .. } if word == "BYE" => bye = Some(format!("the server said: {text}")),
                r => each(&r),
            }
        }
    }

    /// Waits until the server says something, without a limit. Nothing is lost if this is given up.
    pub async fn ready(&mut self) -> Did<()> {
        if self.stream.fill_buf().await.map_err(lost)?.is_empty() { Err(lost("the server closed the connection")) } else { Ok(()) }
    }
    pub async fn reply(&mut self) -> Did<Reply> {
        loop {
            let line = self.line().await?;
            if line.first() == Some(&b'+') {
                return Ok(Reply::GoOn);
            }
            if let Some(state) = state(&line) {
                return Ok(state);
            }
            let mut tokens = vec![];
            let mut line = &line[..];
            let mut next;
            loop {
                let more = literal(line);
                if !tokenize(more.map_or(line, |(rest, _)| rest), &mut tokens) || tokens.len() >= MOST_VALUES {
                    return Err(too_much());
                }
                let Some((_, size)) = more else { break };
                tokens.push(Token::Value(Value::Text(self.exactly(size).await?)));
                next = self.line().await?;
                line = &next;
            }
            let mut values = nest(&mut tokens.into_iter());
            // Anything else is not for us, e.g. an empty line.
            if values.len() > 1 && values[0].is("*") {
                values.remove(0);
                return Ok(Reply::Data(values));
            }
        }
    }
    async fn line(&mut self) -> Did<Vec<u8>> {
        let mut line = vec![];
        loop {
            let got = timeout(PATIENCE, self.stream.fill_buf()).await.map_err(|_| lost("the server does not answer"))?.map_err(lost)?;
            if got.is_empty() {
                return Err(lost("the server closed the connection"));
            }
            let end = got.iter().position(|b| *b == b'\n');
            line.extend_from_slice(&got[..end.unwrap_or(got.len())]);
            let used = end.map_or(got.len(), |e| e + 1);
            self.stream.consume(used);
            self.left = self.left.checked_sub(used).ok_or_else(too_much)?;
            if end.is_some() {
                line.pop_if(|b| *b == b'\r');
                return Ok(line);
            }
        }
    }
    /// What is larger than `LARGEST` is cut.
    async fn exactly(&mut self, whole: usize) -> Did<Bytes> {
        let size = whole.min(LARGEST);
        self.left = self.left.checked_sub(size).filter(|_| whole < 4 << 30).ok_or_else(too_much)?;
        // Memory is only taken for what really comes.
        let mut all = Vec::with_capacity(size.min(1 << 20));
        while all.len() < size {
            let mut rest = (&mut self.stream).take((size - all.len()) as u64);
            let n = timeout(PATIENCE, rest.read_buf(&mut all)).await.map_err(|_| lost("the server does not answer"))?.map_err(lost)?;
            if n == 0 {
                return Err(lost("the server closed the connection"));
            }
        }
        let mut rest = whole - size;
        while rest > 0 {
            let got = timeout(PATIENCE, self.stream.fill_buf()).await.map_err(|_| lost("the server does not answer"))?.map_err(lost)?.len().min(rest);
            if got == 0 {
                return Err(lost("the server closed the connection"));
            }
            self.stream.consume(got);
            rest -= got;
        }
        Ok(all.into())
    }
}

/// `* OK [CODE] text`, or with a tag. These never have quotes or sizes with a meaning.
fn state(line: &[u8]) -> Option<Reply> {
    let line = String::from_utf8_lossy(line);
    let (tag, rest) = line.split_once(' ')?;
    let (word, rest) = rest.split_once(' ').unwrap_or((rest, ""));
    let word = word.to_ascii_uppercase();
    if !["OK", "NO", "BAD", "BYE", "PREAUTH"].contains(&&*word) {
        return None;
    }
    let (code, text) = rest.strip_prefix('[').and_then(|r| r.split_once(']')).unwrap_or(("", rest));
    Some(Reply::State { tag: tag.into(), word, code: code.to_ascii_uppercase(), text: short(text) })
}
/// `... {12}`: the next 12 bytes are the value.
fn literal(line: &[u8]) -> Option<(&[u8], usize)> {
    let start = line.strip_suffix(b"}")?.iter().rposition(|b| *b == b'{')?;
    let size = std::str::from_utf8(&line[start + 1..line.len() - 1]).ok()?;
    Some((&line[..start], size.trim_end_matches('+').parse().ok()?))
}

enum Token {
    Open,
    Close,
    Value(Value),
}
/// `false` if there are too many.
fn tokenize(mut s: &[u8], out: &mut Vec<Token>) -> bool {
    while let Some(&b) = s.first() {
        if out.len() >= MOST_VALUES {
            return false;
        }
        let used = match b {
            b' ' | b'\t' => 1,
            b'(' => { out.push(Token::Open); 1 }
            b')' => { out.push(Token::Close); 1 }
            b'"' => {
                let (mut text, mut n) = (vec![], 1);
                while n < s.len() && s[n] != b'"' {
                    if s[n] == b'\\' && n + 1 < s.len() {
                        n += 1;
                    }
                    text.push(s[n]);
                    n += 1;
                }
                out.push(Token::Value(Value::Text(text.into())));
                (n + 1).min(s.len())
            }
            _ => {
                // What is in brackets belongs together: `BODY[HEADER.FIELDS (TO)]`
                let mut inside = false;
                let end = s.iter().position(|b| {
                    inside = (inside || *b == b'[') && *b != b']';
                    !inside && b" ()\"\t".contains(b)
                });
                let end = end.unwrap_or(s.len());
                out.push(Token::Value(Value::Atom(String::from_utf8_lossy(&s[..end]).into())));
                end
            }
        };
        s = &s[used..];
    }
    true
}
fn nest(tokens: &mut std::vec::IntoIter<Token>) -> Vec<Value> {
    // Without recursion, as a server could send a million brackets.
    let mut open = vec![vec![]];
    for t in tokens {
        match t {
            Token::Open => open.push(vec![]),
            Token::Close if open.len() > 1 => {
                let list = open.pop().unwrap_or_default();
                // Deeper ones are nothing we ask for, and dropping them would need as much stack.
                if open.len() < 50 {
                    open.last_mut().unwrap().push(Value::List(list));
                }
            }
            Token::Close => {}
            Token::Value(v) => open.last_mut().unwrap().push(v),
        }
    }
    while open.len() > 1 {
        let list = open.pop().unwrap_or_default();
        if open.len() < 50 {
            open.last_mut().unwrap().push(Value::List(list));
        }
    }
    open.pop().unwrap_or_default()
}

pub fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Names of folders are written in an odd way: `Entw&APw-rfe` is `Entwürfe`.
pub fn readable(name: &str) -> String {
    let mut out = String::new();
    let mut rest = name;
    while let Some((before, after)) = rest.split_once('&') {
        out += before;
        let Some((code, end)) = after.split_once('-') else {
            return name.into();
        };
        if code.is_empty() {
            out.push('&');
        } else {
            let Ok(bytes) = base64::engine::general_purpose::STANDARD_NO_PAD.decode(code.replace(',', "/")).or_else(|_| LOOSE.decode(code.replace(',', "/"))) else {
                return name.into();
            };
            let units: Vec<u16> = bytes.chunks_exact(2).map(|b| u16::from_be_bytes([b[0], b[1]])).collect();
            out += &String::from_utf16_lossy(&units);
        }
        rest = end;
    }
    out + rest
}
const LOOSE: base64::engine::GeneralPurpose = base64::engine::GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    base64::engine::GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(base64::engine::DecodePaddingMode::Indifferent),
);

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;

    /// Comes in pieces of three bytes.
    async fn replies(text: &[u8]) -> Vec<Result<Reply, String>> {
        replies_in(3, text).await
    }
    async fn replies_in(pieces: usize, text: &[u8]) -> Vec<Result<Reply, String>> {
        let (ours, mut theirs) = tokio::io::duplex(pieces);
        let text = text.to_vec();
        tokio::spawn(async move { theirs.write_all(&text).await });
        let mut w = Wire { stream: BufReader::new(Box::new(ours)), count: 0, can: BTreeSet::new(), greeting: String::new(), left: ENOUGH };
        let mut all = vec![];
        loop {
            match w.reply().await {
                Ok(r) => all.push(Ok(r)),
                Err(Fail::Lost(e)) => {
                    all.push(Err(e));
                    return all;
                }
                Err(e) => panic!("{e:?}"),
            }
        }
    }
    fn atom(a: &str) -> Value {
        Value::Atom(a.into())
    }
    fn text(t: &str) -> Value {
        Value::Text(Bytes::copy_from_slice(t.as_bytes()))
    }

    #[tokio::test]
    async fn what_servers_say() {
        let all = replies(b"* 1 FETCH (UID 5 BODY[HEADER.FIELDS (TO)]<0> {7}\r\na)\r\n\"{3 FLAGS (\\Seen))\r\n\r\n* LIST () \"/\" \"a \\\"b\\\\ \xc3\xbc\"\n+\r\n* ok [uidnext 3] it's (odd {9}\r\nA1 NO\r\n* LIST () NIL {0}\r\n\r\n* SEARCH").await;
        let data = |v| Ok(Reply::Data(v));
        assert_eq!(all, [
            data(vec![atom("1"), atom("FETCH"), Value::List(vec![atom("UID"), atom("5"), atom("BODY[HEADER.FIELDS (TO)]<0>"), text("a)\r\n\"{3"), atom("FLAGS"), Value::List(vec![atom("\\Seen")])])]),
            data(vec![atom("LIST"), Value::List(vec![]), text("/"), text("a \"b\\ ü")]),
            Ok(Reply::GoOn),
            Ok(Reply::State { tag: "*".into(), word: "OK".into(), code: "UIDNEXT 3".into(), text: "it's (odd {9}".into() }),
            Ok(Reply::State { tag: "A1".into(), word: "NO".into(), code: "".into(), text: "".into() }),
            data(vec![atom("LIST"), Value::List(vec![]), atom("NIL"), text("")]),
            Err("the server closed the connection".into()),
        ]);
    }
    #[tokio::test]
    async fn broken_replies_do_no_harm() {
        let deep = [&b"* X "[..], &b"(".repeat(300_000), b"\r\n* 1 EXISTS\r\n"].concat();
        assert_eq!(replies(&deep).await.len(), 3);
        let closed = [&b"* X "[..], &b"(".repeat(300_000), &b")".repeat(300_000), b"\r\n* 1 EXISTS\r\n"].concat();
        assert_eq!(replies(&closed).await.len(), 3);
        for odd in [&b"* 1 FETCH (BODY[ {3}\r\nab"[..], b"* 1 FETCH (BODY[] {99999999999}\r\n", b"* 1 FETCH (BODY[] {99999999999999999999999999}\r\n", b")))\r\n", b"* \"\\", b"\r\n\r\n", b"*\r\n"] {
            assert!(replies(odd).await.last().unwrap().is_err());
        }
    }
    /// The server goes on for ever with one reply. Says how many bytes it got rid of.
    async fn endless(start: &'static [u8], again: &'static [u8], left: usize) -> (Result<Reply, Fail>, usize) {
        let (ours, mut theirs) = tokio::io::duplex(1 << 20);
        let again = again.repeat((1 << 20) / again.len());
        let server = tokio::spawn(async move {
            let mut sent = start.len();
            let _ = theirs.write_all(start).await;
            while theirs.write_all(&again).await.is_ok() {
                sent += again.len();
            }
            sent
        });
        let mut w = Wire { stream: BufReader::new(Box::new(ours)), count: 0, can: BTreeSet::new(), greeting: String::new(), left };
        let r = w.reply().await;
        drop(w);
        (r, server.await.unwrap())
    }
    #[tokio::test]
    async fn one_endless_reply() {
        for (start, again) in [(&b"* "[..], &b"x"[..]), (b"* ", b"1 "), (b"* 1 FETCH (", b"X {3}\r\nabc "), (b"* 1 FETCH (", b"BODY[] {104857600}\r\n"), (b"", b"\r\n"), (b"* OK ", b"y")] {
            let (r, sent) = endless(start, again, ENOUGH).await;
            assert!(matches!(r, Err(Fail::Lost(ref why)) if why.contains("too much")), "{r:?}");
            assert!(sent < ENOUGH + (4 << 20), "{sent}");
        }
        // Small values need more memory than they are long.
        for (much, fine) in [(1_000_000, true), (1_200_000, false)] {
            let all = replies_in(1 << 20, &[&b"* SEARCH"[..], &b" 1".repeat(much), b"\r\n"].concat()).await;
            assert_eq!(all[0].is_ok(), fine);
        }
    }
    #[tokio::test]
    async fn limits_are_for_one_command() {
        assert!(!tokenize(&b"1 ".repeat(MOST_VALUES + 1), &mut vec![]), "it stops at once, not at the end of the line");
        let (ours, _theirs) = tokio::io::duplex(1 << 10);
        let mut w = Wire { stream: BufReader::new(Box::new(ours)), count: 0, can: BTreeSet::new(), greeting: String::new(), left: 0 };
        w.send("NOOP").await.unwrap();
        assert_eq!(w.left, ENOUGH, "a connection lasts for days");
    }
    #[tokio::test]
    async fn a_mail_that_is_too_large_is_cut() {
        let (ours, mut theirs) = tokio::io::duplex(1 << 20);
        tokio::spawn(async move {
            let size = LARGEST + 5_000_000;
            theirs.write_all(format!("* 1 FETCH (UID 1 BODY[] {{{size}}}\r\n").as_bytes()).await.unwrap();
            theirs.write_all(&vec![b'a'; size]).await.unwrap();
            theirs.write_all(b")\r\n* 7 EXISTS\r\n").await.unwrap();
        });
        let mut w = Wire { stream: BufReader::new(Box::new(ours)), count: 0, can: BTreeSet::new(), greeting: String::new(), left: ENOUGH + LARGEST };
        let Reply::Data(v) = w.reply().await.unwrap() else { panic!() };
        assert!(matches!(&v[2].list()[3], Value::Text(b) if b.len() == LARGEST));
        assert_eq!(w.reply().await.unwrap(), Reply::Data(vec![atom("7"), atom("EXISTS")]), "what follows is read as usual");
    }
    #[test]
    fn names() {
        for (name, is) in [("INBOX", "INBOX"), ("Entw&APw-rfe", "Entwürfe"), ("A&-B", "A&B"), ("&U,BTFw-", "台北"), ("&2D3eAA-", "😀"), ("&", "&"), ("&!!-", "&!!-"), ("a&APw", "a&APw")] {
            assert_eq!(readable(name), is);
        }
        assert_eq!(quoted(r#"a"b\"#), r#""a\"b\\""#);
    }
}
