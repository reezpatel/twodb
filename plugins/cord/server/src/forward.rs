//! Messages that go to other chats. Files are copied, so they stay if the first message is deleted.
use crate::{Cx, Tx, follow, methods::{ours, text_of}, store::Store, tables::ForwardedRow};
use cord_api::*;
use cord_core::{checks::message_of, error, invalid, now, too_many};
use twodb_sdk::prelude::*;

/// The framework reads files into memory, and not larger ones.
const LARGEST: i64 = 64 << 20;
const MOST: usize = 30;

pub async fn forward(cx: Cx, r: Forward) -> Result<()> {
    let me = cx.user()?;
    if r.key.is_empty() || r.key.len() > 100 {
        return Err(invalid("The key has 1 to 100 letters."));
    }
    if r.messages.len() > MOST || r.to.len() > MOST {
        return Err(too_many(format!("At most {MOST} messages into {MOST} chats at once.")));
    }
    let done = ForwardedRow { id: Id::derived("cord.forward", &format!("{me}{}", r.key)), at: now() };
    cx.db()
        .tx(move |tx: &Tx| {
            if tx.get::<ForwardedRow>(&done.id)?.is_some() {
                return Ok(());
            }
            tx.insert(&done)?;
            let mut messages = vec![];
            for id in r.messages {
                messages.push(message_of(&Store(tx), id)?);
            }
            messages.sort_by_key(|m| m.number);
            for chat in r.to {
                cord_core::checks::chat_of(&Store(tx), chat)?;
                for m in &messages {
                    copy(tx, m, chat, me)?;
                }
            }
            Ok(())
        })
        .await
        .map_err(ours)
}
fn copy(tx: &Tx, m: &MessageRow, chat: Id<ChatRow>, me: UserId) -> Result<()> {
    if m.deleted_at.is_some() {
        return Err(error("cord.deleted", "The message was deleted."));
    }
    let new = MessageRow { kind: m.kind.clone(), forwarded: true, ..text_of(Id::new(), chat, me, m.text.clone()) };
    // Its check refuses calls and notices.
    tx.insert(&new)?;
    for a in tx.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)).order(AttachmentRow::PLACE.asc()))? {
        if !a.arrived {
            return Err(invalid("A file of the message has not arrived yet."));
        }
        if a.size > LARGEST {
            return Err(too_many(format!("Files over {} MB cannot be forwarded.", LARGEST >> 20)));
        }
        let to = AttachmentRow { id: Id::new(), chat_id: chat, message_id: new.id, file: Some(FileId::new()), arrived: false, ..a.clone() };
        tx.insert(&to)?;
        tx.enqueue(CopyFile { from: a.id, to: to.id })?;
    }
    Ok(())
}

pub async fn copy_file(cx: Cx, job: CopyFile) -> Result<()> {
    let all = || cx.db().unfiltered("the file of a forwarded message");
    let Some(to) = all().get::<AttachmentRow>(job.to).await?.filter(|a| !a.arrived) else { return Ok(()) };
    let files = cx.files().unfiltered("the file of a forwarded message");
    let bytes = match all().get::<AttachmentRow>(job.from).await? {
        Some(from) => match from.file {
            Some(file) => match files.read(&from, file).await {
                Ok(bytes) => Some(bytes),
                // It was deleted while it was read.
                Err(e) if e.code == "not_found" => None,
                Err(e) => return Err(e),
            },
            None => None,
        },
        None => None,
    };
    let (Some(bytes), Some(file)) = (bytes, to.file) else {
        return all()
            .tx(move |tx| {
                tx.delete::<AttachmentRow>(&to.id)?;
                follow::file_gone(tx, &to)
            })
            .await;
    };
    match files.save(&to, file, &to.kind, bytes).await {
        // The last try got so far.
        Err(e) if e.code != "file.already_uploaded" => return Err(e),
        _ => {}
    }
    all().tx(move |tx| follow::arrived(tx, to.id)).await
}
