use crate::{Cx, Layers, tables::{ChangeRow, LinkRow}};
use twodb_sdk::prelude::*;

const KEPT: i64 = 30 * 24 * 3_600_000;

pub fn register(r: &mut Registrar<Layers>) {
    r.every("changes", Duration::from_secs(6 * 3600), changes);
    r.every("links", Duration::from_secs(24 * 3600), links);
}
/// Only from the oldest on, so the others can still be undone.
async fn changes(cx: Cx) -> Result<()> {
    loop {
        let more = cx.db().unfiltered("changes older than 30 days").tx(|tx| {
            let old = tx.all(ChangeRow::query().filter(ChangeRow::AT.lt(tx.now() - KEPT)).order(ChangeRow::AT.asc()).limit(200).all_spaces())?;
            old.iter().try_for_each(|c| tx.delete::<ChangeRow>(&c.id))?;
            Ok::<_, Error>(old.len() == 200)
        }).await?;
        if !more {
            return Ok(());
        }
    }
}
/// They do not work any more, so nobody needs them.
async fn links(cx: Cx) -> Result<()> {
    cx.db().unfiltered("links that have ended").tx(|tx| {
        let old = tx.all(LinkRow::query().filter(LinkRow::UNTIL.lt(Some(tx.now()))).limit(1000).all_spaces())?;
        old.iter().try_for_each(|l| tx.delete::<LinkRow>(&l.id).map(drop))
    }).await
}
