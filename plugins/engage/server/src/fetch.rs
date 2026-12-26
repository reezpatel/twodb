//! Asks the providers for new and old mail. How far it came is in `cursor`, and moves only when the mails are here.
use crate::{Cx, Engage, accounts::with, failed, google_calendar, google_contacts, providers::{self, Live}, receive::{self, How}, tables::{CursorRow, FetchedRow, HeadRow}};
use engage_core::rules::{DAY, HOUR, MINUTE, now};
use engage_api::*;
use engage_core::provider::{Batch, ProviderError};
use std::time::Instant;
use twodb_contract::Planned;
use twodb_sdk::prelude::*;

/// New mail, old mail, and comparing all ids after the provider forgot the cursor.
const NEW: &str = "mail";
const OLD: &str = "old_mail";
const COMPARE: &str = "compare";
/// A job may take 10 minutes. After this time, another one goes on.
const LONG: Duration = Duration::from_secs(4 * 60);
/// So often in a row before the user is told that an account does not work.
const PATIENCE: i64 = 5;
/// So often before a single mail is left out that the provider cannot give, although it gives others.
const MAIL_PATIENCE: i64 = 8;

pub fn register(r: &mut Registrar<Engage>) {
    r.job(fetch);
    r.job(import);
    r.every("check", Duration::from_secs(60), check);
    r.worker("watch", watch);
}
pub fn job(account: Id<AccountRow>) -> Planned<Fetch> {
    Fetch { account }.once(format!("account/{account}"))
}
fn import_job(account: Id<AccountRow>) -> Planned<Import> {
    Import { account }.once(format!("import/{account}")).low_priority()
}

