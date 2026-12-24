use super::{Person, Unsubscribe, Verified, html, line, quote, short, verify};
use crate::calendar::{Invitation, invitation};
use mail_parser::{AddressList, Charset, HeaderForm, HeaderName, Message, MessageParser, MessagePart, PartKind, PartRole, TextList};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

const MAX_PEOPLE: usize = 1000;
const MAX_IDS: usize = 100;
const MAX_FILES: usize = 500;

/// A mail, as far as Engage needs it. Ids are without `<` and `>`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Parsed {
    /// `Message-ID`, or one made from the content, which is the same each time.
    pub header_id: String,
    pub in_reply_to: Vec<String>,
    /// The oldest first.
    pub references: Vec<String>,
    pub sender: Person,
    pub recipients: Vec<Person>,
    pub cc: Vec<Person>,
    pub bcc: Vec<Person>,
    pub reply_to: Vec<Person>,
    pub subject: String,
    /// Milliseconds since 1970, as the sender says. It may be wrong or missing.
    pub at: Option<i64>,
    /// From the HTML if the mail has no plain text.
    pub text: String,
    /// Where older mails begin in `text`.
    pub quoted_at: Option<usize>,
    /// See [`Cleaned::html`](super::Cleaned::html).
    pub html: Option<String>,
    pub snippet: String,
    /// Pictures on the internet.
    pub pictures: Vec<String>,
    pub attachments: Vec<Attachment>,
    pub unsubscribe: Option<Unsubscribe>,
    pub verified: Verified,
    pub invitation: Option<Invitation>,
    /// Text or HTML were longer than 1 MB, or too complicated. The rest is in the original.
    pub cut: bool,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attachment {
    /// For [`attachment`].
    pub position: u32,
    /// Safe as the name of a file. Never empty.
    pub name: String,
    pub kind: String,
    pub size: u64,
    pub content_id: Option<String>,
    /// A picture that the text shows.
    pub inline: bool,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct File {
    pub name: String,
    pub kind: String,
    pub bytes: Vec<u8>,
}

static PARSER: LazyLock<MessageParser> = LazyLock::new(|| {
    MessageParser::new()
        .max_depth(32)
        .max_parts(2000)
        .max_headers(5000)
        .max_header_size(1 << 20)
        .max_header_values(20_000)
        .header(HeaderName::AuthenticationResults, HeaderForm::Raw)
        .header(HeaderName::ListUnsubscribe, HeaderForm::Raw)
        .header(HeaderName::ListUnsubscribePost, HeaderForm::Raw)
});

/// Every input gives a result. `server` is the name with which the receiving server signs its
/// `Authentication-Results`, e.g. `mx.google.com`; names below it count too. Empty: nothing is believed.
pub fn parse(bytes: &[u8], server: &str) -> Parsed {
    let Some(mail) = PARSER.parse(bytes) else { return Parsed { header_id: derived_id(bytes, None), ..Parsed::default() } };
    let h = mail.headers();
    let froms: Vec<_> = h.all_from().take(2).collect();
    let mut p = Parsed {
        header_id: h.message_id().and_then(header_id).unwrap_or_else(|| derived_id(bytes, Some(&mail))),
        in_reply_to: ids(h.in_reply_to()),
        references: ids(h.references()),
        sender: people(froms.first().copied().or(h.sender())).into_iter().next().unwrap_or_default(),
        recipients: people(h.to()),
        cc: people(h.cc()),
        bcc: people(h.bcc()),
        reply_to: people(h.reply_to()),
        subject: line(h.subject().unwrap_or_default(), 1000),
        at: h.date().filter(|d| d.is_valid()).map(|d| d.to_timestamp().saturating_mul(1000)),
        ..Parsed::default()
    };
    let raw = |name: HeaderName<'static>| h.all(name).next().map(|v| String::from_utf8_lossy(v.raw_value()).into_owned());
    p.unsubscribe = verify::unsubscribe(&raw(HeaderName::ListUnsubscribe).unwrap_or_default(), &raw(HeaderName::ListUnsubscribePost).unwrap_or_default());
    // With two senders nobody knows which one was checked.
    let one_sender = froms.len() == 1 && froms[0].mailboxes().count() == 1;
    p.verified = match raw(HeaderName::AuthenticationResults) {
        Some(_) if !one_sender => Verified::Fail,
        Some(results) => verify::verdict(&results, server, &p.sender.address),
        None => Verified::Unknown,
    };
    let inline = read_text(&mail, &mut p);
    read_files(&mail, &mut p, &inline);
    p
}

fn read_text(mail: &Message, p: &mut Parsed) -> Vec<String> {
    let mut plain = String::new();
    for part in mail.text_body().filter(|t| matches!(t.kind(), PartKind::Text)) {
        let (text, cut) = text_of(&part, html::MAX);
        p.cut |= cut;
        if !plain.is_empty() && !text.is_empty() {
            plain.push('\n');
        }
        plain += &text;
    }
    // Parts were promised, but there are none.
    let root = mail.root_part();
    if root.is_text() && root.role() == PartRole::Attachment && root.content_type().is_some_and(|c| c.ctype().eq_ignore_ascii_case("multipart")) {
        let body = root.raw_body();
        plain = String::from_utf8_lossy(&body[..body.len().min(html::MAX)]).replace("\r\n", "\n").replace('\0', "");
    }
    let mut source = String::new();
    if mail.html_body().any(|b| matches!(b.kind(), PartKind::Html)) {
        for part in mail.html_body().filter(MessagePart::is_text) {
            let (text, cut) = text_of(&part, html::MAX_SOURCE);
            p.cut |= cut;
            source += &if matches!(part.kind(), PartKind::Html) { text } else { html::from_text(&text) };
        }
    }
    let mut start = String::new();
    let mut inline = vec![];
    let mut from_html = None;
    if !source.is_empty() {
        let cleaned;
        (cleaned, start) = html::clean_with(&source, true);
        p.cut |= cleaned.cut;
        p.pictures = cleaned.pictures;
        inline = cleaned.inline;
        from_html = Some((cleaned.text, cleaned.quoted_at));
        p.html = Some(cleaned.html).filter(|h| !h.is_empty());
    }
    let plain = short(&plain, html::MAX);
    p.cut |= plain.len() == html::MAX;
    p.snippet = quote::snippet(if start.trim().is_empty() { plain } else { &start });
    (p.text, p.quoted_at) = match from_html {
        Some(from_html) if plain.trim().is_empty() => from_html,
        _ => (plain.trim_end().to_string(), quote::quoted_at(plain.trim_end())),
    };
    inline
}

fn read_files(mail: &Message, p: &mut Parsed, inline: &[String]) {
    let root = mail.root().id();
    let no_parts = !p.text.is_empty();
    for (position, part) in mail.parts().enumerate() {
        if part.message().id() != root || part.is_multipart() {
            continue;
        }
        if position == 0 && no_parts && part.is_text() && kind_of(&part).starts_with("multipart/") {
            continue;
        }
        let kind = kind_of(&part);
        let calendar = matches!(kind.as_str(), "text/calendar" | "application/ics");
        if calendar && p.invitation.is_none() {
            p.invitation = invitation(&part.decoded(), "UTC");
        }
        let named = part.attachment_name().is_some();
        let hidden = match part.role() {
            PartRole::Container | PartRole::TextBody | PartRole::HtmlBody | PartRole::CopiedBody => true,
            // Beside the text of one kind of a mail, but not in the other kind: a file, so that it is not lost.
            PartRole::Dropped => !named && part.is_text() && p.text.contains(text_of(&part, html::MAX).0.trim()),
            PartRole::Attachment | PartRole::MediaBody => {
                matches!(kind.as_str(), "application/pgp-signature" | "application/pkcs7-signature" | "application/x-pkcs7-signature" | "text/x-amp-html")
                    || (calendar && !named && p.invitation.is_some())
            }
        };
        if hidden {
            continue;
        }
        if p.attachments.len() >= MAX_FILES {
            p.cut = true;
            break;
        }
        let content_id = part.content_id().map(|i| line(i.trim_matches(['<', '>', ' ']), 500)).filter(|i| !i.is_empty());
        p.attachments.push(Attachment {
            position: position as u32,
            name: name_of(&part, &kind),
            size: part.decoded_len() as u64,
            inline: content_id.as_ref().is_some_and(|c| inline.iter().any(|i| i.eq_ignore_ascii_case(c))),
            content_id,
            kind,
        });
    }
}

/// Takes a file out of the original mail, by [`Attachment::position`].
pub fn attachment(bytes: &[u8], position: u32) -> Option<File> {
    let mail = PARSER.parse(bytes)?;
    let part = mail.parts().nth(position as usize).filter(|p| !p.is_multipart())?;
    let kind = kind_of(&part);
    Some(File { name: name_of(&part, &kind), kind, bytes: part.decoded().into_owned() })
}

fn kind_of(part: &MessagePart) -> String {
    let word = |s: &str| !s.is_empty() && s.len() < 100 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(&b));
    let kind = part.content_type().and_then(|c| Some((c.ctype().to_ascii_lowercase(), c.subtype()?.to_ascii_lowercase())));
    match kind.filter(|(a, b)| word(a) && word(b)) {
        Some((a, b)) => format!("{a}/{b}"),
        None if part.is_message() => "message/rfc822".into(),
        None if part.content_type().is_none() && part.is_text() => "text/plain".into(),
        None => "application/octet-stream".into(),
    }
}
fn name_of(part: &MessagePart, kind: &str) -> String {
    let name = line(part.attachment_name().unwrap_or_default(), 200).replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "_");
    let name = name.trim_matches(['.', ' ']);
    if !name.is_empty() {
        // A leading dot would hide the file.
        return name.to_string();
    }
    match kind {
        "application/ms-tnef" | "application/vnd.ms-tnef" => "winmail.dat",
        "application/pdf" => "file.pdf",
        "image/gif" => "image.gif",
        "image/jpeg" | "image/jpg" => "image.jpg",
        "image/png" => "image.png",
        "message/rfc822" => "message.eml",
        "text/calendar" | "application/ics" => "invite.ics",
        "text/html" => "file.html",
        "text/plain" => "file.txt",
        _ => "file",
    }
    .into()
}

