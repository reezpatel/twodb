//! Notifications. Who gets which is decided in `cord_core::notify`; the jobs here collect what it needs and give the result to the
//! [`Pusher`], which is the only place that sends.
use crate::{Cord, Cx, Tx, follow::{is_for_all, members}, live::is_looking};
use async_trait::async_trait;
use cord_api::*;
use futures_util::future::join_all;
use cord_core::{notify::{self, Kind, New, Notification, Reader}, now};
use std::sync::{Arc, LazyLock, PoisonError, RwLock};
use twodb_sdk::prelude::*;

/// Brings a notification to the devices of a user, also when no app is open.
#[async_trait]
pub trait Pusher: Send + Sync {
    /// If it fails, everybody gets it again a little later. So a single device that cannot be reached is no error.
    async fn push(&self, cx: &twodb_sdk::Cx<Cord>, n: &Notification) -> Result<()>;
}
/// What the service worker of the website gets, see `webapp/cord/public/sw.js`.
#[derive(serde::Serialize)]
struct ForBrowser<'a> {
    title: &'a str,
    body: &'a str,
    workspace: WorkspaceId,
    chat: Id<ChatRow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    number: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    call: Option<Id<CallRow>>,
    silent: bool,
    ringing: bool,
    /// The call is over: what was shown goes away.
    done: bool,
}
/// The website, also when it is closed.
pub struct Browsers;
#[async_trait]
impl Pusher for Browsers {
    async fn push(&self, cx: &twodb_sdk::Cx<Cord>, n: &Notification) -> Result<()> {
        let Notification { user, kind, title, text, chat, number, call, silent } = n;
        let (ringing, done) = (*kind == Kind::Ringing, *kind == Kind::RingingOver);
        let workspace = cx.scope().workspace;
        let body = ForBrowser { title, body: text, workspace, chat: *chat, number: *number, call: *call, silent: *silent, ringing, done };
        // A device that was off gets only the newest of each.
        let about = match call {
            Some(call) => format!("call/{call}"),
            None => format!("chat/{chat}"),
        };
        let keep = if ringing || done { RINGS } else { KEEP };
        let push = Push::new(&body).keep(keep).replaces(about);
        cx.push(*user, if *silent && !done { push } else { push.urgent() }).await?;
        Ok(())
    }
}
/// For a device that is off.
const KEEP: Duration = Duration::from_secs(7 * 24 * 3600);
/// Later it would ring for a call that is over.
const RINGS: Duration = Duration::from_secs(45);

static PUSHER: LazyLock<RwLock<Arc<dyn Pusher>>> = LazyLock::new(|| RwLock::new(Arc::new(Browsers)));
/// For all servers of this process, instead of [`Browsers`].
pub fn use_pusher(p: impl Pusher + 'static) {
    *PUSHER.write().unwrap_or_else(PoisonError::into_inner) = Arc::new(p);
}
async fn send(cx: &Cx, all: Vec<Notification>) -> Result<()> {
    let pusher = PUSHER.read().unwrap_or_else(PoisonError::into_inner).clone();
    // All at once: a slow service of one browser must not hold up the others.
    join_all(all.iter().map(|n| pusher.push(cx, n))).await.into_iter().collect()
}

pub fn register(r: &mut Registrar<Cord>) {
    r.job(notify);
    r.job(ring);
}

fn name_of(tx: &Tx, user: UserId) -> Result<Option<String>> {
    Ok(tx.get::<PersonRow>(&user)?.map(|p| p.name))
}
async fn notify(cx: Cx, job: Notify) -> Result<()> {
    let workspace = cx.scope().workspace;
    let decide = move |tx: &Tx| {
        let Some(m) = tx.get::<MessageRow>(&job.message)? else { return Ok(vec![]) };
        let Some(chat) = tx.get::<ChatRow>(&m.chat_id)? else { return Ok(vec![]) };
        let mut readers = vec![];
        for r in members(tx, chat.id)? {
            readers.push(Reader {
                user: r.user_id,
                preference: tx.get(&preference_id(r.user_id))?,
                mine: tx.get(&(r.user_id, chat.id))?,
                looking: is_looking(workspace, r.user_id, chat.id),
            });
        }
        let files: Vec<_> = tx.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)))?.into_iter().map(|a| (a.kind, a.name)).collect();
        let people = tx.all(PersonRow::query())?;
        let new = New { message: &m, chat: &chat, files: &files, all: is_for_all(tx, &m)? };
        Ok::<_, Error>(notify::message(&new, &readers, now(), |u| people.iter().find(|p| p.id == u).map(|p| p.name.clone())))
    };
    let all = cx.db().unfiltered("who has to know of a new message").tx(decide).await?;
    send(&cx, all).await
}
/// While it rings and once more when that is over, so the devices stop.
async fn ring(cx: Cx, job: Ring) -> Result<()> {
    let decide = move |tx: &Tx| {
        let Some(call) = tx.get::<CallRow>(&job.call)? else { return Ok(vec![]) };
        let name = name_of(tx, call.by)?;
        let mut all = vec![];
        for r in members(tx, call.chat_id)? {
            let reader = Reader { user: r.user_id, preference: tx.get(&preference_id(r.user_id))?, mine: None, looking: false };
            all.extend(notify::call(&call, &reader, name.clone()));
        }
        Ok::<_, Error>(all)
    };
    let all = cx.db().unfiltered("who is called").tx(decide).await?;
    send(&cx, all).await
}
