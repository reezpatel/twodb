//! What apps are told while they are open: changes, who is typing, who is online. None of it is saved but when somebody was
//! there last.
use crate::{Cord, Cx, Tx, calls, follow::{contacts, members, shows_presence}, methods::run, tables::SeenRow};
use cord_api::*;
use cord_core::{checks::{chat_of, message_of}, not_found, now};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    sync::{LazyLock, Mutex, MutexGuard, PoisonError},
    time::Instant,
};
use twodb_sdk::prelude::*;

const STILL: Duration = Duration::from_secs(30);
/// Loading a page again is not leaving.
const BACK: Duration = Duration::from_secs(5);
const TYPING: Duration = Duration::from_secs(3);
const LONGEST_DEVICE: usize = 100;

/// What `cord.live` hears.
#[derive(Debug, Clone)]
pub enum Told {
    News(Happened),
    /// Who is online, or who may see it, is different now.
    Presence,
    /// This user is not in the workspace any more.
    Over,
}

pub fn register(r: &mut Registrar<Cord>) {
    r.stream(live);
    r.method(looking);
    r.method(typing);
}

/// An app that has `cord.live` open.
struct App {
    number: u64,
    chat: Option<Id<ChatRow>>,
    thread: Option<Id<MessageRow>>,
    /// Open, but nobody sees it, e.g. behind another tab.
    hidden: bool,
}
type Device = (WorkspaceId, UserId, String);
#[derive(Default)]
struct Apps {
    last: u64,
    open: HashMap<Device, App>,
    typed: HashMap<(WorkspaceId, UserId, Id<ChatRow>), Instant>,
}
static APPS: LazyLock<Mutex<Apps>> = LazyLock::new(Mutex::default);
fn apps() -> MutexGuard<'static, Apps> {
    APPS.lock().unwrap_or_else(PoisonError::into_inner)
}
/// Whether an app of the user shows this chat, and also this thread if there is one.
pub fn is_looking(workspace: WorkspaceId, user: UserId, chat: Id<ChatRow>, thread: Option<Id<MessageRow>>) -> bool {
    apps().open.iter().any(|(d, a)| (d.0, d.1) == (workspace, user) && !a.hidden && a.chat == Some(chat) && (thread.is_none() || a.thread == thread))
}

/// Who has an app on the screen.
fn on_screen(workspace: WorkspaceId) -> BTreeSet<UserId> {
    apps().open.iter().filter(|(d, a)| d.0 == workspace && !a.hidden).map(|(d, _)| d.1).collect()
}

/// As long as it exists, this app is open.
struct Open {
    cx: Cx,
    device: Device,
    number: u64,
}
impl Open {
    fn new(cx: &Cx, device: String) -> Result<Open> {
        let device = (cx.scope().workspace, cx.user()?, device);
        let mut all = apps();
        all.last += 1;
        let number = all.last;
        // It connects again before the server noticed that the old connection is broken.
        let (chat, thread, hidden) = all.open.get(&device).map_or((None, None, false), |a| (a.chat, a.thread, a.hidden));
        all.open.insert(device.clone(), App { number, chat, thread, hidden });
        Ok(Open { cx: cx.clone(), device, number })
    }
}
impl Drop for Open {
    fn drop(&mut self) {
        let mut all = apps();
        // Not if this device has connected again.
        let was = if all.open.get(&self.device).is_some_and(|a| a.number == self.number) { all.open.remove(&self.device) } else { None };
        drop(all);
        if was.is_some_and(|a| !a.hidden) && tokio::runtime::Handle::try_current().is_ok() {
            went(self.cx.clone(), self.device.1);
        }
    }
}
/// One app of the user is not on the screen any more. If it was the last, others see it a little later.
fn went(cx: Cx, me: UserId) {
    let left = now();
    tokio::spawn(async move {
        tokio::time::sleep(BACK).await;
        if !on_screen(cx.scope().workspace).contains(&me) && let Err(e) = seen(&cx, me, left).await {
            warn!(detail = e.detail, "when somebody was there last cannot be saved: {e}");
        }
    });
}

/// Saves when the user was there last, and tells everybody who may know.
async fn seen(cx: &Cx, me: UserId, at: i64) -> Result<()> {
    cx.db()
        .unfiltered("somebody came or went")
        .tx(move |tx| {
            if !shows_presence(tx, me)? {
                return Ok(());
            }
            match tx.get::<SeenRow>(&me)? {
                Some(_) => tx.edit(&me, |s: &mut SeenRow| s.at = at).map(drop)?,
                None => tx.insert(&SeenRow { id: me, at })?,
            }
            tx.tell(contacts(tx, me)?, Told::Presence);
            Ok(())
        })
        .await
}
/// Whether somebody is online, and else when they were there last.
type Presence = (bool, Option<i64>);
/// Of everybody the user has a chat with, if both allow it.
async fn presence(cx: &Cx) -> Result<BTreeMap<UserId, Presence>> {
    let (me, there) = (cx.user()?, on_screen(cx.scope().workspace));
    cx.db()
        .unfiltered("who is online")
        .tx(move |tx| {
            let mut all = BTreeMap::new();
            if !shows_presence(tx, me)? {
                return Ok(all);
            }
            for user in contacts(tx, me)? {
                if shows_presence(tx, user)? {
                    let online = there.contains(&user);
                    let last = if online { None } else { tx.get::<SeenRow>(&user)?.map(|s| s.at) };
                    all.insert(user, (online, last));
                }
            }
            Ok(all)
        })
        .await
}

