//! Calls between two people. The server only says who may be in which room; sound and picture go over LiveKit.
use crate::{Cord, Cx, Tx, follow, live::Told, methods::{run, text_of}, rooms::{Rooms, rooms}, tables::CallSideRow};
use cord_api::*;
use cord_core::{checks::chat_of, error, invalid, messages, not_found, now};
use std::sync::Arc;
use twodb_sdk::prelude::*;

const SECOND: i64 = 1000;
const RINGS: i64 = 45 * SECOND;
/// For connecting again after the network broke.
const COMES_BACK: i64 = 30 * SECOND;
/// For getting in after answering.
const GETS_IN: i64 = 60 * SECOND;
/// If LiveKit cannot be asked.
const LONGEST: i64 = 24 * 60 * 60 * SECOND;
const LONGEST_DEVICE: usize = 100;

pub fn register(r: &mut Registrar<Cord>) {
    r.method(start);
    r.method(answer);
    r.method(end);
    r.method(async |cx: Cx, request| run(&cx, |s| messages::calls(s, request)).await);
    r.job(async |cx: Cx, job: WatchCall| watch(cx, job.call, true).await);
    // If a job was given up, or its user is gone.
    r.every("calls", Duration::from_secs(300), async |cx: Cx| {
        for call in cx.db().unfiltered("calls that are not over").tx(|tx| open(tx, None)).await? {
            watch(cx.clone(), call.id, false).await?;
        }
        Ok::<_, Error>(())
    });
}

fn busy(who: &'static str) -> Error {
    error("cord.busy", who)
}
fn over() -> Error {
    error("cord.call_over", "The call is over, or another device took it.")
}
fn need_rooms() -> Result<Arc<dyn Rooms>> {
    rooms().ok_or_else(|| error("cord.no_calls", "This server has no calls."))
}
fn good_device(device: &str) -> Result<()> {
    if device.is_empty() || device.len() > LONGEST_DEVICE { Err(invalid("The device needs a name of up to 100 letters.")) } else { Ok(()) }
}
async fn ticket(cx: &Cx, call: CallRow) -> Result<CallTicket> {
    let (rooms, me) = (need_rooms()?, cx.user()?);
    let name = cx.db().get::<PersonRow>(me).await?.map_or_else(String::new, |p| p.name);
    let token = rooms.ticket(&call.id.to_string(), me, &name, now() / 1000)?;
    Ok(CallTicket { call, address: rooms.address(), token })
}

/// The calls that are not over, of one person or of all.
pub fn open(tx: &Tx, user: Option<UserId>) -> Result<Vec<CallRow>> {
    let mut found = vec![];
    for c in tx.all(CallRow::query().filter(CallRow::STATE.is_in(["ringing".to_string(), "running".into()])))? {
        if match user {
            Some(_) => tx.get::<ChatRow>(&c.chat_id)?.is_some_and(|chat| [chat.one, chat.two].contains(&user)),
            None => true,
        } {
            found.push(c);
        }
    }
    Ok(found)
}
/// They ring somebody, or talk.
fn is_in(c: &CallRow, user: UserId) -> bool {
    c.state == "running" || c.by == user
}
fn side(tx: &Tx, call: Id<CallRow>, user: UserId) -> Result<Option<CallSideRow>> {
    tx.get(&(call, user))
}
fn joins(tx: &Tx, call: Id<CallRow>, user: UserId, device: String) -> Result<()> {
    tx.insert(&CallSideRow { call_id: call, user_id: user, device, away_since: None })
}
fn tell(tx: &Tx, call: &CallRow, ringing: bool) -> Result<()> {
    for m in follow::members(tx, call.chat_id)? {
        let call = call.clone();
        tx.tell([m.user_id], Told::News(if ringing && m.user_id != call.by { Happened::Ringing { call } } else { Happened::CallChanged { call } }));
    }
    Ok(())
}