pub fn cursor(tx: &Tx<Engage>, id: Id<AccountRow>, what: &str) -> Result<Option<CursorRow>> {
    tx.get(&(id, what.to_string()))
}
/// Changes the row, or adds it.
pub fn change(tx: &Tx<Engage>, id: Id<AccountRow>, what: &str, f: impl FnOnce(&mut CursorRow)) -> Result<()> {
    match cursor(tx, id, what)? {
        Some(c) => tx.edit(&(id, c.what), f).map(drop),
        None => {
            let mut c = CursorRow { account_id: id, what: what.into(), cursor: None, done: false, checked_at: 0, failures: 0, next_at: 0 };
            f(&mut c);
            tx.insert(&c)
        }
    }
}
/// Without a cursor, nothing was read yet.
pub fn usual_state(tx: &Tx<Engage>, id: Id<AccountRow>) -> Result<String> {
    let done = |c: Option<CursorRow>| c.is_some_and(|c| c.done);
    let started = cursor(tx, id, NEW)?.is_some_and(|c| c.cursor.is_some());
    Ok(match () {
        _ if !started => "connecting",
        _ if done(cursor(tx, id, OLD)?) && cursor(tx, id, COMPARE)?.is_none() => "ready",
        _ => "importing",
    }
    .into())
}
/// It works again.
fn worked(tx: &Tx<Engage>, id: Id<AccountRow>) -> Result<()> {
    let state = usual_state(tx, id)?;
    if tx.get(&id)?.is_some_and(|a: AccountRow| a.state != "removing" && (a.state != state || a.problem.is_some())) {
        tx.edit(&id, |a: &mut AccountRow| (a.state, a.problem) = (state, None))?;
    }
    Ok(())
}
/// Notes what went wrong, and when to try again.
pub fn note(tx: &Tx<Engage>, id: Id<AccountRow>, what: &str, e: &ProviderError) -> Result<()> {
    let Some(a) = tx.get(&id)?.filter(|a: &AccountRow| a.state != "removing") else { return Ok(()) };
    let mut failures = 0;
    change(tx, id, what, |c| {
        let pause = match e {
            ProviderError::Later { seconds } => *seconds as i64 * 1000,
            _ => {
                c.failures += 1;
                (MINUTE << (c.failures - 1).min(6)).min(HOUR)
            }
        };
        (failures, c.checked_at, c.next_at) = (c.failures, now(), now() + pause);
    })?;
    let state = match e {
        ProviderError::SignIn => "needs_sign_in",
        // As long as new mail comes in, the account works.
        _ if what != NEW => return Ok(()),
        ProviderError::Later { .. } => return Ok(()),
        ProviderError::Refused { .. } => "failed",
        _ if failures >= PATIENCE => "failed",
        _ => return Ok(()),
    };
    let problem = (state == "failed").then(|| e.to_string());
    let is_new = a.state != state;
    if is_new || a.problem != problem {
        let a = tx.edit(&id, |a: &mut AccountRow| (a.state, a.problem) = (state.into(), problem))?;
        if is_new {
            tx.emit_about(AccountFailed { account: id }, &a)?;
        }
    }
    Ok(())
}
/// The same in a transaction of its own. Logs have only the code, as the text can have addresses in it.
pub async fn went_wrong(cx: &Cx, id: Id<AccountRow>, what: &'static str, e: ProviderError) -> Result<()> {
    info!(account = %id, what, "the provider said: {}", e.code());
    let ends = e == ProviderError::SignIn;
    cx.db().unfiltered("a provider did not answer").tx(move |tx| note(tx, id, what, &e)).await?;
    if ends {
        providers::forget(cx, id);
        cx.restart_worker("watch");
    }
    Ok(())
}
/// After calendars or contacts were asked for. Mail goes on, whatever happened to them.
pub async fn part_done(cx: &Cx, id: Id<AccountRow>, what: &'static str, done: Result<(), ProviderError>) -> Result<()> {
    if let Err(ProviderError::SignIn) = done {
        return went_wrong(cx, id, what, ProviderError::SignIn).await;
    }
    if let Err(e) = &done {
        info!(account = %id, what, "the provider said: {}", e.code());
    }
    cx.db()
        .unfiltered("calendars or contacts were asked for")
        .tx(move |tx| {
            match &done {
                Ok(()) => change(tx, id, what, |c| (c.checked_at, c.failures, c.next_at) = (now(), 0, 0))?,
                Err(e) => note(tx, id, what, e)?,
            }
            let tried = cursor(tx, id, what)?.map_or(0, |c| c.failures);
            let problem = match done {
                Ok(()) if cursor(tx, id, &refused(what))?.is_some_and(|c| c.checked_at > now() - DAY) => return Ok(()),
                Ok(()) => None,
                Err(ProviderError::NotAllowed) => Some(NEEDS_PERMISSION.to_string()),
                Err(e @ ProviderError::Refused { .. }) => Some(e.to_string()),
                Err(e @ ProviderError::Connection { .. }) if tried >= PATIENCE => Some(e.to_string()),
                Err(_) => return Ok(()),
            };
            set_problem(tx, id, what, problem)
        })
        .await
}
/// In `calendars_problem` and `contacts_problem`, if the user has to allow it first.
pub const NEEDS_PERMISSION: &str = "needs_permission";
/// Since when the provider does not take a change. The user sees it for a day, or until the next change works.
pub fn refused(what: impl std::fmt::Display) -> String {
    format!("refused/{what}")
}
pub fn set_problem(tx: &Tx<Engage>, id: Id<AccountRow>, what: &str, problem: Option<String>) -> Result<()> {
    let of = |a: &AccountRow| if what == "contacts" { a.contacts_problem.clone() } else { a.calendars_problem.clone() };
    if tx.get(&id)?.is_some_and(|a: AccountRow| of(&a) != problem) {
        tx.edit(&id, |a: &mut AccountRow| *(if what == "contacts" { &mut a.contacts_problem } else { &mut a.calendars_problem }) = problem)?;
    }
    Ok(())
}
/// The account, if it can be asked.
pub fn usable(tx: &Tx<Engage>, id: Id<AccountRow>) -> Result<Option<AccountRow>> {
    let a = tx.get(&id)?.filter(|a: &AccountRow| !["removing", "needs_sign_in"].contains(&&*a.state));
    Ok(match a {
        // Those who left the workspace keep their rows, but nobody asks for their mail any more.
        Some(a) if tx.is_member(a.owner_id)? => Some(a),
        _ => None,
    })
}

