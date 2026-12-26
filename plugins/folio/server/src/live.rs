//! What open windows are told.
use crate::{Cx, Folio, here::space};
use folio_api::*;
use folio_core::not_found;
use twodb_sdk::{kernel::MemberRemoved, prelude::*};

const STILL: Duration = Duration::from_secs(20);

/// What `folio.live` hears. It reaches all windows of a user, also those that show another space.
#[derive(Debug, Clone)]
pub enum Told {
    News(SpaceId, News),
    /// The space is being deleted.
    Gone(SpaceId),
    /// This user is not in the workspace any more.
    Left,
}

pub fn register(r: &mut Registrar<Folio>) {
    r.stream(live);
    r.on(member_removed);
}

async fn live(cx: Cx, _: Live, mut out: Out<News>) -> Result<()> {
    let own = space(&cx)?;
    let mut news = cx.listen::<Told>()?;
    // From here on nothing is missed, so now the window reads what there is.
    out.send(News::Ready).await?;
    let mut still = tokio::time::interval_at(tokio::time::Instant::now() + STILL, STILL);
    loop {
        tokio::select! {
            heard = news.next() => match heard {
                Heard::News(Told::News(space, n)) if space == own => out.send(n).await?,
                Heard::News(Told::Gone(space)) if space == own => return Err(not_found()),
                Heard::News(Told::Left) => return Err(not_found()),
                Heard::News(_) => {}
                Heard::Missed => out.send(News::LoadAgain).await?,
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
