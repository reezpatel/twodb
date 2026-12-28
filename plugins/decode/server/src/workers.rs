//! The list of machines, their folders, and the tickets with which apps show a worker who they are.
use crate::{Cx, Decode, Tx, error, key, missing, now, tables::{RemovedRow, TicketRow}};
use decode_api::*;
use decode_core::Check;
use sha2::{Digest, Sha256};
use std::time::Duration;
use twodb_sdk::{kernel::MemberRemoved, prelude::*};

const TICKET: i64 = 60_000;
/// More often than this, `seen_at` is not saved, as every change goes to all devices.
const SEEN: i64 = 4 * 60_000;

pub fn register(r: &mut Registrar<Decode>) {
    r.method(register_worker);
    r.method(async |cx: Cx, q: RenameWorker| cx.db().edit(q.id, |w: &mut WorkerRow| w.name = q.name).await.map(drop));
    r.method(remove);
    r.method(notify);
    r.method(async |cx: Cx, q: RenameFolder| cx.db().edit(q.id, |f: &mut FolderRow| f.name = q.name).await.map(drop));
    r.method(async |cx: Cx, q: SetFolderTitle| cx.db().edit(q.id, |f: &mut FolderRow| f.title = q.title).await.map(drop));
    r.method(async |cx: Cx, q: MoveFolder| cx.db().tx(move |tx| tx.set_spaces::<FolderRow>(&q.id, &[q.space])).await);
    r.method(async |cx: Cx, q: RemoveFolder| cx.db().delete::<FolderRow>(q.id).await);
    r.method(async |cx: Cx, _: Machines| cx.db().unfiltered("the list of workers is for all members").all(WorkerRow::query()).await);
    r.method(create_ticket);
    r.method(check_ticket);
    r.on(member_removed);
    r.cron("tidy", "23 3 * * *", tidy);
}

fn only_workers() -> Error {
    error("forbidden", "Only a worker can do this, with its own key.")
}
fn removed(key: &str) -> Id<RemovedRow> {
    Id::derived("decode.removed", key)
}
async fn register_worker(cx: Cx, q: RegisterWorker) -> Result<WorkerRow> {
    let (user, key) = (cx.user()?, key(cx.caller()).ok_or_else(only_workers)?);
    cx.db()
        .unfiltered("a worker tells about itself")
        .tx(move |tx| {
            if tx.get::<RemovedRow>(&removed(&key))?.is_some() {
                return Err(error("decode.worker_removed", "This worker was removed. It has to sign in again."));
            }
            let old = tx.get::<WorkerRow>(&q.id)?;
            if old.as_ref().is_some_and(|o| o.user_id != user) {
                return Err(error("forbidden", "This worker belongs to somebody else."));
            }
            // Otherwise an agent on one machine could put itself in the place of another one.
            if old.as_ref().is_some_and(|o| o.key != key) || tx.all(WorkerRow::query().filter(WorkerRow::USER_ID.eq(user)))?.iter().any(|w| w.key == key && w.id != q.id) {
                return Err(error("decode.worker_taken", "This worker is in the list with another key. After signing in again it needs a new id."));
            }
            let row = WorkerRow {
                id: q.id,
                user_id: user,
                name: old.as_ref().map_or(q.name, |o| o.name.clone()),
                address: q.address,
                fingerprint: q.fingerprint,
                system: q.system,
                version: q.version,
                commands: q.commands,
                key,
                seen_at: old.as_ref().map(|o| o.seen_at).filter(|at| now() - at < SEEN).unwrap_or_else(now),
                added_at: old.as_ref().map_or_else(now, |o| o.added_at),
            };
            row.check()?;
            match old {
                Some(o) if o == row => {}
                Some(_) => drop(tx.edit(&row.id, |w: &mut WorkerRow| *w = row.clone())?),
                None => tx.insert(&row)?,
            }
            Ok(row)
        })
        .await
}
/// What the service worker of the website gets, see `webapp/decode/public/sw.js`.
#[derive(serde::Serialize)]
struct ForBrowser {
    title: String,
    body: &'static str,
    workspace: WorkspaceId,
    worker: Id<WorkerRow>,
    session: String,
}
/// For a device that is off. Later nobody wants to know.
const KEEP: Duration = Duration::from_secs(24 * 3600);
async fn notify(cx: Cx, q: NotifyOwner) -> Result<()> {
    let (user, key) = (cx.user()?, key(cx.caller()).ok_or_else(only_workers)?);
    if q.session.is_empty() || q.session.len() > 100 {
        return Err(error("decode.invalid", "This is no session."));
    }
    let mine = WorkerRow::query().filter(WorkerRow::USER_ID.eq(user));
    let worker = cx.db().unfiltered("a worker tells its owner something").all(mine).await?.into_iter().find(|w| w.key == key).ok_or_else(only_workers)?;
    let title: String = q.title.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(100).collect();
    let body = match q.what {
        Notice::Waiting => "Has a question",
        Notice::Done => "Is done",
        Notice::Failed => "Failed",
    };
    let about = format!("{}/{}", worker.id, q.session);
    let n = ForBrowser { title: if title.is_empty() { "Session".into() } else { title }, body, workspace: cx.scope().workspace, worker: worker.id, session: q.session };
    let push = Push::new(&n).keep(KEEP).replaces(about);
    cx.push(user, if q.what == Notice::Done { push } else { push.urgent() }).await.map(drop)
}
async fn remove(cx: Cx, q: RemoveWorker) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .unfiltered("a worker is removed")
        .tx(move |tx| {
            let w = tx.get::<WorkerRow>(&q.id)?.filter(|w| w.user_id == user).ok_or_else(missing)?;
            take_away(tx, &w)
        })
        .await
}
fn take_away(tx: &Tx, w: &WorkerRow) -> Result<()> {
    for f in tx.all(FolderRow::query().filter(FolderRow::WORKER_ID.eq(w.id)))? {
        tx.delete::<FolderRow>(&f.id)?;
    }
    tx.insert(&RemovedRow { id: removed(&w.key), at: now() })?;
    tx.delete::<WorkerRow>(&w.id)
}
/// A folder that was added offline can arrive in several spaces.
async fn tidy(cx: Cx) -> Result<()> {
    cx.db()
        .unfiltered("folders in several spaces, and old tickets")
        .tx(|tx| {
            for f in tx.all(FolderRow::query())? {
                if let [one, _, ..] = tx.spaces_of::<FolderRow>(&f.id)?[..] {
                    tx.set_spaces::<FolderRow>(&f.id, &[one])?;
                }
            }
            old_tickets(tx)
        })
        .await
}
fn old_tickets(tx: &Tx) -> Result<()> {
    for old in tx.all(TicketRow::query().filter(TicketRow::EXPIRES.lt(now())))? {
        tx.delete::<TicketRow>(&old.id)?;
    }
    Ok(())
}
async fn member_removed(cx: Cx, e: MemberRemoved) -> Result<()> {
    cx.db()
        .unfiltered("somebody left")
        .tx(move |tx| {
            // They are back already.
            if tx.is_member(e.user)? {
                return Ok(());
            }
            for w in tx.all(WorkerRow::query().filter(WorkerRow::USER_ID.eq(e.user)))? {
                take_away(tx, &w)?;
            }
            for m in tx.all(SessionMemoryRow::query().filter(SessionMemoryRow::USER_ID.eq(e.user)))? {
                tx.delete::<SessionMemoryRow>(&m.id)?;
            }
            for p in tx.all(PreferenceRow::query().filter(PreferenceRow::USER_ID.eq(e.user)))? {
                tx.delete::<PreferenceRow>(&p.id)?;
            }
            crate::own::forget(tx, e.user)?;
            Ok(())
        })
        .await
}