async fn fetch(cx: Cx, job: Fetch) -> Result<()> {
    let (id, began) = (job.account, Instant::now());
    let db = || cx.db().unfiltered("looking for new mail");
    loop {
        let found = db().tx(move |tx| Ok::<_, Error>((usable(tx, id)?.is_some(), cursor(tx, id, NEW)?.and_then(|c| c.cursor)))).await?;
        let (true, at) = found else { return Ok(()) };
        let old = at.clone();
        let batch = match with(&cx, id, async move |l: &Live| l.mail.new(old.as_deref()).await).await {
            Ok(b) => b,
            Err(ProviderError::CursorGone) if at.is_some() => {
                // First a new cursor, so that nothing is missed while comparing.
                match with(&cx, id, async |l: &Live| l.mail.new(None).await).await {
                    Ok(b) => {
                        let Batch { cursor: Some(new), .. } = b else { return went_wrong(&cx, id, NEW, ProviderError::Connection { why: "it gave no position".into() }).await };
                        db().tx(move |tx| {
                            start_comparing(tx, id)?;
                            change(tx, id, NEW, |c| (c.cursor, c.checked_at, c.failures, c.next_at) = (Some(new), now(), 0, 0))?;
                            worked(tx, id)
                        }).await?;
                        continue;
                    }
                    Err(e) => return went_wrong(&cx, id, NEW, e).await,
                }
            }
            Err(e) => return went_wrong(&cx, id, NEW, e).await,
        };
        let more = batch.next.is_some() && batch.cursor != at;
        let Some(new) = batch.cursor else { return went_wrong(&cx, id, NEW, ProviderError::Connection { why: "it gave no position".into() }).await };
        receive::store(&cx, id, batch.mails, How::New, move |tx| {
            let first = at.is_none();
            // Another sign-in or a comparison may have changed it meanwhile.
            if cursor(tx, id, NEW)?.and_then(|c| c.cursor) == at {
                change(tx, id, NEW, |c| (c.cursor, c.checked_at, c.failures, c.next_at) = (Some(new), now(), 0, 0))?;
            }
            if first && cursor(tx, id, OLD)?.is_none() {
                change(tx, id, OLD, |_| {})?;
            }
            if first {
                tx.enqueue(import_job(id))?;
            }
            worked(tx, id)
        })
        .await?;
        if !more {
            return Ok(());
        }
        if began.elapsed() > LONG {
            return cx.enqueue(self::job(id)).await;
        }
    }
}

/// What came after the newest mail we have is new. Everything else is old, whenever it is found.
fn start_comparing(tx: &Tx<Engage>, id: Id<AccountRow>) -> Result<()> {
    let newest = tx.first(HeadRow::query().filter(HeadRow::ACCOUNT_ID.eq(id)).order(HeadRow::AT.desc()))?.map(|h| h.at);
    // Without any mail: what came after the account was added.
    let newest = match newest {
        Some(at) => at,
        None => tx.get(&id)?.map_or(0, |a: AccountRow| a.created_at),
    };
    // `done` stays false; the row goes away at the end. The number in front is the time.
    let since = match cursor(tx, id, COMPARE)?.and_then(|c| c.cursor) {
        Some(c) => read_compare(&c).0,
        None => newest,
    };
    change(tx, id, COMPARE, |c| (c.cursor, c.failures, c.next_at) = (Some(format!("{since} ")), 0, 0))?;
    // It finds the old mails as well.
    change(tx, id, OLD, |c| (c.cursor, c.done) = (None, true))?;
    tx.enqueue(Import { account: id }.once(format!("import/{id}")))
}
/// The time, and the page.
fn read_compare(c: &str) -> (i64, Option<String>) {
    let (since, page) = c.split_once(' ').unwrap_or((c, ""));
    (since.parse().unwrap_or(0), Some(page.to_string()).filter(|p| !p.is_empty()))
}

/// One page of old mail, or of comparing. Then it starts the next one.
async fn import(cx: Cx, job: Import) -> Result<()> {
    let id = job.account;
    let db = || cx.db().unfiltered("reading old mail");
    let found = db().tx(move |tx| {
        let ready = usable(tx, id)?.is_some();
        Ok::<_, Error>((ready, cursor(tx, id, COMPARE)?, cursor(tx, id, OLD)?))
    }).await?;
    let (page, may) = match found {
        (true, Some(c), _) if c.next_at <= now() => return compare(&cx, id, c).await,
        (true, None, Some(o)) if !o.done => (o.cursor, o.next_at <= now()),
        _ => return Ok(()),
    };
    if !may {
        return Ok(());
    }
    let at = page.clone();
    match with(&cx, id, async move |l: &Live| l.old.old(at.as_deref()).await).await {
        Ok(b) => {
            let (count, next, total) = (b.mails.len() as i64, b.next, b.total);
            receive::store(&cx, id, b.mails, How::Old, move |tx| {
                // Done twice, it counts once.
                if cursor(tx, id, OLD)?.is_none_or(|c| c.done || c.cursor != page) {
                    return Ok(());
                }
                let more = next.is_some() && next != page;
                change(tx, id, OLD, |c| (c.cursor, c.done, c.checked_at, c.failures, c.next_at) = (next, !more, now(), 0, 0))?;
                tx.edit(&id, |a: &mut AccountRow| {
                    a.imported += count;
                    a.to_import = total.map_or(a.to_import, |t| t as i64).max(a.imported);
                })?;
                if more {
                    tx.enqueue(import_job(id))?;
                }
                worked(tx, id)
            })
            .await
        }
        Err(ProviderError::CursorGone) if page.is_some() => db().tx(move |tx| start_comparing(tx, id)).await,
        Err(e) => went_wrong(&cx, id, OLD, e).await,
    }
}

