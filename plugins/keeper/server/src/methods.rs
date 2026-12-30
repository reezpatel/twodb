//! Ordinary online methods. Local native operations use the same core functions.
use crate::{Cx, Keeper, Tx, not_found, now, store::Store};
use keeper_api::*;
use keeper_core::{
    lists, mutations,
    store::{Changes, Rows},
};
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

async fn run<T: Send + 'static>(cx: Cx, f: impl FnOnce(&Store) -> Result<T> + Send + 'static) -> Result<T> {
    cx.db().tx(move |tx: &Tx| f(&Store(tx))).await
}

pub fn register(r: &mut Registrar<Keeper>) {
    r.method(|cx, request| run(cx, |s| start(s, request)));
    r.method(|cx, request| run(cx, |s| create_board(s, request)));
    r.method(|cx, request| run(cx, |s| save_board(s, request).map(drop)));
    r.method(|cx, request| run(cx, |s| members(s, request)));
    r.method(|cx, request| transfer_online(cx, request));
    r.method(|cx, request| set_private_online(cx, request));
    r.method(|cx, request| move_pin(cx, request));
    r.method(|cx, request| run(cx, |s| attach_pin_file(s, request)));
    r.method(|cx, request| run(cx, |s| remove_pin_attachment(s, request)));
    r.method(|cx, request| run(cx, |s| add_pin(s, request)));
    r.method(|cx, request| run(cx, |s| add_bookmark(s, request)));
    r.method(|cx, request| run(cx, |s| save_preference(s, request)));
    r.method(|cx, request| run(cx, |s| lists::bookmarks(s, request)));
    r.method(|cx, request| run(cx, |s| lists::search(s, request)));
}

fn summary_authorized(tx: &Tx, id: Id<BoardRow>) -> Result<BoardSummary> {
    let board = tx.get::<BoardRow>(&id)?.ok_or_else(not_found)?;
    Ok(BoardSummary {
        members: tx.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(id)))?,
        sections: tx.all(BoardSectionRow::query().filter(BoardSectionRow::BOARD_ID.eq(id)))?,
        pins: tx.count(PinRow::query().filter(PinRow::BOARD_ID.eq(id)).filter(PinRow::ARCHIVED.eq(false)))? as u32,
        board,
    })
}
pub fn start(s: &impl Rows, request: Start) -> Result<Overview> {
    mutations::start(s, request)
}
pub fn create_board(s: &impl Changes, request: CreateBoard) -> Result<BoardSummary> {
    mutations::create_board(s, request)
}
pub fn save_board(s: &impl Changes, request: SaveBoard) -> Result<BoardRow> {
    mutations::save_board(s, request)
}
pub fn members(s: &impl Changes, request: ChangeBoardMembers) -> Result<Vec<BoardMemberRow>> {
    mutations::change_members(s, request)
}
pub fn add_pin(s: &impl Changes, request: AddPin) -> Result<PinRow> {
    mutations::add_pin(s, request)
}
pub fn add_bookmark(s: &impl Changes, request: AddBookmark) -> Result<BookmarkRow> {
    mutations::add_bookmark(s, request)
}
async fn move_pin(cx: Cx, request: MovePin) -> Result<PinRow> {
    let me = cx.user()?;
    cx.db()
        .tx(move |tx: &Tx| {
            let attachments = tx.all(
                PinAttachmentRow::query()
                    .filter(PinAttachmentRow::BOARD_ID.eq(request.source_board))
                    .filter(PinAttachmentRow::PIN_ID.eq(request.source_pin)),
            )?;
            let destination = mutations::move_pin(&Store(tx), request.clone())?;
            let mut copies = Vec::new();
            for old in attachments {
                if request.r#move {
                    // A move is one continuous row: pending uploads and downloaded caches keep
                    // their attachment/file ids and remain available on every device.
                    tx.edit(&old.id, |row: &mut PinAttachmentRow| {
                        row.board_id = destination.board_id;
                        row.pin_id = destination.id;
                    })?;
                    continue;
                }
                let row = PinAttachmentRow {
                    id: Id::new(),
                    file: twodb_sdk::FileId::new(),
                    board_id: destination.board_id,
                    pin_id: destination.id,
                    added_by: me,
                    created_at: crate::now(),
                    ..old.clone()
                };
                tx.insert(&row)?;
                copies.push(CopyPinAttachments { from: old, to: row });
            }
            for job in copies {
                let id = format!("pin-attachment-copy:{}:{}", job.to.pin_id, job.to.id);
                tx.enqueue(job.once(id))?;
            }
            Ok(destination)
        })
        .await
}