fn hash(ticket: &str) -> Vec<u8> {
    Sha256::digest(ticket).to_vec()
}
async fn create_ticket(cx: Cx, q: CreateTicket) -> Result<Ticket> {
    let user = cx.user()?;
    let mut secret = [0; 32];
    getrandom::fill(&mut secret).map_err(Error::internal)?;
    let ticket: String = secret.iter().map(|b| format!("{b:02x}")).collect();
    let row = TicketRow { id: Id::new(), hash: hash(&ticket), worker_id: q.worker, user_id: user, expires: now() + TICKET };
    let expires = row.expires;
    cx.db()
        .unfiltered("a ticket")
        .tx(move |tx| {
            tx.get::<WorkerRow>(&q.worker)?.filter(|w| w.user_id == user).ok_or_else(missing)?;
            old_tickets(tx)?;
            tx.insert(&row)
        })
        .await?;
    Ok(Ticket { ticket, expires })
}
async fn check_ticket(cx: Cx, q: CheckTicket) -> Result<UserId> {
    let key = key(cx.caller()).ok_or_else(only_workers)?;
    cx.db()
        .unfiltered("a ticket")
        .tx(move |tx| {
            let wrong = || error("decode.ticket_invalid", "This ticket is not valid any more.");
            let t = tx.first(TicketRow::query().filter(TicketRow::HASH.eq(hash(&q.ticket))))?.ok_or_else(wrong)?;
            let w = tx.get::<WorkerRow>(&t.worker_id)?.filter(|w| w.key == key).ok_or_else(wrong)?;
            tx.delete::<TicketRow>(&t.id)?;
            if t.expires < now() || w.user_id != t.user_id || !tx.is_member(t.user_id)? {
                // Saved, so it is used up.
                return Ok(None);
            }
            Ok::<_, Error>(Some(t.user_id))
        })
        .await?
        .ok_or_else(|| error("decode.ticket_invalid", "This ticket is not valid any more."))
}
