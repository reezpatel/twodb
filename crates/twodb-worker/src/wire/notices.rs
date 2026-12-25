//! Tells the owner that a session needs them, also when no app is open. The hub sends it to their browsers.
use super::Worker;
use decode_api::{Notice, NotifyOwner};
use std::{collections::HashMap, time::Duration};
use tokio::time::{Instant, sleep_until, timeout};
use worker_api::{SessionInfo, SessionNews, Status};

/// An app that has the session open in front says within this time that it was seen.
const WAIT: Duration = Duration::from_secs(8);
/// The hub could not be reached.
const AGAIN: Duration = Duration::from_secs(60);
/// Later it is no news any more.
const TRIES: u32 = 15;
const LIMIT: Duration = Duration::from_secs(60);

struct Planned {
    at: Instant,
    tries: u32,
}

pub(super) async fn run(w: Worker) {
    let mut watch = w.0.sessions.watch();
    let mut before: HashMap<String, (Status, u64)> = HashMap::new();
    let mut planned: HashMap<String, Planned> = HashMap::new();
    loop {
        let next = planned.iter().min_by_key(|(_, p)| p.at).map(|(id, p)| (id.clone(), p.at));
        tokio::select! {
            _ = w.0.stop.cancelled() => return,
            news = watch.next() => match news {
                None => return,
                // How it was found at the start is nothing new.
                Some(SessionNews::All { sessions }) => before = sessions.into_iter().map(|s| (s.id, (s.status, s.last))).collect(),
                Some(SessionNews::Deleted { id }) => {
                    before.remove(&id);
                    planned.remove(&id);
                }
                Some(SessionNews::Changed { session: s }) => {
                    let old = before.insert(s.id.clone(), (s.status, s.last));
                    if is_news(&s, old) {
                        planned.insert(s.id, Planned { at: Instant::now() + WAIT, tries: 0 });
                    }
                }
            },
            _ = async { match &next { Some((_, at)) => sleep_until(*at).await, None => std::future::pending().await } } => {
                let Some((id, p)) = next.and_then(|(id, _)| planned.remove_entry(&id)) else { continue };
                let Ok(s) = w.0.sessions.info(&id) else { continue };
                // Seen meanwhile, or it goes on.
                let Some(what) = notice(&s).filter(|_| s.last > s.seen) else { continue };
                if !tell(&w, &s, what).await && p.tries < TRIES && w.0.together.hub.workspace().is_some() {
                    planned.insert(id, Planned { at: Instant::now() + AGAIN, tries: p.tries + 1 });
                }
            }
        }
    }
}
fn notice(s: &SessionInfo) -> Option<Notice> {
    match s.status {
        _ if s.parent.is_some() || s.archived => None,
        Status::Waiting => Some(Notice::Waiting),
        Status::Done => Some(Notice::Done),
        Status::Failed => Some(Notice::Failed),
        _ => None,
    }
}
/// The same rule as `noticeOf` in `webapp/decode-ui`, which open apps use.
fn is_news(s: &SessionInfo, before: Option<(Status, u64)>) -> bool {
    let again = |(status, last)| status == s.status && (last == s.last || status != Status::Waiting);
    notice(s).is_some() && s.last > s.seen && !before.is_some_and(again)
}
/// `false`: worth another try.
async fn tell(w: &Worker, s: &SessionInfo, what: Notice) -> bool {
    let Some(hub) = w.0.together.hub.workspace() else { return true };
    let q = NotifyOwner { session: s.id.clone(), title: s.title.clone(), what };
    match timeout(LIMIT, hub.call(q)).await {
        Ok(Ok(())) => true,
        Ok(Err(e)) if e.code.starts_with("server.") => false,
        Ok(Err(e)) => {
            // E.g. an older server.
            tracing::debug!(session = s.id, code = %e.code, "the hub sends no notification: {e}");
            true
        }
        Err(_) => false,
    }
}
