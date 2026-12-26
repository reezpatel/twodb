//! The original of a mail, its files, pictures from the internet, and leaving mailing lists.
use crate::{Cx, Engage, accounts::with, receive::attachment_id, tables::FetchedRow, thinking, told};
use base64::{Engine, engine::general_purpose::STANDARD};
use bytes::Bytes;
use engage_core::rules::{error, invalid, not_found, now};
use engage_api::*;
use engage_core::mail::{self, Unsubscribe as Way};
use twodb_http::reqwest::header::{ACCEPT, CONTENT_TYPE, LOCATION, USER_AGENT};
use twodb_sdk::prelude::*;

const LARGEST_IMAGE: usize = 10 << 20;
const AGENT: &str = "Mozilla/5.0 (compatible; TwoDB)";

pub fn register(r: &mut Registrar<Engage>) {
    r.method(original);
    r.method(open);
    r.method(image);
    r.method(unsubscribe);
}
async fn my_message(cx: &Cx, id: Id<MessageRow>) -> Result<MessageRow> {
    cx.db().get(id).await?.ok_or_else(not_found)
}

/// The mail as it is at the provider. For those that could not be saved here.
async fn from_provider(cx: &Cx, m: &MessageRow) -> Result<Bytes> {
    let gone = || error("engage.not_found", "The original of this mail is not here, and not at the provider any more.");
    let id = m.id;
    let known = cx.db().unfiltered("the original of a mail").all(FetchedRow::query().filter(FetchedRow::MESSAGE_ID.eq(id))).await?;
    for f in known.into_iter().filter(|f| !f.remote_id.starts_with("engage:")) {
        if let Some(raw) = with(cx, m.account_id, async |l| l.mail.get(&f.remote_id).await).await.map_err(told)? {
            return Ok(raw.bytes);
        }
    }
    Err(gone())
}
async fn bytes_of(cx: &Cx, m: &MessageRow) -> Result<Bytes> {
    if let Some(f) = m.original {
        match cx.files().unfiltered("the original of a mail").read(m, f).await {
            Ok(b) => return Ok(b.into()),
            Err(e) => warn!(message = %m.id, "the original cannot be read here: {}", e.code),
        }
    }
    from_provider(cx, m).await
}
async fn original(cx: Cx, r: OpenOriginal) -> Result<String> {
    let mut m = my_message(&cx, r.id).await?;
    let name = file_name(&m.subject);
    if let Some(f) = m.original {
        match cx.files().download_link(&m, f, &name).await {
            Err(e) if e.code == "file.not_uploaded" => {}
            r => return r,
        }
    }
    let bytes = from_provider(&cx, &m).await?;
    let file = match m.original {
        Some(f) => f,
        None => {
            let new = FileId::new();
            m = cx.db().unfiltered("the original of a mail").edit(m.id, move |m: &mut MessageRow| m.original = Some(m.original.unwrap_or(new))).await?;
            m.original.ok_or_else(not_found)?
        }
    };
    save(&cx, &m, file, "message/rfc822", bytes.to_vec()).await?;
    cx.files().download_link(&m, file, &name).await
}
fn file_name(subject: &str) -> String {
    let name: String = subject.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { '_' } else { c }).take(100).collect();
    let name = name.trim_matches(['.', ' ']);
    format!("{}.eml", if name.is_empty() { "mail" } else { name })
}
/// Fine if it is there already.
pub async fn save<R: Row<Contract = Contract>>(cx: &Cx, row: &R, file: FileId, kind: &str, bytes: Vec<u8>) -> Result<()> {
    match cx.files().unfiltered("a file of a mail").save(row, file, kind, bytes).await {
        Err(e) if e.code == "file.already_uploaded" => Ok(()),
        r => r,
    }
}

/// Takes the file out of the mail and saves it, if nobody did before.
async fn taken_out(cx: &Cx, a: AttachmentRow) -> Result<(AttachmentRow, FileId)> {
    if let Some(f) = a.file
        && cx.files().finish(&a, f).await.is_ok()
    {
        return Ok((a, f));
    }
    let bytes = out_of_mail(cx, &a).await?;
    let new = FileId::new();
    // Two may open it at the same time; the first one decides.
    let a = cx.db().unfiltered("a file is taken out of a mail").edit((a.message_id, a.id), move |a: &mut AttachmentRow| a.file = Some(a.file.unwrap_or(new))).await?;
    let file = a.file.ok_or_else(not_found)?;
    save(cx, &a, file, &a.kind, bytes).await?;
    Ok((a, file))
}
async fn out_of_mail(cx: &Cx, a: &AttachmentRow) -> Result<Vec<u8>> {
    let (id, message) = (a.id, a.message_id);
    let row = cx.db().unfiltered("a file of a mail").get::<MessageRow>(message).await?.ok_or_else(not_found)?;
    let mail = bytes_of(cx, &row).await?;
    let found = thinking(move || {
        let position = mail::parse(&mail, "").attachments.iter().map(|a| a.position).find(|p| attachment_id(message, *p) == id)?;
        mail::attachment(&mail, position)
    });
    found.await?.map(|f| f.bytes).ok_or_else(not_found)
}
/// For forwarding, also in a job. Whoever calls this has checked that it belongs to the user.
pub async fn content(cx: &Cx, a: &AttachmentRow) -> Result<Vec<u8>> {
    if let Some(f) = a.file
        && let Ok(b) = cx.files().unfiltered("a file of a mail").read(a, f).await
    {
        return Ok(b);
    }
    out_of_mail(cx, a).await
}
async fn open(cx: Cx, r: OpenAttachment) -> Result<String> {
    let size = match r.image.as_deref() {
        None => None,
        Some("small") => Some(ImageSize::Small),
        Some("large") => Some(ImageSize::Large),
        Some(_) => return Err(invalid("A picture can be small or large.")),
    };
    let a = cx.db().get::<AttachmentRow>((r.message, r.id)).await?.ok_or_else(not_found)?;
    let (a, file) = taken_out(&cx, a).await?;
    match size {
        Some(size) => cx.files().image_link(&a, file, size).await,
        None => cx.files().download_link(&a, file, &a.name).await,
    }
}