async fn live(cx: Cx, r: Live, mut out: Out<Happened>) -> Result<()> {
    if r.device.is_empty() || r.device.len() > LONGEST_DEVICE {
        return Err(cord_core::invalid("The device needs a name of up to 100 letters."));
    }
    let me = cx.user()?;
    let mut news = cx.listen::<Told>()?;
    let _open = Open::new(&cx, r.device)?;
    out.send(Happened::Still).await?;
    if on_screen(cx.scope().workspace).contains(&me) {
        seen(&cx, me, now()).await?;
    }
    for call in cx.db().unfiltered("whether somebody is calling").tx(move |tx| calls::open(tx, Some(me))).await? {
        if call.state == "ringing" && call.by != me {
            out.send(Happened::Ringing { call }).await?;
        }
    }
    // Nobody is online until it is said.
    let mut known = BTreeMap::new();
    let mut look = true;
    let mut still = tokio::time::interval_at(tokio::time::Instant::now() + STILL, STILL);
    loop {
        if std::mem::take(&mut look) {
            let new = presence(&cx).await?;
            for (user, (online, last_seen)) in changes(&known, &new) {
                out.send(Happened::Presence { user, online, last_seen }).await?;
            }
            known = new;
        }
        tokio::select! {
            heard = news.next() => match heard {
                Heard::News(Told::News(n)) => out.send(n).await?,
                Heard::News(Told::Presence) => look = true,
                Heard::News(Told::Over) => return Err(not_found()),
                Heard::Missed => {
                    out.send(Happened::Missed).await?;
                    look = true;
                }
            },
            _ = still.tick() => out.send(Happened::Still).await?,
        }
    }
}
/// What has to be said again. Whoever is not known any more is shown as nothing.
fn changes(old: &BTreeMap<UserId, Presence>, new: &BTreeMap<UserId, Presence>) -> Vec<(UserId, Presence)> {
    let nothing = (false, None);
    let gone = old.keys().filter(|u| !new.contains_key(u)).map(|u| (*u, nothing));
    new.iter().map(|(u, p)| (*u, *p)).chain(gone).filter(|(u, p)| old.get(u).unwrap_or(&nothing) != p).collect()
}

/// The chat, and the thread in it, if the user may see them.
async fn may_see(cx: &Cx, chat: Id<ChatRow>, thread: Option<Id<MessageRow>>) -> Result<()> {
    run(cx, move |s| {
        chat_of(s, chat)?;
        match thread {
            Some(top) if message_of(s, top)?.chat_id != chat => Err(not_found()),
            _ => Ok(()),
        }
    })
    .await
}
async fn looking(cx: Cx, r: Looking) -> Result<()> {
    if let Some(chat) = r.chat {
        may_see(&cx, chat, r.thread).await?;
    }
    // Without `cord.live` nobody would notice when it ends.
    let me = cx.user()?;
    let before = match apps().open.get_mut(&(cx.scope().workspace, me, r.device)) {
        Some(a) => {
            (a.chat, a.thread) = (r.chat, r.thread.filter(|_| r.chat.is_some()));
            std::mem::replace(&mut a.hidden, r.hidden)
        }
        None => return Ok(()),
    };
    match (before, r.hidden) {
        (false, true) => went(cx, me),
        (true, false) => seen(&cx, me, now()).await?,
        _ => {}
    }
    Ok(())
}
async fn typing(cx: Cx, r: Typing) -> Result<()> {
    may_see(&cx, r.chat, r.thread).await?;
    let me = cx.user()?;
    {
        let mut all = apps();
        all.typed.retain(|_, at| at.elapsed() < TYPING);
        if all.typed.contains_key(&(cx.scope().workspace, me, r.chat)) {
            return Ok(());
        }
        all.typed.insert((cx.scope().workspace, me, r.chat), Instant::now());
    }
    cx.db()
        .unfiltered("who may see that somebody is typing")
        .tx(move |tx: &Tx| {
            if !shows_presence(tx, me)? {
                return Ok(());
            }
            for m in members(tx, r.chat)? {
                if m.user_id != me && shows_presence(tx, m.user_id)? {
                    tx.tell([m.user_id], Told::News(Happened::Typing { chat: r.chat, thread: r.thread, user: me }));
                }
            }
            Ok(())
        })
        .await
}