fn people(list: Option<AddressList>) -> Vec<Person> {
    let all = list.into_iter().flat_map(|l| l.mailboxes()).take(MAX_PEOPLE);
    all.map(|m| Person { name: line(m.name().unwrap_or_default(), 200), address: line(m.address().unwrap_or_default(), 320).replace(' ', "") })
        .filter(|p| !p.address.is_empty() || !p.name.is_empty())
        .collect()
}
/// Without `<>`. `None` if it is not usable.
pub(super) fn header_id(id: &str) -> Option<String> {
    let id = id.trim().trim_matches(['<', '>']);
    let ok = !id.is_empty() && id.len() <= 900 && !id.contains(|c: char| c.is_whitespace() || c.is_control() || matches!(c, '<' | '>'));
    ok.then(|| id.to_string())
}
/// Of a long list, the first and the newest ones.
fn ids(list: Option<TextList>) -> Vec<String> {
    let mut all: Vec<_> = list.into_iter().flat_map(|l| l.iter()).filter_map(header_id).collect();
    if all.len() > MAX_IDS {
        all.drain(1..=all.len() - MAX_IDS);
    }
    all
}
/// Not from headers that servers add on the way.
fn derived_id(bytes: &[u8], mail: Option<&Message>) -> String {
    let mut hash = Sha256::new();
    match mail {
        Some(m) => {
            for name in [HeaderName::From, HeaderName::To, HeaderName::Date, HeaderName::Subject] {
                for h in m.headers().all(name) {
                    hash.update(h.raw_value());
                }
                hash.update([0]);
            }
            hash.update(m.root_part().raw_body());
        }
        None => hash.update(bytes),
    }
    let hex: String = hash.finalize()[..16].iter().map(|b| format!("{b:02x}")).collect();
    format!("{hex}@without-id.invalid")
}

