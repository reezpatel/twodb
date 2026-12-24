use super::{Mailto, Person, html, line, parse::header_id};
use ammonia::Url;
use mail_builder::{
    MessageBuilder,
    headers::{address::Address, content_type::ContentType, date::Date, message_id::MessageId, raw::Raw},
    mime::{BodyPart, MimePart},
};
use std::{borrow::Cow, fmt};

/// A mail to be sent. There is no place for `Bcc`: whoever sends it gives these addresses to the server.
#[derive(Debug, Clone, Default)]
pub struct NewMail {
    /// Without `<>`. See [`new_header_id`].
    pub header_id: String,
    /// Milliseconds since 1970.
    pub at: i64,
    pub sender: Person,
    pub recipients: Vec<Person>,
    pub cc: Vec<Person>,
    /// Everybody gets it as `Bcc`. The mail then says `undisclosed-recipients`.
    pub hidden_only: bool,
    pub reply_to: Vec<Person>,
    pub subject: String,
    /// Made from `html` if it is missing.
    pub text: Option<String>,
    /// It is cleaned. Pictures: `cid:` for files that are with it, or `https:`.
    pub html: Option<String>,
    pub files: Vec<NewFile>,
    /// `header_id` of the mail it answers.
    pub in_reply_to: Option<String>,
    /// `references` of that mail.
    pub references: Vec<String>,
    /// An invitation, an answer to one, or that it does not take place.
    pub calendar: Option<CalendarPart>,
}
#[derive(Debug, Clone, Default)]
pub struct NewFile {
    pub name: String,
    pub kind: String,
    pub bytes: Vec<u8>,
    /// Shown in the text as `cid:` and this.
    pub content_id: Option<String>,
}
#[derive(Debug, Clone)]
pub struct CalendarPart {
    /// `REQUEST`, `REPLY` or `CANCEL`, the same as in the text.
    pub method: String,
    /// From [`calendar::write`](crate::calendar::write) or [`calendar::reply`](crate::calendar::reply).
    pub text: String,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WriteError {
    /// Not an address mail can be sent to.
    Address(String),
    NoRecipient,
    /// The id is missing or has wrong characters.
    HeaderId,
}
impl fmt::Display for WriteError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            Self::Address(a) => write!(f, "\"{}\" is not a mail address.", line(a, 100)),
            Self::NoRecipient => write!(f, "The mail has no recipient."),
            Self::HeaderId => write!(f, "The Message-ID is missing or wrong."),
        }
    }
}
impl std::error::Error for WriteError {}

/// A new `Message-ID`, without `<>`, with the domain of the sender.
pub fn new_header_id(sender: &str) -> String {
    let mut random = [0u8; 16];
    // Without random numbers nothing on the server works.
    getrandom::fill(&mut random).expect("the system gives random numbers");
    let hex: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let domain = address(sender).ok().and_then(|a| Some(a.rsplit_once('@')?.1.to_string()));
    format!("{hex}@{}", domain.as_deref().unwrap_or("localhost"))
}