pub fn attach_pin_file(s: &impl Changes, request: AttachPinFile) -> Result<PinAttachmentRow> {
    mutations::attach_pin_file(s, request)
}
pub fn remove_pin_attachment(s: &impl Changes, request: RemovePinAttachment) -> Result<()> {
    mutations::remove_pin_attachment(s, request)
}
pub fn save_preference(s: &impl Changes, request: SavePreference) -> Result<()> {
    mutations::save_preference(s, request)
}

/// Ownership transfer needs an unfiltered transaction because changing `owner_id` necessarily
/// crosses row visibility. Every step is still explicit, owner-authorized and atomic.
async fn transfer_online(cx: Cx, r: TransferBoard) -> Result<BoardSummary> {
    let me = cx.user()?;
    cx.db()
        .unfiltered("atomic checked board ownership transfer")
        .tx(move |tx| {
            let board = tx.get::<BoardRow>(&r.board)?.ok_or_else(not_found)?;
            if tx.get::<BoardMemberRow>(&(board.id, me))?.is_none() {
                return Err(not_found());
            }
            if board.owner_id != me || r.expected_owner != me {
                return Err(keeper_core::error("keeper.conflict", "The board owner changed. Refresh before transferring ownership."));
            }
            if board.archived {
                return Err(keeper_core::error("keeper.board_archived", "Restore this board before transferring ownership."));
            }
            if r.to == me {
                return summary_authorized(tx, board.id);
            }
            if !tx.is_member(r.to)? {
                return Err(keeper_core::error("keeper.owner_left", "The new owner must be a current workspace member."));
            }
            if tx.get::<BoardMemberRow>(&(board.id, r.to))?.is_none() {
                tx.insert(&BoardMemberRow { board_id: board.id, user_id: r.to, added_by: me, added_at: now() })?;
            }
            tx.edit(&board.id, |b: &mut BoardRow| b.owner_id = r.to)?;
            if r.remove_old_owner {
                tx.delete::<BoardMemberRow>(&(board.id, me))?;
            }
            let remaining = tx.count(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(board.id)))?;
            tx.edit(&board.id, |b: &mut BoardRow| b.kind = if remaining == 1 { "private".into() } else { "shared".into() })?;
            summary_authorized(tx, board.id)
        })
        .await
}

async fn set_private_online(cx: Cx, r: SetBoardPrivate) -> Result<BoardSummary> {
    let me = cx.user()?;
    cx.db()
        .unfiltered("atomic checked board privacy change")
        .tx(move |tx| {
            let board = tx.get::<BoardRow>(&r.board)?.ok_or_else(not_found)?;
            if tx.get::<BoardMemberRow>(&(board.id, me))?.is_none() {
                return Err(not_found());
            }
            if board.owner_id != me {
                return Err(keeper_core::error("keeper.owner_required", "Only the owner can make a shared board private."));
            }
            if board.archived {
                return Err(keeper_core::error("keeper.board_archived", "Restore this board before changing its privacy."));
            }
            let current = tx.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(board.id)))?;
            let actual: BTreeSet<_> = current.iter().filter(|m| m.user_id != me).map(|m| m.user_id).collect();
            let confirmed: BTreeSet<_> = r.confirm_members.into_iter().collect();
            if actual != confirmed {
                return Err(keeper_core::error(
                    "keeper.conflict",
                    "Board membership changed. Confirm the current non-owner members again.",
                ));
            }
            for user in actual {
                tx.delete::<BoardMemberRow>(&(board.id, user))?;
            }
            tx.edit(&board.id, |b: &mut BoardRow| b.kind = "private".into())?;
            summary_authorized(tx, board.id)
        })
        .await
}