/// The text of a part, and whether something is missing. Many mails do not say their character set, or a
/// wrong one.
fn text_of(part: &MessagePart, max: usize) -> (String, bool) {
    let bytes = part.decoded();
    // Four bytes for a character are the most.
    let begin = &bytes[..bytes.len().min(max * 4)];
    let content = part.content_type();
    let label = content.and_then(|c| c.attribute("charset")).map(|l| l.trim().to_string()).or_else(|| in_html(part, begin));
    let known = label.as_deref().and_then(|l| Charset::from_label(l.as_bytes()));
    let ascii = label.as_deref().is_some_and(|l| l.eq_ignore_ascii_case("us-ascii") || l.eq_ignore_ascii_case("ascii"));
    let text = match known.filter(|_| !ascii) {
        Some(charset) => {
            let (text, broken) = charset.decode_checked(begin);
            // At a cut in the middle of a character, the bytes before it are right.
            match std::str::from_utf8(begin) {
                Ok(utf8) if broken => utf8.to_string(),
                Err(e) if broken && charset == Charset::Utf8 && e.valid_up_to() + 4 < begin.len() && !text_like_utf8(begin) => windows(begin),
                _ => text.into_owned(),
            }
        }
        None => match std::str::from_utf8(begin) {
            Err(e) if e.valid_up_to() + 4 < begin.len() || begin.len() == bytes.len() => windows(begin),
            _ => String::from_utf8_lossy(begin).into_owned(),
        },
    };
    let text = if text.contains('\r') { text.replace("\r\n", "\n").replace('\r', "\n") } else { text };
    let text = text.trim_start_matches('\u{feff}').replace('\0', "");
    let flowed = content.and_then(|c| c.attribute("format")).is_some_and(|f| f.eq_ignore_ascii_case("flowed"));
    let delete = content.and_then(|c| c.attribute("delsp")).is_some_and(|f| f.eq_ignore_ascii_case("yes"));
    let text = if flowed { unflowed(&text, delete) } else { text };
    let cut = text.len() > max || begin.len() < bytes.len();
    (short(&text, max).to_string(), cut)
}
fn windows(bytes: &[u8]) -> String {
    Charset::from_label(b"windows-1252").unwrap_or_default().decode(bytes).into_owned()
}
/// Mostly right, with a few broken places.
fn text_like_utf8(bytes: &[u8]) -> bool {
    let (mut good, mut bad) = (0usize, 0usize);
    for c in bytes.utf8_chunks() {
        good += c.valid().chars().filter(|c| !c.is_ascii()).count();
        bad += usize::from(!c.invalid().is_empty());
    }
    good > bad
}
/// `<meta charset=...>`, if the mail itself does not say it.
fn in_html(part: &MessagePart, bytes: &[u8]) -> Option<String> {
    if !matches!(part.kind(), PartKind::Html) {
        return None;
    }
    let start = String::from_utf8_lossy(&bytes[..bytes.len().min(2000)]).to_ascii_lowercase();
    let (_, after) = start.split_once("charset=")?;
    let label: String = after.trim_start_matches(['"', '\'']).chars().take_while(|c| c.is_ascii_alphanumeric() || "-_:".contains(*c)).take(40).collect();
    Some(label).filter(|l| !l.is_empty() && !l.starts_with("utf-16"))
}
/// `format=flowed`: a line that ends with a space goes on in the next one.
fn unflowed(text: &str, delete: bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut before = None;
    for l in text.split('\n') {
        let depth = l.bytes().take_while(|b| *b == b'>').count();
        let rest = &l[depth..];
        let rest = rest.strip_prefix(' ').unwrap_or(rest);
        let signature = rest == "-- ";
        if before != Some(depth) || signature {
            if before.is_some() && !out.ends_with('\n') {
                out.push('\n');
            }
            out.extend(std::iter::repeat_n('>', depth));
            if depth > 0 {
                out.push(' ');
            }
        }
        before = None;
        if !signature && rest.ends_with(' ') {
            out += if delete { &rest[..rest.len() - 1] } else { rest };
            before = Some(depth);
        } else {
            out += rest;
            out.push('\n');
        }
    }
    out.truncate(out.trim_end().len());
    out
}
