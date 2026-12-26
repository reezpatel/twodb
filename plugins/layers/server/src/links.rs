//! Secret links to a board, for people without an account. What they can do is in `guests`.
use crate::{Cx, Layers, Tx, boards, limit, line, live, not_found, tables::*};
use layers_api::*;
use sha2::{Digest, Sha256};
use twodb_sdk::prelude::*;

const MOST: usize = 50;
const DAY: i64 = 24 * 3_600_000;
const OFF: &str = "links-off";

pub fn register(r: &mut Registrar<Layers>) {
    r.method(list);
    r.method(create);
    r.method(remove);
    r.method(sharing);
    r.method(change_sharing);
}

pub fn allowed(tx: &Tx) -> Result<bool> {
    Ok(!tx.kv().get::<bool>(OFF)?.unwrap_or_default())
}
/// Those that have not ended.
pub fn of(tx: &Tx, board: Id<Board>) -> Result<Vec<LinkRow>> {
    let now = tx.now();
    let all = tx.all(LinkRow::query().filter(LinkRow::BOARD_ID.eq(board)).order(LinkRow::AT.desc()).all_spaces())?;
    Ok(all.into_iter().filter(|l| l.until.is_none_or(|t| t > now)).collect())
}
/// The link and its board, if it works now.
pub fn find(tx: &Tx, secret: &str) -> Result<LinkRow> {
    if !allowed(tx)? {
        return Err(not_found());
    }
    let now = tx.now();
    let found = tx.all(LinkRow::query().filter(LinkRow::HASH.eq(hash(secret))).limit(1).all_spaces())?;
    found.into_iter().find(|l| l.until.is_none_or(|t| t > now)).ok_or_else(not_found)
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn hash(secret: &str) -> String {
    hex(&Sha256::digest(secret))
}
fn info(l: LinkRow) -> LinkInfo {
    LinkInfo { id: l.id, name: l.name, by: l.made_by, at: l.at, until: l.until }
}

async fn list(cx: Cx, r: ListLinks) -> Result<Vec<LinkInfo>> {
    cx.db().tx(move |tx| {
        boards::board(tx, r.board)?;
        Ok(of(tx, r.board)?.into_iter().map(info).collect())
    }).await
}
async fn create(cx: Cx, r: CreateLink) -> Result<NewLink> {
    let (name, me) = (line("A name", &r.name, 100)?, cx.user()?);
    if r.days.is_some_and(|d| !(1..=365).contains(&d)) {
        return Err(limit("A link ends after 1 to 365 days, or never."));
    }
    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(Error::internal)?;
    let secret = hex(&random);
    let hash = hash(&secret);
    let link = cx.db().tx(move |tx| {
        boards::board(tx, r.board)?;
        if !allowed(tx)? {
            return Err(Error::new("layers.sharing_off", "The owner of this workspace has switched off links for people without an account."));
        }
        if of(tx, r.board)?.len() >= MOST {
            return Err(limit(format!("A board has at most {MOST} links.")));
        }
        let now = tx.now();
        let l = LinkRow { id: Id::new(), board_id: r.board, name, hash, made_by: me, at: now, until: r.days.map(|d| now + i64::from(d) * DAY) };
        tx.insert(&l)?;
        live::tell(tx, r.board, News::Board)?;
        Ok(info(l))
    }).await?;
    Ok(NewLink { link, secret })
}
async fn remove(cx: Cx, r: RemoveLink) -> Result<()> {
    cx.db().tx(move |tx| {
        let l = tx.get::<LinkRow>(&r.id)?.ok_or_else(not_found)?;
        tx.delete::<LinkRow>(&l.id)?;
        live::tell(tx, l.board_id, News::Board)
    }).await
}
async fn sharing(cx: Cx, _: GetSharing) -> Result<Sharing> {
    let can_change = cx.workspace_owner().await? == cx.user()?;
    Ok(Sharing { allowed: cx.db().tx(|tx| allowed(tx)).await?, can_change })
}
async fn change_sharing(cx: Cx, r: ChangeSharing) -> Result<Sharing> {
    cx.db().tx(move |tx| tx.kv().set(OFF, &!r.allowed)).await?;
    Ok(Sharing { allowed: r.allowed, can_change: true })
}