// ---- Pictures from the internet ----

/// What it is, by its first bytes. SVG is not a picture but a page.
pub fn picture(b: &[u8]) -> Option<&'static str> {
    Some(match b {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xff, 0xd8, 0xff, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [b'B', b'M', ..] => "image/bmp",
        [0, 0, 1, 0, ..] => "image/x-icon",
        [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', b'f', ..] => "image/avif",
        _ => return None,
    })
}
async fn image(cx: Cx, r: LoadImage) -> Result<LoadedImage> {
    let id = my_message(&cx, r.message).await?.id;
    let html = cx.db().get::<MessageBodyRow>(id).await?.and_then(|b| b.html).unwrap_or_default();
    // Otherwise this would fetch anything for anybody.
    let written = r.url.replace('&', "&amp;").replace('"', "&quot;");
    let is_there = |u: &str| !u.is_empty() && html.contains(&format!("\"{u}\""));
    if !r.url.starts_with("http") || !(is_there(&written) || is_there(&written.replace('<', "&lt;").replace('>', "&gt;"))) {
        return Err(invalid("This picture is not in the mail."));
    }
    let bytes = match tokio::time::timeout(Duration::from_secs(30), load(&cx, &r.url)).await {
        Ok(b) => b?,
        Err(_) => return Err(no_picture("it took too long")),
    };
    let kind = picture(&bytes).ok_or_else(|| no_picture("it is something else"))?;
    Ok(LoadedImage { kind: kind.into(), data: STANDARD.encode(bytes) })
}
fn no_picture(why: &str) -> Error {
    error("engage.cannot_connect", format!("The picture cannot be loaded: {why}."))
}
pub async fn load(cx: &Cx, url: &str) -> Result<Vec<u8>> {
    let mut url = cx.http().check(url)?;
    // The addresses that follow are checked in the same way.
    for _ in 0..5 {
        let r = cx.http().get(url.as_str())?.header(USER_AGENT, AGENT).header(ACCEPT, "image/*").send().await;
        let mut r = r.map_err(|_| no_picture("its server does not answer"))?;
        if r.status().is_redirection() {
            let to = r.headers().get(LOCATION).and_then(|l| l.to_str().ok()).and_then(|l| url.join(l).ok()).ok_or_else(|| no_picture("it leads nowhere"))?;
            url = cx.http().check(to.as_str())?;
            continue;
        }
        if !r.status().is_success() {
            return Err(no_picture("it is not there"));
        }
        let mut all = vec![];
        while let Some(part) = r.chunk().await.map_err(|_| no_picture("the connection broke"))? {
            if all.len() + part.len() > LARGEST_IMAGE {
                return Err(no_picture("it is larger than 10 MB"));
            }
            all.extend_from_slice(&part);
        }
        return Ok(all);
    }
    Err(no_picture("it leads from one place to the next"))
}

// ---- Mailing lists ----

async fn unsubscribe(cx: Cx, r: Unsubscribe) -> Result<()> {
    let m = my_message(&cx, r.id).await?;
    let way: Way = m.unsubscribe.as_deref().and_then(|u| u.parse().ok()).ok_or_else(|| invalid("This mail does not say how to unsubscribe."))?;
    match way {
        Way::Request { url } => {
            let q = cx.http().post(&url)?.header(USER_AGENT, AGENT).header(CONTENT_TYPE, "application/x-www-form-urlencoded").body("List-Unsubscribe=One-Click").timeout(Duration::from_secs(30));
            match q.send().await {
                Ok(r) if r.status().as_u16() < 400 => Ok(()),
                Ok(_) => Err(error("engage.cannot_connect", "The sender did not accept this.")),
                Err(_) => Err(error("engage.cannot_connect", "The server of the sender does not answer.")),
            }
        }
        Way::Mail(to) => {
            let user = cx.user()?;
            let text = if to.body.is_empty() { "unsubscribe" } else { &to.body };
            let d = DraftRow {
                // Asking twice sends one mail.
                id: Id::derived("engage.unsubscribe", &m.id.to_string()), owner_id: user, account_id: m.account_id, identity_id: None, about: None, kind: "new".into(),
                recipients: Json(vec![Person { name: String::new(), address: to.address.clone() }]), cc: Json(vec![]), bcc: Json(vec![]),
                subject: if to.subject.is_empty() { "unsubscribe".into() } else { to.subject.clone() }, html: mail::from_text(text), state: "queued".into(), send_at: Some(now()),
                problem: None, edited_at: now(),
            };
            cx.db().tx(move |tx| if tx.get::<DraftRow>(&d.id)?.is_some() { Ok(()) } else { tx.insert(&d) }).await
        }
        Way::Page { url } => Err(invalid(format!("Open this page to unsubscribe: {url}"))),
    }
}
