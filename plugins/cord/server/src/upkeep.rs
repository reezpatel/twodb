//! What happens by itself: people come and go, deleted groups are cleared, and old things are deleted at night.
use crate::{Cord, Cx, Tx, calls, follow, live::Told, tables::{CallSideRow, ForwardedRow, GoneRow, MentionRow, SeenRow}};
use cord_api::*;
use cord_core::{chats::new_mine, now};
use std::{collections::BTreeMap, time::Instant};
use twodb_contract::Planned;
use twodb_sdk::{kernel::{MemberAdded, MemberRemoved}, prelude::*};

/// Messages that are deleted in one transaction, so that others do not have to wait.
const SOME: u32 = 200;
const DAY: i64 = 24 * 60 * 60_000;
/// A file that did not arrive in this time will not come any more.
const UPLOAD: i64 = 7 * DAY;

pub fn register(r: &mut Registrar<Cord>) {
    r.job(clear);
    r.on(async |cx: Cx, _: MemberAdded| people(&cx).await);
    r.on(async |cx: Cx, _: MemberRemoved| people(&cx).await);
    // For new names.
    r.every("people", Duration::from_secs(3600), async |cx: Cx| people(&cx).await);
    r.cron("tidy", "17 3 * * *", tidy);
}

//== People
/// Makes the table of people the same as the members of the workspace. Doing it again does no harm.
pub async fn people(cx: &Cx) -> Result<()> {
    cx.db().unfiltered("who is in the workspace").tx(same_people).await
}
fn same_people(tx: &Tx) -> Result<()> {
    let members: BTreeMap<_, _> = tx.members()?.into_iter().map(|m| (m.user, m.name)).collect();
    let known: BTreeMap<_, _> = tx.all(PersonRow::query().filter(PersonRow::KIND.eq("person")))?.into_iter().map(|p| (p.id, p)).collect();
    let mut new = false;
    for (user, name) in &members {
        match known.get(user) {
            None => tx.insert(&PersonRow { id: *user, kind: "person".into(), name: name.clone(), about: String::new(), picture: None, active: true, made_by: None })?,
            Some(p) if !p.active || p.name != *name => {
                tx.edit(user, |p: &mut PersonRow| (p.active, p.name) = (true, name.clone()))?;
                if !p.active {
                    came_back(tx, *user)?;
                }
            }
            Some(_) => continue,
        }
        new = true;
    }
    for p in known.values().filter(|p| p.active && !members.contains_key(&p.id)) {
        tx.edit(&p.id, |p: &mut PersonRow| p.active = false)?;
        left(tx, p.id)?;
        new = true;
    }
    if new { follow::tell_all(tx) } else { Ok(()) }
}
/// Into their direct chats, as there is only one for the same two people.
fn came_back(tx: &Tx, user: UserId) -> Result<()> {
    for c in tx.all(ChatRow::query().filter(ChatRow::ONE.eq(user).or(ChatRow::TWO.eq(user))))? {
        if tx.get::<MemberRow>(&(c.id, user))?.is_none() {
            tx.insert(&MemberRow { chat_id: c.id, user_id: user, admin: false, added_by: user, joined_at: now() })?;
            tx.insert(&new_mine(user, c.id, follow::last_number(tx, c.id)?))?;
            follow::changed(tx, c.id, None)?;
        }
    }
    Ok(())
}
/// The workspace. Their name and messages stay.
fn left(tx: &Tx, user: UserId) -> Result<()> {
    for c in calls::open(tx, Some(user))? {
        let state = if c.state == "running" { "ended" } else { "cancelled" };
        calls::finish(tx, &c, state, now())?;
    }
    for m in tx.all(MemberRow::query().filter(MemberRow::USER_ID.eq(user)))? {
        tx.delete::<MemberRow>(&m.key())?;
        follow::member_gone(tx, &m, user)?;
    }
    if tx.get::<SeenRow>(&user)?.is_some() {
        tx.delete::<SeenRow>(&user)?;
    }
    tx.tell([user], Told::Over);
    Ok(())
}