/// Reads the mails of one page of ids that we do not know.
async fn compare(cx: &Cx, id: Id<AccountRow>, c: CursorRow) -> Result<()> {
    let began = Instant::now();
    let (since, page) = read_compare(c.cursor.as_deref().unwrap_or_default());
    let db = || cx.db().unfiltered("comparing all mails");
    let at = page.clone();
    let (ids, next) = match with(cx, id, async move |l: &Live| l.old.ids(at.as_deref()).await).await {
        Ok(p) => p,
        // The list itself is new. Begin it again.
        Err(ProviderError::CursorGone) if page.is_some() => return db().tx(move |tx| start_comparing(tx, id)).await,
        Err(e) => return went_wrong(cx, id, COMPARE, e).await,
    };
    let mut broken: Vec<String> = vec![];
    let (mut problem, mut works) = (None, false);
    for some in ids.chunks(500) {
        let some = some.to_vec();
        let missing = db().tx(move |tx| {
            let mut missing = vec![];
            for r in some {
                if tx.get::<FetchedRow>(&(id, r.clone()))?.is_none_or(|f| !f.stored) {
                    missing.push(r);
                }
            }
            Ok::<_, Error>(missing)
        }).await?;
        for remote in missing {
            if began.elapsed() > LONG {
                return cx.enqueue(Import { account: id }.once(format!("import/{id}"))).await;
            }
            let ask = remote.clone();
            match with(cx, id, async move |l: &Live| l.old.get(&ask).await).await {
                Ok(Some(raw)) => {
                    works = true;
                    receive::store(cx, id, vec![raw], How::Compared { since }, |_| Ok(())).await?;
                }
                // It went away, or is no mail.
                Ok(None) => db().tx(move |tx| leave_out(tx, id, remote)).await?,
                Err(ProviderError::Refused { .. }) => {
                    warn!(account = %id, "a mail was left out, as the provider refuses it");
                    db().tx(move |tx| leave_out(tx, id, remote)).await?;
                }
                Err(e @ ProviderError::Connection { .. }) => {
                    broken.push(remote);
                    problem = Some(e);
                    // Not one of them works, so it is the provider.
                    if broken.len() >= 3 && !works {
                        break;
                    }
                }
                Err(e) => return went_wrong(cx, id, COMPARE, e).await,
            }
        }
    }
    if let Some(e) = problem {
        if c.failures >= MAIL_PATIENCE && (works || gives_others(cx, id).await?) {
            warn!(account = %id, count = broken.len(), "mails were left out, as the provider cannot give them");
            db().tx(move |tx| broken.into_iter().try_for_each(|b| leave_out(tx, id, b))).await?;
        }
        return went_wrong(cx, id, COMPARE, e).await;
    }
    db().tx(move |tx| {
        if usable(tx, id)?.is_none() {
            return Ok(());
        }
        match next.filter(|n| Some(n) != page.as_ref()) {
            Some(n) => {
                change(tx, id, COMPARE, |c| (c.cursor, c.failures, c.next_at) = (Some(format!("{since} {n}")), 0, 0))?;
                tx.enqueue(Import { account: id }.once(format!("import/{id}")))?;
            }
            None => tx.delete::<CursorRow>(&(id, COMPARE.into()))?,
        }
        worked(tx, id)
    }).await
}
/// Whether the provider gives a mail that it gave before. If so, one that breaks is the fault of that mail.
async fn gives_others(cx: &Cx, id: Id<AccountRow>) -> Result<bool> {
    let known = FetchedRow::query().filter(FetchedRow::ACCOUNT_ID.eq(id)).filter(FetchedRow::MESSAGE_ID.is_not_null());
    for f in cx.db().unfiltered("comparing all mails").all(known.limit(50)).await?.into_iter().filter(|f| !f.remote_id.starts_with("engage:")).take(3) {
        match with(cx, id, async move |l: &Live| l.old.get(&f.remote_id).await).await {
            Ok(Some(_)) => return Ok(true),
            Ok(None) => {}
            Err(_) => return Ok(false),
        }
    }
    Ok(false)
}
fn leave_out(tx: &Tx<Engage>, account_id: Id<AccountRow>, remote_id: String) -> Result<()> {
    if tx.get::<FetchedRow>(&(account_id, remote_id.clone()))?.is_some() {
        return Ok(());
    }
    tx.insert(&FetchedRow { account_id, remote_id, header_id: String::new(), message_id: None, stored: true })
}

