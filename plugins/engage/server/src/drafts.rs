//! Mails that are being written.
use crate::{Cx, Engage, checks, error, files, invalid, is_address, not_found, now, order::undo_time, ours, send};
use base64::{Engine, engine::general_purpose::STANDARD};
use engage_api::*;
use engage_core::mail;
use twodb_sdk::prelude::*;

/// Of `engage.mail.send`, all files together.
const SMALL: usize = 5 << 20;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(list);
    r.method(save);
    r.method(attach);
    r.method(send);
    r.method(undo);
    r.method(delete);
    r.method(send_mail);
}
fn already_sent() -> Error {
    error("engage.already_sent", "This mail is on its way already.")
}
pub fn files_of(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<Vec<DraftFileRow>> {
    tx.all(DraftFileRow::query().filter(DraftFileRow::DRAFT_ID.eq(id)))
}

async fn list(cx: Cx, _: ListDrafts) -> Result<Vec<DraftDetails>> {
    cx.db()
        .tx(|tx| {
            let accounts: Vec<_> = tx.all(AccountRow::query())?.into_iter().map(|a| a.id).collect();
            let all = tx.all(DraftRow::query().filter(DraftRow::STATE.ne("sent")).order(DraftRow::EDITED_AT.desc()))?;
            let mine = all.into_iter().filter(|d| accounts.contains(&d.account_id));
            mine.map(|draft| Ok(DraftDetails { files: files_of(tx, draft.id)?, draft })).collect()
        })
        .await
}

async fn save(cx: Cx, r: SaveDraft) -> Result<DraftRow> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let old = tx.get::<DraftRow>(&r.draft.id)?;
            let mut new = DraftRow { owner_id: user, state: "draft".into(), send_at: None, problem: None, edited_at: now(), ..r.draft };
            // It may have been removed in the settings while this was written.
            new.identity_id = new.identity_id.filter(|i| matches!(tx.get::<IdentityRow>(&(new.account_id, *i)), Ok(Some(_))));
            let Some(old) = old else {
                if r.read_at.is_some() || send::row(tx, new.id)?.is_some() {
                    return Err(not_found());
                }
                tx.insert(&new)?;
                return Ok(new);
            };
            if ["queued", "sending", "sent"].contains(&&*old.state) {
                return Err(already_sent());
            }
            if r.read_at != Some(old.edited_at) {
                // The answer to the last try may have got lost.
                let same = DraftRow { edited_at: old.edited_at, ..new.clone() } == old;
                return if same { Ok(old) } else { Err(error("engage.draft_changed", "This draft was changed on another device.")) };
            }
            new.edited_at = now().max(old.edited_at + 1);
            tx.edit(&old.id, |d: &mut DraftRow| *d = new)
        })
        .await
}

async fn attach(cx: Cx, r: Attach) -> Result<()> {
    let key = (r.file.draft_id, r.file.id);
    if r.remove {
        return cx
            .db()
            .tx(move |tx| match tx.get::<DraftFileRow>(&key)? {
                Some(_) => tx.delete::<DraftFileRow>(&key),
                // It never arrived.
                None => Ok(()),
            })
            .await;
    }
    let mut new = r.file;
    let row = cx
        .db()
        .tx(move |tx| {
            let draft: DraftRow = tx.get(&new.draft_id)?.ok_or_else(not_found)?;
            if let Some(of) = new.copy_of {
                // The size is the one of the file, whatever the caller says.
                let a = checks::attachment(tx, draft.about, of)?.ok_or_else(not_found)?;
                (new.size, new.kind, new.file) = (a.size, a.kind, Some(FileId::new()));
            }
            if let Some(old) = tx.get::<DraftFileRow>(&key)? {
                return if (old.copy_of, old.size) == (new.copy_of, new.size) { Ok(old) } else { Err(invalid("There is another file with this id.")) };
            }
            tx.insert(&new)?;
            Ok(new)
        })
        .await?;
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
            let a = checks::attachment(tx, d.about, of)?.ok_or_else(not_found)?;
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
    let (draft, files) = cx.db().tx(move |tx| Ok::<_, Error>((tx.get(&id)?.ok_or_else(not_found)?, files_of(tx, id)?))).await?;
    checks::has_people(&draft)?;
    for f in files {
        if let Some(file) = f.file.filter(|_| f.copy_of.is_none()) {
            cx.files().finish(&f, file).await.map_err(|e| if e.code == "file.not_uploaded" { invalid(format!("{} was not uploaded yet.", f.name)) } else { e })?;
        }
    }
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let old: DraftRow = tx.get(&id)?.ok_or_else(not_found)?;
            if ["sending", "sent"].contains(&&*old.state) {
                return Err(already_sent());
            }
            let at = match r.at {
                Some(at) if at > now() + 366 * crate::DAY => return Err(invalid("A mail can wait for up to a year.")),
                Some(at) => at.max(now()),
                None => now() + undo_time(tx, user)?,
            };
            tx.edit(&id, |d: &mut DraftRow| (d.state, d.send_at, d.problem) = ("queued".into(), Some(at), None))
        })
        .await
}
async fn undo(cx: Cx, r: UndoSend) -> Result<DraftRow> {
    cx.db()
        .tx(move |tx| {
            let old: DraftRow = tx.get(&r.id)?.ok_or_else(not_found)?;
            match &*old.state {
                "queued" => tx.edit(&r.id, |d: &mut DraftRow| (d.state, d.send_at, d.problem, d.edited_at) = ("draft".into(), None, None, now().max(d.edited_at + 1))),
                "sending" | "sent" => Err(already_sent()),
                // It is one already.
                _ => Ok(old),
            }
        })
        .await
}
async fn delete(cx: Cx, r: DeleteDraft) -> Result<()> {
    cx.db().delete::<DraftRow>(r.id).await.map_err(ours)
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
                return Ok(if send::is_making(tx, id)? { Err(files_of(tx, id)?) } else { Ok(old) });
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