/// The address as it goes to the server, with the domain in ASCII.
pub(super) fn address(a: &str) -> Result<String, WriteError> {
    let wrong = || WriteError::Address(a.into());
    let (name, domain) = a.trim().rsplit_once('@').ok_or_else(wrong)?;
    let ok = !name.is_empty() && name.len() <= 200 && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-/=?^_`{|}~.".contains(&b));
    let plain = !domain.is_empty() && !domain.contains(|c: char| c.is_whitespace() || c.is_control() || (c.is_ascii() && !c.is_ascii_alphanumeric() && !".-".contains(c)));
    let host = Url::parse(&format!("http://{domain}/")).ok().and_then(|u| u.host_str().map(String::from));
    // A number as host is read as an address of a computer.
    let host = host.filter(|h| h.len() <= 253 && !h.contains(['[', '%']) && h.parse::<std::net::Ipv4Addr>().is_err());
    match host {
        Some(host) if ok && plain => Ok(format!("{name}@{host}")),
        _ => Err(wrong()),
    }
}
fn addresses(people: &[Person]) -> Result<Address<'static>, WriteError> {
    let one = |p: &Person| Ok(Address::new_address(Some(header_text(&p.name, 200)).filter(|n| !n.is_empty()), address(&p.address)?));
    Ok(Address::new_list(people.iter().map(one).collect::<Result<_, _>>()?))
}
/// Whoever writes about `=?utf-8?Q?x?=` means these characters. With a space at the end, `mail-builder`
/// encodes the text, so nobody decodes it a second time. Readers remove the space.
fn header_text(s: &str, max: usize) -> String {
    let s = line(s, max);
    if s.contains("=?") { s + " " } else { s }
}
fn kind(k: &str) -> &str {
    let word = |s: &str| !s.is_empty() && s.len() < 100 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(&b));
    match k.split_once('/') {
        // These two may not be in base64.
        Some((a, b)) if word(a) && word(b) && !a.eq_ignore_ascii_case("multipart") && !a.eq_ignore_ascii_case("message") => k,
        _ => "application/octet-stream",
    }
}

pub fn write(mail: &NewMail) -> Result<Vec<u8>, WriteError> {
    if mail.recipients.is_empty() && mail.cc.is_empty() && !mail.hidden_only {
        return Err(WriteError::NoRecipient);
    }
    let mut m = MessageBuilder::new()
        .message_id(header_id(&mail.header_id).filter(|i| i.is_ascii() && i.contains('@')).ok_or(WriteError::HeaderId)?)
        .date(Date::new(mail.at.div_euclid(1000)))
        .from(addresses(std::slice::from_ref(&mail.sender))?);
    if !mail.recipients.is_empty() {
        m = m.to(addresses(&mail.recipients)?);
    }
    if mail.recipients.is_empty() && mail.cc.is_empty() {
        m = m.header("To", Raw::new("undisclosed-recipients:;"));
    }
    if !mail.cc.is_empty() {
        m = m.cc(addresses(&mail.cc)?);
    }
    if !mail.reply_to.is_empty() {
        m = m.reply_to(addresses(&mail.reply_to)?);
    }
    m = m.subject(header_text(&mail.subject, 1000));
    if let Some(id) = mail.in_reply_to.as_deref().and_then(header_id) {
        let mut all: Vec<String> = vec![];
        for r in mail.references.iter().filter_map(|r| header_id(r)).filter(|r| *r != id) {
            if !all.contains(&r) {
                all.push(r);
            }
        }
        // The first one and the newest are what matters.
        if all.len() > 50 {
            all.drain(1..=all.len() - 50);
        }
        all.push(id.clone());
        m = m.in_reply_to(MessageId::new(id)).references(MessageId::new_list(all.into_iter()));
    }
    Ok(m.body(body(mail)).write_to_vec().expect("writing to memory does not fail"))
}

fn body(mail: &NewMail) -> MimePart<'_> {
    let html = mail.html.as_deref().filter(|h| !h.trim().is_empty()).map(html::for_sending);
    let text = match (&mail.text, &html) {
        (Some(t), _) => t.clone(),
        (None, Some((_, t))) => t.clone(),
        _ => String::new(),
    };
    let mut same = vec![text_part("text/plain", text)];
    let (shown, files): (Vec<_>, Vec<_>) = mail.files.iter().partition(|f| html.is_some() && f.content_id.as_deref().and_then(header_id).is_some());
    if let Some((h, _)) = html {
        same.push(text_part("text/html", format!("<!DOCTYPE html>\n<html><head><meta charset=\"utf-8\"></head><body>{h}</body></html>\n")));
    }
    if let Some(c) = &mail.calendar {
        let method = if c.method.bytes().all(|b| b.is_ascii_alphabetic()) { c.method.to_ascii_uppercase() } else { String::new() };
        let kind = ContentType::new("text/calendar").attribute("charset", "utf-8").attribute("method", method);
        same.push(MimePart::new(kind, BodyPart::Text(Cow::Borrowed(&c.text))));
    }
    let mut all = around("multipart/alternative", same);
    if !shown.is_empty() {
        let mut parts = vec![all];
        parts.extend(shown.into_iter().map(|f| file(f).inline_as(f)));
        all = MimePart::new("multipart/related", parts);
    }
    let mut parts = vec![all];
    parts.extend(files.into_iter().map(|f| file(f).attachment(name(f))));
    around("multipart/mixed", parts)
}
fn around<'x>(kind: &'x str, mut parts: Vec<MimePart<'x>>) -> MimePart<'x> {
    match parts.len() {
        1 => parts.remove(0),
        _ => MimePart::new(kind, parts),
    }
}
fn text_part(kind: &'static str, text: String) -> MimePart<'static> {
    // The program that sends it makes the line breaks of mail out of these.
    let text = text.replace("\r\n", "\n").replace('\r', "\n").replace('\n', "\r\n");
    MimePart::new(ContentType::new(kind).attribute("charset", "utf-8"), BodyPart::Text(text.into()))
}
fn name(f: &NewFile) -> String {
    let name = line(&f.name, 200);
    if name.is_empty() { "file".into() } else { name }
}
/// Always in base64, also text, so that every byte arrives as it was.
fn file(f: &NewFile) -> MimePart<'_> {
    use base64::{Engine, prelude::BASE64_STANDARD};
    let encoded = BASE64_STANDARD.encode(&f.bytes);
    let mut lines = String::with_capacity(encoded.len() + encoded.len() / 38 + 2);
    let mut rest = encoded.as_str();
    while !rest.is_empty() {
        let (now, later) = rest.split_at(rest.len().min(76));
        lines.extend([now, "\r\n"]);
        rest = later;
    }
    MimePart::new(ContentType::new(kind(&f.kind)).attribute("name", name(f)), BodyPart::Binary(lines.into_bytes().into())).transfer_encoding("base64")
}
trait InlineAs<'x> {
    fn inline_as(self, f: &NewFile) -> Self;
}
impl<'x> InlineAs<'x> for MimePart<'x> {
    fn inline_as(self, f: &NewFile) -> Self {
        let id = f.content_id.as_deref().and_then(header_id).unwrap_or_default();
        self.header("Content-Disposition", ContentType::new("inline").attribute("filename", name(f))).cid(id)
    }
}

/// The mail that ends a subscription, for [`Unsubscribe::Mail`](super::Unsubscribe::Mail).
pub fn unsubscribe_mail(to: &Mailto, sender: &Person, at: i64) -> NewMail {
    NewMail {
        header_id: new_header_id(&sender.address),
        at,
        sender: sender.clone(),
        recipients: vec![Person::new("", &to.address)],
        subject: if to.subject.is_empty() { "unsubscribe".into() } else { to.subject.clone() },
        text: Some(if to.body.is_empty() { "unsubscribe".into() } else { to.body.clone() }),
        ..NewMail::default()
    }
}
