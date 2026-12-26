//! Files of mails that are being written, and sending.
use crate::{Cx, Engage, files, send, store::Store};
use base64::{Engine, engine::general_purpose::STANDARD};
use engage_api::*;
use engage_core::{mail, rules::{checks, drafts::{self, files_of}, error, invalid, is_address, not_found, now}};
use twodb_sdk::prelude::*;

/// Of `engage.mail.send`, all files together.
const SMALL: usize = 5 << 20;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(attach);
    r.method(send);
    r.method(send_mail);
}

async fn attach(cx: Cx, r: Attach) -> Result<()> {
    let key = (r.file.draft_id, r.file.id);
    if r.remove {
        return cx.db().tx(move |tx| drafts::attach(&Store(tx), r)).await;
    }
    let row = cx.db().tx(move |tx| drafts::add_file(&Store(tx), r.file)).await?;
    if row.copy_of.is_some()
        && let Err(e) = copy(&cx, &row).await
    {
        let _ = cx.db().delete::<DraftFileRow>(key).await;
        return Err(e);
    }
    Ok(())
}
/// A file belongs to one row, so a mail that is forwarded has copies of its own.
pub async fn copy(cx: &Cx, f: &DraftFileRow) -> Result<Vec<u8>> {
    let (of, draft) = (f.copy_of.ok_or_else(not_found)?, f.draft_id);
    let db = || cx.db().unfiltered("a file of a mail that is forwarded");
    let a = db()
        .tx(move |tx| {
            let d: DraftRow = tx.get(&draft)?.ok_or_else(not_found)?;
            let a = checks::attachment(&Store(tx), d.about, of)?.ok_or_else(not_found)?;
            let mine = tx.get(&a.message_id)?.is_some_and(|m: MessageRow| m.owner_id == d.owner_id);
            if mine { Ok(a) } else { Err(not_found()) }
        })
        .await?;
    let bytes = files::content(cx, &a).await?;
    let new = FileId::new();
    let f = db().edit((f.draft_id, f.id), move |f: &mut DraftFileRow| f.file = Some(f.file.unwrap_or(new))).await?;
    files::save(cx, &f, f.file.ok_or_else(not_found)?, &a.kind, bytes.clone()).await?;
    Ok(bytes)
}

async fn send(cx: Cx, r: SendDraft) -> Result<DraftRow> {
    let id = r.id;
    let (draft, files) = cx.db().tx(move |tx| Ok::<_, Error>((tx.get(&id)?.ok_or_else(not_found)?, files_of(&Store(tx), id)?))).await?;
    checks::has_people(&draft)?;
    for f in files {
        if let Some(file) = f.file.filter(|_| f.copy_of.is_none()) {
            cx.files().finish(&f, file).await.map_err(|e| if e.code == "file.not_uploaded" { invalid(format!("{} was not uploaded yet.", f.name)) } else { e })?;
        }
    }
    cx.db().tx(move |tx| drafts::send(&Store(tx), r)).await
}

async fn send_mail(cx: Cx, r: SendMail) -> Result<DraftRow> {
    let user = cx.user()?;
    let mut contents = vec![];
    for f in &r.files {
        let bytes = STANDARD.decode(f.data.trim()).map_err(|_| invalid(format!("The file {} is not in base64.", f.name.chars().take(100).collect::<String>())))?;
        contents.push(bytes);
    }
    if contents.iter().map(Vec::len).sum::<usize>() > SMALL {
        return Err(error("engage.too_large", "These files have more than 5 MB together. Use a draft."));
    }
    let html = match (r.html, r.text) {
        (Some(h), _) => h,
        (None, Some(t)) => mail::from_text(&t),
        (None, None) => return Err(invalid("The mail has no text.")),
    };
    if let Some(p) = r.recipients.iter().chain(&r.cc).chain(&r.bcc).find(|p| !is_address(&p.address)) {
        return Err(invalid(format!("\"{}\" is not a mail address.", p.address.chars().take(100).collect::<String>())));
    }
    let new = DraftRow {
        id: r.id, owner_id: user, account_id: r.account, identity_id: None, about: r.answers, kind: if r.answers.is_some() { "reply" } else { "new" }.into(), recipients: Json(r.recipients),
        cc: Json(r.cc), bcc: Json(r.bcc), subject: r.subject, html, state: "draft".into(), send_at: None, problem: None, edited_at: now(),
    };
    checks::has_people(&new)?;
    let rows: Vec<_> = r.files.iter().enumerate().map(|(i, f)| DraftFileRow {
        draft_id: r.id, id: Id::derived("engage.small_file", &format!("{}/{i}", r.id)), name: f.name.clone(), kind: f.kind.clone(), size: contents[i].len() as i64, content_id: None,
        file: Some(FileId::new()), copy_of: None,
    }).collect();
    let id = r.id;
    let ready = cx
        .db()
        .tx(move |tx| {
            if let Some(old) = tx.get::<DraftRow>(&id)? {
                // Only one whose files were not all saved goes on.
                return Ok(if send::is_making(tx, id)? { Err(files_of(&Store(tx), id)?) } else { Ok(old) });
            }
            match send::row(tx, id)? {
                // Long ago.
                Some(r) if ["sent", "done"].contains(&&*r.state) => return Ok(Ok(DraftRow { state: "sent".into(), ..new })),
                Some(_) => return Err(not_found()),
                None => {}
            }
            if let Some(a) = new.about {
                tx.get::<MessageRow>(&a)?.ok_or_else(not_found)?;
            }
            tx.insert(&new)?;
            for f in &rows {
                tx.insert(f)?;
            }
            if rows.is_empty() {
                return queue(tx, id).map(Ok);
            }
            send::making(tx, id)?;
            Ok::<_, Error>(Err(rows))
        })
        .await?;
    let rows = match ready {
        Ok(done) => return Ok(done),
        Err(rows) => rows,
    };
    for f in &rows {
        let Some(i) = (0..contents.len()).find(|i| Id::derived("engage.small_file", &format!("{id}/{i}")) == f.id) else { continue };
        files::save(&cx, f, f.file.ok_or_else(not_found)?, &f.kind, contents[i].clone()).await?;
    }
    cx.db().tx(move |tx| if send::is_making(tx, id)? { queue(tx, id) } else { tx.get(&id)?.ok_or_else(not_found) }).await
}
fn queue(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<DraftRow> {
    tx.edit(&id, |d: &mut DraftRow| (d.state, d.send_at) = ("queued".into(), Some(now())))
}
