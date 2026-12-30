//! Enforce the shared rules for RPC writes and changes arriving through sync.
use crate::{Cx, Keeper, Tx, store::Store};
use keeper_api::*;
use keeper_core::store::Table;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Keeper>) {
    macro_rules! check {
        ($($row:ty)*) => {$(
            r.check(|tx, c: &Change<$row>| <$row>::check(&Store(tx), c.old.as_ref(), c.new.as_ref()));
        )*};
    }
    check! {
        BoardRow BoardMemberRow BoardSectionRow BoardTagRow PinRow PinTagRow PinAttachmentRow
        BookmarkFolderRow BookmarkRow BookmarkTagRow BookmarkTagLinkRow
        BrowserProfileRow BrowserRootRow BrowserNodeRow BrowserIssueRow PreferenceRow
    }
    r.on_change(|tx, c: &Change<BookmarkFolderRow>| follow_folder(tx, c));
    r.on_change(|tx, c: &Change<BookmarkRow>| follow_bookmark(tx, c));
    r.on_change(|tx, c: &Change<PinRow>| follow_pin(tx, c));
    r.on_change(|tx, c: &Change<BoardMemberRow>| repair_kind(tx, c));
    r.job(repair_membership_job);
}

fn follow_folder(tx: &Tx, c: &Change<BookmarkFolderRow>) -> Result<()> {
    let Some(new) = c.new.as_ref() else { return Ok(()) };
    if new.archived && !c.old.as_ref().is_some_and(|o| o.archived) {
        archive_folder(tx, new.id, new.deletion_origin == "chrome")?;
    }
    Ok(())
}
fn follow_bookmark(tx: &Tx, c: &Change<BookmarkRow>) -> Result<()> {
    if let (Some(old), Some(new)) = (c.old.as_ref(), c.new.as_ref())
        && old.archived
        && !new.archived
    {
        restore_bookmark_location(tx, new)?;
    }
    if c.new.as_ref().is_some_and(|n| c.old.as_ref().is_none_or(|o| o.url != n.url || o.fetch_state != n.fetch_state)) {
        if let Some(new) = c.new.as_ref() {
            tx.enqueue(
                ResolveLink { target: LinkTarget::Bookmark { id: new.id }, requested_at: crate::now() }
                    .once(format!("bookmark:{}", new.id)),
            )?;
        }
    }
    if let (None, Some(new)) = (c.old.as_ref(), c.new.as_ref()) {
        tx.emit_about(BookmarkAdded { owner: new.owner_id, bookmark: new.id }, new)?;
    }
    if let Some(new) = c.new.as_ref() {
        crate::browser::bookmark_changed(tx, new, c.old.as_ref())?;
    }
    Ok(())
}
fn follow_pin(tx: &Tx, c: &Change<PinRow>) -> Result<()> {
    if c.new.as_ref().is_some_and(|n| n.kind == "link" && c.old.as_ref().is_none_or(|o| o.url != n.url || o.fetch_state != n.fetch_state)) {
        if let Some(new) = c.new.as_ref() {
            tx.enqueue(
                ResolveLink { target: LinkTarget::Pin { board: new.board_id, id: new.id }, requested_at: crate::now() }
                    .once(format!("pin:{}:{}", new.board_id, new.id)),
            )?;
        }
    }
    if let (None, Some(new)) = (c.old.as_ref(), c.new.as_ref()) {
        tx.emit_about(PinAdded { board: new.board_id, pin: new.id }, new)?;
    }
    Ok(())
}
fn repair_kind(tx: &Tx, c: &Change<BoardMemberRow>) -> Result<()> {
    let row = c.new.as_ref().or(c.old.as_ref()).expect("a membership change");
    let members = tx.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(row.board_id)))?;
    if members.is_empty() {
        return Ok(());
    }
    let kind = if members.len() == 1 { "private" } else { "shared" };
    tx.edit(&row.board_id, |b: &mut BoardRow| b.kind = kind.into()).map(drop)
}

pub fn archive_folder(tx: &Tx, root: Id<BookmarkFolderRow>, chrome: bool) -> Result<()> {
    let owner = tx.get::<BookmarkFolderRow>(&root)?.map(|f| f.owner_id).ok_or_else(crate::not_found)?;
    let mut folders = tx.all(BookmarkFolderRow::query().filter(BookmarkFolderRow::OWNER_ID.eq(owner)))?;
    let mut bookmarks = tx.all(BookmarkRow::query().filter(BookmarkRow::OWNER_ID.eq(owner)))?;
    keeper_core::checks::archive_folder_rows(&mut folders, &mut bookmarks, root, chrome);
    for f in folders {
        tx.edit(&f.id, |old: &mut BookmarkFolderRow| *old = f.clone())?;
    }
    for b in bookmarks {
        tx.edit(&b.id, |old: &mut BookmarkRow| *old = b.clone())?;
    }
    Ok(())
}
fn restore_bookmark_location(tx: &Tx, bookmark: &BookmarkRow) -> Result<()> {
    if let Some(folder) = bookmark.folder_id
        && tx.get::<BookmarkFolderRow>(&folder)?.is_none_or(|f| f.archived || f.owner_id != bookmark.owner_id)
    {
        return Err(crate::invalid("Restore or move the destination folder before restoring this bookmark."));
    }
    Ok(())
}

async fn repair_membership_job(cx: Cx, job: RepairMembership) -> Result<()> {
    cx.db()
        .unfiltered("repair only board owner memberships and derived board kind")
        .tx(move |tx| {
            let boards = match job.board {
                Some(id) => tx.get::<BoardRow>(&id)?.into_iter().collect(),
                None => tx.all(BoardRow::query())?,
            };
            for board in boards {
                if !tx.is_member(board.owner_id)? {
                    return Err(crate::error(
                        "keeper.owner_left",
                        "A board owner is no longer in the workspace; transfer ownership first.",
                    ));
                }
                let mut members = tx.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(board.id)))?;
                if !members.iter().any(|m| m.user_id == board.owner_id) {
                    let row =
                        BoardMemberRow { board_id: board.id, user_id: board.owner_id, added_by: board.owner_id, added_at: crate::now() };
                    tx.insert(&row)?;
                    members.push(row);
                }
                if board.kind == "private" {
                    // Repair access toward least privilege: a stale private marker cannot leave
                    // additional members readable without an explicit shared-board state.
                    for member in members.iter().filter(|m| m.user_id != board.owner_id) {
                        tx.delete::<BoardMemberRow>(&(member.board_id, member.user_id))?;
                    }
                    members.retain(|m| m.user_id == board.owner_id);
                }
                let kind = if members.len() == 1 { "private" } else { "shared" };
                tx.edit(&board.id, |b: &mut BoardRow| b.kind = kind.into())?;
            }
            Ok(())
        })
        .await
}
