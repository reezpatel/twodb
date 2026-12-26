//! Sends drafts. What was handed to a provider is in `send`, so that no mail goes out twice.
use crate::{Cx, Engage, drafts, fetch, providers, receive::{self, How}, store::Store, tables::{DraftInviteRow, FetchedRow, HeadRow, SendRow}, thinking};
use engage_core::rules::{DAY, HOUR, MINUTE, drafts::{files_of, undo_time}, not_found, now, to_core};
use engage_api::{Send, *};
use engage_core::{mail::{self, CalendarPart, NewFile, NewMail}, provider::{Outgoing, Place, ProviderError, Raw, Sent}};
use twodb_sdk::prelude::*;

/// Jobs that begin later than this are started by `check`, so that none is left over when the user changes the time.
const SOON: i64 = 2 * MINUTE;
/// A provider may need this long until it can say whether it has sent a mail.
const SETTLED: i64 = 65_000;

pub fn register(r: &mut Registrar<Engage>) {
    r.job(send);
}
pub fn row(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<Option<SendRow>> {
    tx.get(&id)
}
fn set(tx: &Tx<Engage>, id: Id<DraftRow>, f: impl FnOnce(&mut SendRow)) -> Result<()> {
    if tx.get::<SendRow>(&id)?.is_some() {
        return tx.edit(&id, f).map(drop);
    }
    let mut s = SendRow { id, state: "idle".into(), header_id: String::new(), sent_as: None, remote_id: None, first_at: 0, began_at: 0, failures: 0, next_at: 0 };
    f(&mut s);
    tx.insert(&s)
}
pub fn drop_invite(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<()> {
    if tx.get::<DraftInviteRow>(&id)?.is_some() { tx.delete::<DraftInviteRow>(&id) } else { Ok(()) }
}
pub fn is_making(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<bool> {
    Ok(row(tx, id)?.is_some_and(|r| r.state == "making"))
}
pub fn making(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<()> {
    set(tx, id, |s| s.state = "making".into())
}
fn job(id: Id<DraftRow>) -> twodb_contract::Planned<Send> {
    Send { draft: id }.key(format!("send/{id}"))
}

/// With all rows, after the user has changed a draft, also offline.
pub fn draft_changed(tx: &Tx<Engage>, c: &Change<DraftRow>) -> Result<()> {
    let queued = |d: &&DraftRow| d.state == "queued";
    let Some(new) = c.new.as_ref().filter(queued) else {
        let Some(d) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
        if c.new.is_none() {
            drop_invite(tx, d.id)?;
        }
        if row(tx, d.id)?.is_some_and(|r| ["waiting", "making", "began"].contains(&&*r.state)) {
            set(tx, d.id, |s| s.state = "idle".into())?;
        }
        return Ok(());
    };
    if c.old.as_ref().filter(queued).is_some_and(|old| old.send_at == new.send_at) {
        return Ok(());
    }
    let at = match new.send_at {
        Some(at) => at,
        None => {
            let at = now() + undo_time(&Store(tx), new.owner_id)?;
            tx.edit(&new.id, |d: &mut DraftRow| d.send_at = Some(at))?;
            at
        }
    };
    // Another `Message-ID`: the user wants it to be sent, whatever became of the last one.
    set(tx, new.id, |s| *s = SendRow { id: s.id, state: "waiting".into(), header_id: String::new(), sent_as: None, remote_id: None, first_at: 0, began_at: 0, failures: 0, next_at: 0 })?;
    let wait = (at - now()).max(0);
    if wait <= SOON {
        tx.enqueue(job(new.id).after(Duration::from_millis(wait as u64)))?;
    }
    Ok(())
}

/// Every minute, with all rows: what is due, and what was interrupted.
pub fn check(tx: &Tx<Engage>) -> Result<()> {
    let unfinished = ["waiting", "began", "sent"].map(String::from);
    for s in tx.all(SendRow::query().filter(SendRow::STATE.is_in(unfinished)).filter(SendRow::NEXT_AT.le(now())))? {
        let Some(d) = tx.get::<DraftRow>(&s.id)? else { continue };
        if d.state == "sending" || d.state == "sent" || (d.state == "queued" && d.send_at.is_none_or(|t| t <= now())) {
            tx.enqueue(Send { draft: s.id }.once(format!("send/{}", s.id)))?;
        }
    }
    Ok(())
}

/// What is to be done with a draft now.
enum Next {
    Nothing,
    Send(Box<Ready>),
    /// It may have been sent already.
    Ask(Box<Ready>),
    /// Only the copy is missing.
    Copy(Box<Ready>),
}
/// Everything for writing the mail, but its files.
struct Ready {
    draft: DraftRow,
    files: Vec<DraftFileRow>,
    sender: Person,
    in_reply_to: Option<String>,
    references: Vec<String>,
    invite: Option<DraftInviteRow>,
    row: SendRow,
}
impl Ready {
    fn read(tx: &Tx<Engage>, draft: DraftRow, account: &AccountRow, row: SendRow) -> Result<Box<Ready>> {
        let identity = draft.identity_id.map(|i| tx.get::<IdentityRow>(&(account.id, i))).transpose()?.flatten();
        let sender = match identity {
            Some(i) => Person { name: if i.name.is_empty() { account.name.clone() } else { i.name }, address: i.address },
            None => Person { name: account.name.clone(), address: account.address.clone() },
        };
        let about = match draft.about.filter(|_| draft.kind == "reply") {
            Some(a) => tx.get(&a)?.filter(|m: &MessageRow| m.owner_id == draft.owner_id),
            None => None,
        };
        let references = about.as_ref().map(|m| tx.get::<HeadRow>(&m.id)).transpose()?.flatten().map(|h| h.refers_to.0).unwrap_or_default();
        Ok(Box::new(Ready { files: files_of(&Store(tx), draft.id)?, sender, in_reply_to: about.map(|m| m.header_id), references, invite: tx.get(&draft.id)?, row, draft }))
    }
}

fn next(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<Next> {
    let (Some(d), Some(s)) = (tx.get(&id)?, row(tx, id)?) else { return Ok(Next::Nothing) };
    let d: DraftRow = d;
    if s.next_at > now() {
        return Ok(Next::Nothing);
    }
    let Some(a) = tx.get(&d.account_id)?.filter(|a: &AccountRow| a.state != "removing" && a.owner_id == d.owner_id) else { return Ok(Next::Nothing) };
    if !tx.is_member(d.owner_id)? {
        return Ok(Next::Nothing);
    }
    let signed_out = a.state == "needs_sign_in";
    match (&*d.state, &*s.state) {
        ("sent", "sent") => Ok(Next::Copy(Ready::read(tx, d, &a, s)?)),
        ("sending", "began") => {
            if now() - s.began_at > DAY {
                unsure(tx, id)?;
                return Ok(Next::Nothing);
            }
            if signed_out {
                set(tx, id, |s| s.next_at = now() + MINUTE)?;
                return Ok(Next::Nothing);
            }
            Ok(Next::Ask(Ready::read(tx, d, &a, s)?))
        }
        ("queued" | "sending", "waiting") => {
            // The two clocks may differ a little.
            let early = d.send_at.unwrap_or(0) - now();
            if d.state == "queued" && early > 1000 {
                if early <= SOON {
                    tx.enqueue(job(id).after(Duration::from_millis(early as u64)))?;
                }
                return Ok(Next::Nothing);
            }
            if s.first_at > 0 && now() - s.first_at > DAY {
                fails(tx, id, "It could not be sent for a day. Send it again if it should still go out.")?;
                return Ok(Next::Nothing);
            }
            let first_at = if s.first_at > 0 { s.first_at } else { now() };
            if signed_out {
                set(tx, id, |s| (s.first_at, s.next_at) = (first_at, now() + MINUTE))?;
                back(tx, id, "It waits until the account is connected again.")?;
                return Ok(Next::Nothing);
            }
            let d = tx.edit(&id, |d: &mut DraftRow| (d.state, d.problem) = ("sending".into(), None))?;
            set(tx, id, |s| {
                s.first_at = first_at;
                if s.header_id.is_empty() {
                    s.header_id = mail::new_header_id(&a.address);
                }
            })?;
            let s = row(tx, id)?.ok_or_else(not_found)?;
            Ok(Next::Send(Ready::read(tx, d, &a, s)?))
        }
        _ => Ok(Next::Nothing),
    }
}
fn problem(tx: &Tx<Engage>, id: Id<DraftRow>, state: &str, why: &str) -> Result<()> {
    tx.edit(&id, |d: &mut DraftRow| (d.state, d.problem) = (state.into(), Some(why.into()))).map(drop)
}
/// It was not sent, and is tried again. The user can take it back meanwhile.
fn back(tx: &Tx<Engage>, id: Id<DraftRow>, why: &str) -> Result<()> {
    problem(tx, id, "queued", why)
}
/// It was not sent, and the user has to do something.
fn fails(tx: &Tx<Engage>, id: Id<DraftRow>, why: &str) -> Result<()> {
    set(tx, id, |s| s.state = "idle".into())?;
    problem(tx, id, "failed", why)
}
fn unsure(tx: &Tx<Engage>, id: Id<DraftRow>) -> Result<()> {
    set(tx, id, |s| s.state = "idle".into())?;
    problem(tx, id, "unsure", "The connection broke while it was handed over. Ask the recipient, or look at your provider, before you send it again.")
}
fn pause(failures: i64) -> i64 {
    (MINUTE << (failures - 1).clamp(0, 5)).min(HOUR / 2)
}
/// Whether this draft is still in the hands of the job that began with it.
fn is_ours(tx: &Tx<Engage>, id: Id<DraftRow>, state: &str) -> Result<bool> {
    Ok(tx.get(&id)?.is_some_and(|d: DraftRow| d.state == "sending") && row(tx, id)?.is_some_and(|s| s.state == state))
}

/// Why a mail could not be written.
enum Stop {
    /// Something is not here yet, or the storage has a problem.
    Wait(String),
    Fail(String),
}
async fn written(cx: &Cx, r: &Ready, at: i64) -> Result<Vec<u8>, Stop> {
    let mut files = vec![];
    for f in &r.files {
        let bytes = match f.file {
            Some(file) => cx.files().unfiltered("a file of a mail to be sent").read(f, file).await,
            None if f.copy_of.is_some() => Err(not_found()),
            None => continue,
        };
        let bytes = match bytes {
            Err(e) if f.copy_of.is_some() && ["engage.not_found", "file.not_uploaded"].contains(&&*e.code) => drafts::copy(cx, f).await,
            b => b,
        };
        let bytes = bytes.map_err(|e| match &*e.code {
            "file.not_uploaded" => Stop::Wait(format!("It waits for the file {}.", f.name)),
            "engage.not_found" => Stop::Fail(format!("The file {} does not exist any more.", f.name)),
            _ => {
                warn!(draft = %r.draft.id, "a file cannot be read: {}", e.code);
                Stop::Wait(format!("The file {} cannot be read right now.", f.name))
            }
        })?;
        files.push(NewFile { name: f.name.clone(), kind: f.kind.clone(), bytes, content_id: f.content_id.clone() });
    }
    let people = |all: &[Person]| all.iter().map(to_core).collect();
    let d = &r.draft;
    let mail = NewMail {
        header_id: r.row.header_id.clone(), at, sender: to_core(&r.sender), recipients: people(&d.recipients.0), cc: people(&d.cc.0), subject: d.subject.clone(), html: Some(d.html.clone()),
        files, in_reply_to: r.in_reply_to.clone(), references: r.references.clone(), calendar: r.invite.as_ref().map(|i| CalendarPart { method: i.method.clone(), text: i.text.clone() }), hidden_only: d.recipients.0.is_empty() && d.cc.0.is_empty(), ..NewMail::default()
    };
    let done = thinking(move || mail::write(&mail)).await;
    done.map_err(|_| Stop::Fail("The mail could not be written.".into()))?.map_err(|e| Stop::Fail(e.to_string()))
}

async fn send(cx: Cx, job: Send) -> Result<()> {
    let id = job.draft;
    let db = || cx.db().unfiltered("sending a mail");
    let mut ready = match db().tx(move |tx| next(tx, id)).await? {
        Next::Nothing => return Ok(()),
        Next::Copy(r) => return copy(&cx, *r).await,
        Next::Ask(r) => match ask(&cx, *r).await? {
            // It did not arrive there, so it can be sent again.
            Some(r) => r,
            None => return Ok(()),
        },
        Next::Send(r) => *r,
    };
    let at = now();
    let bytes = match written(&cx, &ready, at).await {
        Ok(b) => b,
        Err(stop) => {
            return db().tx(move |tx| {
                if !is_ours(tx, id, "waiting")? {
                    return Ok(());
                }
                match stop {
                    Stop::Fail(why) => fails(tx, id, &why),
                    Stop::Wait(why) => {
                        set(tx, id, |s| s.next_at = now() + MINUTE)?;
                        back(tx, id, &why)
                    }
                }
            }).await;
        }
    };
    let d = &ready.draft;
    let to = d.recipients.0.iter().chain(&d.cc.0).chain(&d.bcc.0);
    let mail = Outgoing { header_id: ready.row.header_id.clone(), sender: ready.sender.address.trim().into(), recipients: to.map(|p| p.address.trim().to_string()).collect(), bytes: bytes.clone().into() };
    let account = d.account_id;
    let live = providers::live(&cx, account).await;
    // From now on it may be sent, whatever happens here.
    let may = db().tx(move |tx| {
        if !is_ours(tx, id, "waiting")? {
            return Ok(false);
        }
        set(tx, id, |s| (s.state, s.began_at, s.next_at) = ("began".into(), at, at + SETTLED))?;
        Ok::<_, Error>(true)
    }).await?;
    if !may {
        return Ok(());
    }
    let sent = match &live {
        Ok(l) => l.mail.send(&mail).await,
        Err(e) => Err(e.clone()),
    };
    if let Ok(l) = &live
        && let Err(e) = l.save_tokens(&cx, account).await
    {
        crate::failed(e);
    }
    match sent {
        Ok(Sent::Yes { remote_id, header_id }) => {
            (ready.row.began_at, ready.row.remote_id, ready.row.sent_as) = (at, remote_id.clone(), header_id.clone());
            db().tx(move |tx| is_sent(tx, id, remote_id, header_id)).await?;
            keep(&cx, ready, bytes).await
        }
        // `check` asks the provider in a minute.
        Ok(Sent::Unsure) => Ok(()),
        Err(e) => {
            info!(draft = %id, "a mail was not sent: {}", e.code());
            let (signs_out, account_error) = (e == ProviderError::SignIn, e.clone());
            db().tx(move |tx| {
                if !is_ours(tx, id, "began")? {
                    return Ok(());
                }
                if let ProviderError::Refused { why } = &e {
                    return fails(tx, id, why);
                }
                set(tx, id, |s| {
                    s.failures += 1;
                    let wait = if let ProviderError::Later { seconds } = e { seconds as i64 * 1000 } else { pause(s.failures) };
                    (s.state, s.next_at) = ("waiting".into(), now() + if signs_out { MINUTE } else { wait });
                })?;
                back(tx, id, &if signs_out { "It waits until the account is connected again.".into() } else { format!("{e} It is tried again.") })
            }).await?;
            if signs_out {
                fetch::went_wrong(&cx, account, "mail", account_error).await?;
            }
            Ok(())
        }
    }
}
/// The user sees at once that it was sent, also if the copy takes longer.
fn is_sent(tx: &Tx<Engage>, id: Id<DraftRow>, remote_id: Option<String>, sent_as: Option<String>) -> Result<()> {
    set(tx, id, |s| (s.state, s.next_at, s.remote_id, s.sent_as) = ("sent".into(), 0, remote_id, sent_as))?;
    tx.edit(&id, |d: &mut DraftRow| (d.state, d.problem) = ("sent".into(), None)).map(drop)
}

/// It is not known whether it was sent. Gives it back if it was not.
async fn ask(cx: &Cx, r: Ready) -> Result<Option<Ready>> {
    let (id, account, header_id) = (r.draft.id, r.draft.account_id, r.row.header_id.clone());
    let db = || cx.db().unfiltered("asking whether a mail was sent");
    let answer = crate::accounts::with(cx, account, async |l| l.mail.was_sent(&header_id).await).await;
    match answer {
        Ok(Some(true)) => {
            db().tx(move |tx| if is_ours(tx, id, "began")? { is_sent(tx, id, None, None) } else { Ok(()) }).await?;
            copy(cx, r).await?;
            Ok(None)
        }
        Ok(Some(false)) => {
            let ours = db().tx(move |tx| {
                let ours = is_ours(tx, id, "began")?;
                if ours {
                    set(tx, id, |s| s.state = "waiting".into())?;
                }
                Ok::<_, Error>(ours)
            }).await?;
            Ok(Some(r).filter(|_| ours))
        }
        Ok(None) => {
            db().tx(move |tx| if is_ours(tx, id, "began")? { unsure(tx, id) } else { Ok(()) }).await?;
            Ok(None)
        }
        Err(e) => {
            let signs_out = e == ProviderError::SignIn;
            db().tx(move |tx| set(tx, id, |s| {
                s.failures += 1;
                s.next_at = now() + pause(s.failures);
            })).await?;
            if signs_out {
                fetch::went_wrong(cx, account, "mail", e).await?;
            }
            Ok(None)
        }
    }
}

/// After an interruption: writes the mail again, for the copy.
async fn copy(cx: &Cx, r: Ready) -> Result<()> {
    let id = r.draft.id;
    match written(cx, &r, r.row.began_at).await {
        Ok(bytes) => keep(cx, r, bytes).await,
        // It comes from the folder for sent mail then.
        Err(Stop::Fail(_)) => cx.db().unfiltered("a sent mail has no copy").tx(move |tx| set(tx, id, |s| s.state = "done".into())).await,
        Err(Stop::Wait(_)) => cx.db().unfiltered("the copy of a sent mail waits").tx(move |tx| set(tx, id, |s| s.next_at = now() + MINUTE)).await,
    }
}
/// The sent mail in its conversation.
async fn keep(cx: &Cx, r: Ready, bytes: Vec<u8>) -> Result<()> {
    let (id, account, ours) = (r.draft.id, r.draft.account_id, r.row.header_id.clone());
    let remote_id = r.row.remote_id.clone().unwrap_or(format!("engage:sent/{id}"));
    let raw = Raw { remote_id, bytes: bytes.into(), place: Place::Sent, at: r.row.began_at, read: true };
    let bcc = r.draft.bcc.clone();
    receive::store(cx, account, vec![raw], How::Sent { draft: Box::new(r.draft), header_id: r.row.sent_as }, move |tx| {
        if row(tx, id)?.is_none_or(|s| s.state == "done") {
            return Ok(());
        }
        set(tx, id, |s| s.state = "done".into())?;
        let known = tx.first(FetchedRow::query().filter(FetchedRow::ACCOUNT_ID.eq(account)).filter(FetchedRow::HEADER_ID.eq(ours)))?;
        let Some(m) = known.and_then(|f| f.message_id).map(|m| tx.get::<MessageRow>(&m)).transpose()?.flatten() else { return Ok(()) };
        // If the one from the provider was faster, it does not know them.
        let m = tx.edit(&m.id, |m: &mut MessageRow| m.bcc = bcc)?;
        tx.emit_about(MailSent { draft: id, message: m.id }, &m)
    })
    .await
}