//== Deleted groups
pub fn clear_job(chat: Id<ChatRow>) -> Planned<Clear> {
    Clear { chat }.key(format!("clear/{chat}")).low_priority()
}
/// In steps. If it stops in between or runs twice, it goes on with what is left.
async fn clear(cx: Cx, job: Clear) -> Result<()> {
    let began = Instant::now();
    while cx.db().unfiltered("the messages of a deleted group").tx(move |tx| clear_some(tx, job.chat)).await? {
        if began.elapsed() > Duration::from_secs(4 * 60) {
            return cx.enqueue(clear_job(job.chat)).await;
        }
        // Others want to write too.
        tokio::task::yield_now().await;
    }
    Ok(())
}
macro_rules! clear {
    ($tx:ident, $($row:ident: $column:ident = $id:expr;)*) => {
        $(for r in $tx.all($row::query().filter($row::$column.eq($id)))? {
            $tx.delete::<$row>(&r.key())?;
        })*
    };
}
/// Whether there is more to do.
fn clear_some(tx: &Tx, chat: Id<ChatRow>) -> Result<bool> {
    // It is there, so nothing of it may go.
    if tx.get::<GoneRow>(&chat)?.is_none() || tx.get::<ChatRow>(&chat)?.is_some() {
        return Ok(false);
    }
    let some = tx.all(MessageRow::query().filter(MessageRow::CHAT_ID.eq(chat)).limit(SOME))?;
    for m in &some {
        clear! { tx,
            AttachmentRow: MESSAGE_ID = m.id;
            ReactionRow: MESSAGE_ID = m.id;
            StarRow: MESSAGE_ID = m.id;
            MyThreadRow: MESSAGE_ID = m.id;
            MentionRow: MESSAGE_ID = m.id;
        }
        tx.delete::<MessageRow>(&m.id)?;
    }
    if some.is_empty() {
        clear! { tx,
            PinRow: CHAT_ID = chat;
            ReceiptRow: CHAT_ID = chat;
            MyChatRow: CHAT_ID = chat;
            MemberRow: CHAT_ID = chat;
        }
    }
    Ok(!some.is_empty())
}

//== At night
async fn tidy(cx: Cx) -> Result<()> {
    people(&cx).await?;
    cx.db().unfiltered("what is not needed any more").tx(tidy_rows).await?;
    // If a job was given up, e.g. as its user has left.
    let left = |tx: &Tx| {
        let mut left = vec![];
        for g in tx.all(GoneRow::query())? {
            if tx.first(MessageRow::query().filter(MessageRow::CHAT_ID.eq(g.id)))?.is_some() {
                left.push(g.id);
            }
        }
        Ok::<_, Error>(left)
    };
    for chat in cx.db().unfiltered("deleted groups that still have messages").tx(left).await? {
        clear(cx.clone(), Clear { chat }).await?;
    }
    files(&cx).await
}
fn tidy_rows(tx: &Tx) -> Result<()> {
    for f in tx.all(ForwardedRow::query().filter(ForwardedRow::AT.lt(now() - 30 * DAY)))? {
        tx.delete::<ForwardedRow>(&f.id)?;
    }
    for s in tx.all(CallSideRow::query())? {
        if tx.get::<CallRow>(&s.call_id)?.is_none_or(|c| c.ended_at.is_some()) {
            tx.delete::<CallSideRow>(&s.key())?;
        }
    }
    // An app sent a group, but not who is in it.
    for c in tx.all(ChatRow::query().filter(ChatRow::KIND.eq("group")).filter(ChatRow::CREATED_AT.lt(now() - DAY)))? {
        if tx.first(MemberRow::query().filter(MemberRow::CHAT_ID.eq(c.id)))?.is_none() {
            follow::delete_group(tx, c.id)?;
        }
    }
    Ok(())
}
/// Those that arrived without anybody saying so are shown now. Those that never came are given up.
async fn files(cx: &Cx) -> Result<()> {
    let all = |why| cx.db().unfiltered(why);
    for a in all("files that did not arrive").all(AttachmentRow::query().filter(AttachmentRow::ARRIVED.eq(false))).await? {
        let there = match a.file {
            Some(id) => cx.files().unfiltered("whether it has arrived").finish(&a, id).await,
            None => Err(Error::new("file.not_uploaded", "There is none.")),
        };
        match there {
            Ok(()) => all("a file that arrived").tx(move |tx| follow::arrived(tx, a.id)).await?,
            Err(e) if e.code == "file.not_uploaded" => all("a file that did not arrive").tx(move |tx| lost(tx, &a)).await?,
            Err(e) if e.code == "file.no_storage" => return Ok(()),
            // The next night will tell.
            Err(e) => warn!(code = %e.code, detail = e.detail, "a file cannot be checked"),
        }
    }
    Ok(())
}
fn lost(tx: &Tx, a: &AttachmentRow) -> Result<()> {
    let old = tx.get::<MessageRow>(&a.message_id)?.is_none_or(|m| m.sent_at < now() - UPLOAD);
    if old && tx.get::<AttachmentRow>(&a.id)?.is_some_and(|a| !a.arrived) {
        tx.delete::<AttachmentRow>(&a.id)?;
        follow::file_gone(tx, a)?;
    }
    Ok(())
}
