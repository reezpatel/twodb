//! What open windows are told, and who has them open. None of it is saved.
use crate::{Cx, Layers, Tx, boards, not_found};
use layers_api::*;
use std::{
    collections::{BTreeSet, HashMap},
    sync::{LazyLock, Mutex, MutexGuard, PoisonError},
};
use twodb_sdk::{kernel::MemberRemoved, prelude::*};

const STILL: Duration = Duration::from_secs(20);

#[derive(Debug, Clone)]
enum Told {
    News(Id<Board>, News),
    /// Somebody opened or closed it.
    Here(Id<Board>),
    /// It is deleted.
    Gone(Id<Board>),
    /// This user is not in the workspace any more.
    Left,
}

pub fn register(r: &mut Registrar<Layers>) {
    r.stream(live);
    r.on(member_removed);
}
fn everybody(tx: &Tx) -> Result<Vec<UserId>> {
    Ok(tx.members()?.into_iter().map(|m| m.user).collect())
}
/// Once it is saved.
pub fn tell(tx: &Tx, board: Id<Board>, news: News) -> Result<()> {
    tx.tell(everybody(tx)?, Told::News(board, news));
    Ok(())
}
pub fn gone(tx: &Tx, board: Id<Board>) -> Result<()> {
    tx.tell(everybody(tx)?, Told::Gone(board));
    Ok(())
}

/// The windows of each board.
#[derive(Default)]
struct Windows {
    last: u64,
    open: HashMap<(WorkspaceId, Id<Board>), HashMap<u64, UserId>>,
}
static WINDOWS: LazyLock<Mutex<Windows>> = LazyLock::new(Mutex::default);
fn windows() -> MutexGuard<'static, Windows> {
    WINDOWS.lock().unwrap_or_else(PoisonError::into_inner)
}
/// As long as it exists, the window is open.
struct Open {
    cx: Cx,
    board: Id<Board>,
    number: u64,
}
impl Open {
    fn new(cx: &Cx, board: Id<Board>, user: UserId) -> Open {
        let number = {
            let mut all = windows();
            all.last += 1;
            let number = all.last;
            all.open.entry((cx.scope().workspace, board)).or_default().insert(number, user);
            number
        };
        let o = Open { cx: cx.clone(), board, number };
        o.tell();
        o
    }
    fn tell(&self) {
        self.cx.tell(self.cx.listening(), Told::Here(self.board));
    }
}
impl Drop for Open {
    fn drop(&mut self) {
        let key = (self.cx.scope().workspace, self.board);
        let mut all = windows();
        if let Some(b) = all.open.get_mut(&key) {
            b.remove(&self.number);
            if b.is_empty() {
                all.open.remove(&key);
            }
        }
        drop(all);
        self.tell();
    }
}
fn here(cx: &Cx, board: Id<Board>) -> BTreeSet<UserId> {
    windows().open.get(&(cx.scope().workspace, board)).map(|b| b.values().copied().collect()).unwrap_or_default()
}

async fn live(cx: Cx, r: Live, mut out: Out<News>) -> Result<()> {
    let mut news = cx.listen::<Told>()?;
    cx.db().tx(move |tx| boards::board(tx, r.board).map(drop)).await?;
    // An agent that listens is nobody who looks.
    let _open = match cx.caller() {
        Principal::User(u) => Some(Open::new(&cx, r.board, *u)),
        _ => None,
    };
    // From here on nothing is missed, so now the window reads what there is.
    out.send(News::Ready).await?;
    let mut known = BTreeSet::new();
    let mut look = true;
    let mut still = tokio::time::interval_at(tokio::time::Instant::now() + STILL, STILL);
    loop {
        if std::mem::take(&mut look) {
            let now = here(&cx, r.board);
            if now != known {
                known = now;
                out.send(News::Here { users: known.iter().copied().collect() }).await?;
            }
        }
        tokio::select! {
            heard = news.next() => match heard {
                Heard::News(Told::News(b, n)) if b == r.board => out.send(n).await?,
                Heard::News(Told::Here(b)) if b == r.board => look = true,
                Heard::News(Told::Gone(b)) if b == r.board => return Err(not_found()),
                Heard::News(Told::Left) => return Err(not_found()),
                Heard::News(_) => {}
                Heard::Missed => {
                    // It may be gone.
                    cx.db().tx(move |tx| boards::board(tx, r.board).map(drop)).await?;
                    look = true;
                    out.send(News::LoadAgain).await?;
                }
            },
            _ = still.tick() => out.send(News::StillHere).await?,
        }
    }
}
async fn member_removed(cx: Cx, e: MemberRemoved) -> Result<()> {
    cx.db().unfiltered("somebody left").tx(move |tx| {
        // They may be back already.
        if !tx.is_member(e.user)? {
            tx.tell([e.user], Told::Left);
        }
        Ok(())
    }).await
}