/// Every minute: starts what is due, also what a crash has interrupted.
async fn check(cx: Cx) -> Result<()> {
    cx.db()
        .unfiltered("looking for accounts that are due")
        .tx(|tx| {
            for a in tx.all(AccountRow::query())? {
                if usable(tx, a.id)?.is_none() {
                    continue;
                }
                let c = cursor(tx, a.id, NEW)?;
                // The connection that waits may have missed something.
                let pause = if a.provider == "gmail" { MINUTE - 5_000 } else { 5 * MINUTE - 5_000 };
                if c.is_none_or(|c| c.cursor.is_none() && c.failures == 0 || c.next_at <= now() && c.checked_at <= now() - pause) {
                    tx.enqueue(job(a.id))?;
                }
                let waits = |c: Option<CursorRow>| c.is_some_and(|c| !c.done && c.next_at <= now());
                match cursor(tx, a.id, COMPARE)? {
                    Some(c) if waits(Some(c.clone())) => tx.enqueue(Import { account: a.id }.once(format!("import/{}", a.id)))?,
                    None if waits(cursor(tx, a.id, OLD)?) => tx.enqueue(import_job(a.id))?,
                    _ => {}
                }
                other_parts(tx, &a)?;
            }
            crate::send::check(tx)?;
            crate::links::check(tx)
        })
        .await
}

/// Calendars and contacts, if they were not asked for in the last minutes, or if something waits to be sent.
fn other_parts(tx: &Tx<Engage>, a: &AccountRow) -> Result<()> {
    let due = |what: &str, on: bool, problem: &Option<String>, pause: i64| -> Result<bool> {
        if !on || problem.as_deref() == Some(NEEDS_PERMISSION) {
            return Ok(false);
        }
        let Some(c) = cursor(tx, a.id, what)? else { return Ok(true) };
        Ok(c.next_at <= now() && (c.checked_at <= now() - pause || crate::outbox::waits(tx, a.id, what)?))
    };
    if due("calendars", a.calendars, &a.calendars_problem, 2 * MINUTE - 5_000)? {
        tx.enqueue(google_calendar::job(a.id))?;
    }
    if due("contacts", a.contacts, &a.contacts_problem, 10 * MINUTE - 5_000)? {
        tx.enqueue(google_contacts::job(a.id))?;
    }
    Ok(())
}

/// Waits at all accounts that can tell when something is new.
async fn watch(cx: Cx) -> Result<()> {
    let accounts = cx
        .db()
        .unfiltered("waiting for new mail")
        .tx(|tx| {
            let all = tx.all(AccountRow::query().filter(AccountRow::PROVIDER.eq("imap")))?;
            all.into_iter().map(|a| usable(tx, a.id)).collect::<Result<Vec<_>>>()
        })
        .await?;
    let waiting = accounts.into_iter().flatten().map(|a| wait(&cx, a.id));
    futures_util::future::join_all(waiting).await;
    Ok(())
}
async fn wait(cx: &Cx, id: Id<AccountRow>) {
    let mut pause = 1;
    loop {
        match with(cx, id, async |l: &Live| l.mail.wait().await).await {
            Ok(false) => return,
            Ok(true) => {
                pause = 1;
                if let Err(e) = cx.enqueue(job(id)).await {
                    failed(e);
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            // `fetch` tells the user, and starts this again after the next sign-in.
            Err(ProviderError::SignIn) => return drop(cx.enqueue(job(id)).await.map_err(failed)),
            Err(e) => {
                pause = (pause * 2).min(3600);
                let seconds = if let ProviderError::Later { seconds } = e { seconds } else { pause * 15 };
                tokio::time::sleep(Duration::from_secs(seconds.min(3600))).await;
            }
        }
    }
}