async fn start(cx: Cx, r: StartCall) -> Result<CallTicket> {
    need_rooms()?;
    good_device(&r.device)?;
    let me = cx.user()?;
    let chat = run(&cx, move |s| chat_of(s, r.chat)).await?;
    let (Some(one), Some(two)) = (chat.one, chat.two) else { return Err(invalid("Only two people can call each other.")) };
    let other = if one == me { two } else { one };
    let begin = move |tx: &Tx| {
        if tx.get::<MemberRow>(&(chat.id, other))?.is_none() {
            return Err(error("cord.not_found", "This person is not in the workspace any more."));
        }
        let mine = open(tx, Some(me))?;
        if let Some(c) = mine.iter().find(|c| c.chat_id == chat.id) {
            // Both call at the same time.
            if c.state == "ringing" && c.by == other {
                return take(tx, c.id, me, r.device).map(Ok);
            }
            // The same app lost its ticket.
            return if side(tx, c.id, me)?.is_some_and(|s| s.device == r.device) { Ok(Ok(c.clone())) } else { Err(busy("You are in this call on another device.")) };
        }
        if mine.iter().any(|c| is_in(c, me)) {
            return Err(busy("You are in another call."));
        }
        let call = CallRow { id: Id::new(), chat_id: chat.id, by: me, video: r.video, state: "ringing".into(), started_at: now(), answered_at: None, ended_at: None };
        tx.insert(&call)?;
        if !open(tx, Some(other))?.iter().all(|c| c.id == call.id) {
            finish(tx, &call, "busy", now())?;
            return Ok(Err(busy("They are in another call.")));
        }
        joins(tx, call.id, me, r.device)?;
        tell(tx, &call, true)?;
        tx.enqueue(Ring { call: call.id })?;
        tx.enqueue(WatchCall { call: call.id }.after(Duration::from_millis(RINGS as u64)))?;
        Ok(Ok(call))
    };
    // That somebody was busy is saved, although it is an error for the caller.
    let call = cx.db().unfiltered("somebody calls").tx(begin).await??;
    ticket(&cx, call).await
}

/// It stops ringing everywhere.
fn take(tx: &Tx, call: Id<CallRow>, user: UserId, device: String) -> Result<CallRow> {
    if open(tx, Some(user))?.iter().any(|c| c.id != call && is_in(c, user)) {
        return Err(busy("End the other call first."));
    }
    joins(tx, call, user, device)?;
    let call = tx.edit(&call, |c: &mut CallRow| (c.state, c.answered_at) = ("running".into(), Some(now())))?;
    tell(tx, &call, false)?;
    tx.enqueue(Ring { call: call.id })?;
    Ok(call)
}
async fn answer(cx: Cx, r: AnswerCall) -> Result<CallTicket> {
    need_rooms()?;
    good_device(&r.device)?;
    let me = cx.user()?;
    cx.db().get::<CallRow>(r.id).await?.ok_or_else(not_found)?;
    let answer = move |tx: &Tx| {
        let c = tx.get::<CallRow>(&r.id)?.ok_or_else(not_found)?;
        match &*c.state {
            "ringing" if c.by == me => Err(invalid("This is your own call.")),
            "ringing" => take(tx, c.id, me, r.device),
            // The same device again, e.g. as the first reply was lost.
            "running" if c.by != me && side(tx, c.id, me)?.is_some_and(|s| s.device == r.device) => Ok(c),
            _ => Err(over()),
        }
    };
    let call = cx.db().unfiltered("somebody answers").tx(answer).await?;
    ticket(&cx, call).await
}

async fn end(cx: Cx, r: EndCall) -> Result<()> {
    if !["ended", "declined", "busy", "failed"].contains(&&*r.why) {
        return Err(invalid("Why is one of: ended, declined, busy, failed."));
    }
    let me = cx.user()?;
    cx.db().get::<CallRow>(r.id).await?.ok_or_else(not_found)?;
    let end = move |tx: &Tx| {
        let c = tx.get::<CallRow>(&r.id)?.ok_or_else(not_found)?;
        let state = match (&*c.state, &*r.why) {
            ("ringing" | "running", "failed") => "failed",
            ("ringing", _) if c.by == me => "cancelled",
            ("ringing", "busy") => "busy",
            ("ringing", _) => "declined",
            ("running", _) => "ended",
            _ => return Ok(()),
        };
        finish(tx, &c, state, now())
    };
    cx.db().unfiltered("somebody ends a call").tx(end).await
}

/// The call is over: a line in the chat, everybody is told, and the room is closed.
pub fn finish(tx: &Tx, call: &CallRow, state: &str, at: i64) -> Result<()> {
    let rang = call.state == "ringing";
    let call = tx.edit(&call.id, |c: &mut CallRow| (c.state, c.ended_at) = (state.into(), Some(at)))?;
    for s in tx.all(CallSideRow::query().filter(CallSideRow::CALL_ID.eq(call.id)))? {
        tx.delete::<CallSideRow>(&s.key())?;
    }
    let line = text_of(Id::new(), call.chat_id, call.by, String::new());
    follow::write(tx, MessageRow { kind: "call".into(), call_id: Some(call.id), sent_at: call.started_at, ..line })?;
    tell(tx, &call, false)?;
    if rang {
        tx.enqueue(Ring { call: call.id })?;
    }
    tx.enqueue(WatchCall { call: call.id })?;
    tx.emit_about(CallEnded { call: call.id, chat: call.chat_id }, &call)
}

/// Ends a call that nobody answers, or that was left without saying so. `again`: looks again after a while.
async fn watch(cx: Cx, id: Id<CallRow>, again: bool) -> Result<()> {
    let all = |why| cx.db().unfiltered(why);
    let Some(call) = all("whether a call is over").get::<CallRow>(id).await? else { return Ok(()) };
    let (room, now) = (id.to_string(), now());
    let next = match &*call.state {
        "ringing" => {
            let left = call.started_at + RINGS - now;
            if left <= 0 {
                all("nobody answers").tx(move |tx| finish_if(tx, id, "ringing", "missed", now)).await?;
                None
            } else {
                Some(left)
            }
        }
        "running" => {
            let since = call.answered_at.unwrap_or(call.started_at);
            let there = match rooms() {
                Some(rooms) => rooms.people(&cx.http(), &room).await,
                None => Err(Error::internal("LiveKit was removed from the settings")),
            };
            match there {
                Ok(there) => all("who is in a call").tx(move |tx| look(tx, id, &there, since, now)).await?,
                Err(_) if now - since > LONGEST => {
                    all("a call that nobody knows about").tx(move |tx| finish_if(tx, id, "running", "ended", now)).await?;
                    None
                }
                Err(e) => {
                    warn!(call = %id, detail = e.detail, "LiveKit does not say who is in a call");
                    Some(60 * SECOND)
                }
            }
        }
        _ => {
            if let Some(rooms) = rooms() {
                rooms.close(&cx.http(), &room).await?;
            }
            None
        }
    };
    match next {
        Some(wait) if again => cx.enqueue(WatchCall { call: id }.after(Duration::from_millis(wait as u64))).await,
        _ => Ok(()),
    }
}
/// It may have changed while LiveKit was asked.
fn finish_if(tx: &Tx, id: Id<CallRow>, was: &str, state: &str, at: i64) -> Result<()> {
    match tx.get::<CallRow>(&id)? {
        Some(c) if c.state == was => finish(tx, &c, state, at),
        _ => Ok(()),
    }
}
/// After how long to look again, or none if the call is over now.
fn look(tx: &Tx, id: Id<CallRow>, there: &[String], since: i64, now: i64) -> Result<Option<i64>> {
    let mut wait = 60 * SECOND;
    for s in tx.all(CallSideRow::query().filter(CallSideRow::CALL_ID.eq(id)))? {
        let away_since = if there.contains(&s.user_id.to_string()) { None } else { s.away_since.or(Some(now)) };
        if away_since != s.away_since {
            tx.edit(&s.key(), |s: &mut CallSideRow| s.away_since = away_since)?;
        }
        let Some(away) = away_since else { continue };
        if now - away >= COMES_BACK && now - since >= GETS_IN {
            finish_if(tx, id, "running", "ended", away)?;
            return Ok(None);
        }
        wait = COMES_BACK;
    }
    Ok(Some(wait))
}
