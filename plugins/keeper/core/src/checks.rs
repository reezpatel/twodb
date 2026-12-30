//! Board, private library and browser row invariants for methods and offline changes.
use crate::{
    MAX_DEPTH, MAX_TEXT, bounded, clean_color, error, invalid, line, not_found, now, one_of, server_only,
    store::{Rows, Table},
    url,
};
use keeper_api::*;
use std::collections::{BTreeMap, BTreeSet};
use std::str::FromStr;
use twodb_contract::{Id, Result, Row, UserId};

struct Change<'a, R> {
    old: Option<&'a R>,
    new: Option<&'a R>,
}
macro_rules! tables {
    ($($row:ty: $check:ident;)*) => {$(
        impl Table for $row {
            fn check(s: &impl Rows, old: Option<&Self>, new: Option<&Self>) -> Result<()> { $check(s, Change { old, new }) }
        }
    )*};
}
tables! {
    BoardRow: board;
    BoardMemberRow: member;
    BoardSectionRow: section;
    BoardTagRow: board_tag;
    PinRow: pin;
    PinTagRow: pin_tag;
    PinAttachmentRow: pin_attachment;
    BookmarkFolderRow: folder;
    BookmarkRow: bookmark;
    BookmarkTagRow: bookmark_tag;
    BookmarkTagLinkRow: bookmark_tag_link;
    BrowserProfileRow: profile;
    BrowserRootRow: root;
    BrowserNodeRow: node;
    BrowserIssueRow: issue;
    PreferenceRow: preference;
}

pub fn board_of(s: &impl Rows, id: Id<BoardRow>) -> Result<BoardRow> {
    s.get(&id)?.ok_or_else(not_found)
}
pub fn active_board(s: &impl Rows, id: Id<BoardRow>) -> Result<BoardRow> {
    let board = board_of(s, id)?;
    if board.archived { Err(error("keeper.board_archived", "Restore this board before changing its contents.")) } else { Ok(board) }
}
/// A board mutation that is not itself a restore. Membership is the only read grant: seeing a
/// `BoardRow` without its membership must never authorize a write.
pub fn writable_board(s: &impl Rows, id: Id<BoardRow>) -> Result<BoardRow> {
    let board = active_board(s, id)?;
    if s.get::<BoardMemberRow>(&(id, s.user()?))?.is_none() {
        return Err(error("keeper.not_member", "You are not a member of this board."));
    }
    Ok(board)
}
pub fn own(s: &impl Rows, owner: UserId) -> Result<()> {
    if s.user()? == owner { Ok(()) } else { Err(not_found()) }
}
fn fixed_place(place: &str) -> Result<()> {
    if place.len() > 128 || place.bytes().any(|b| b < 0x20 || b == 0x7f) {
        Err(invalid("The fractional order is invalid."))
    } else {
        Ok(())
    }
}
fn validate_projection(p: &Projection) -> Result<()> {
    one_of(&p.fetch_state, &["pending", "ready", "failed", "stale", "unsupported"], "The fetch state")?;
    one_of(&p.health_state, &["unknown", "ok", "redirected", "dead", "unchecked"], "The link health")?;
    bounded(&p.resolved_title, 1024, "The resolved title")?;
    bounded(&p.resolved_description, 8192, "The resolved description")?;
    bounded(&p.site_name, 256, "The site name")?;
    if !p.final_url.is_empty() {
        url::normalize(&p.final_url)?;
    }
    Ok(())
}
#[derive(Clone, PartialEq)]
pub struct Projection {
    pub resolved_title: String,
    pub resolved_description: String,
    pub site_name: String,
    pub fetch_state: String,
    pub fetched_at: Option<i64>,
    pub has_favicon: bool,
    pub has_image: bool,
    pub health_state: String,
    pub health_at: Option<i64>,
    pub final_url: String,
}
impl Projection {
    pub fn pending() -> Self {
        Self {
            resolved_title: String::new(),
            resolved_description: String::new(),
            site_name: String::new(),
            fetch_state: "pending".into(),
            fetched_at: None,
            has_favicon: false,
            has_image: false,
            health_state: "unchecked".into(),
            health_at: None,
            final_url: String::new(),
        }
    }
}
fn pin_projection(p: &PinRow) -> Projection {
    Projection {
        resolved_title: p.resolved_title.clone(),
        resolved_description: p.resolved_description.clone(),
        site_name: p.site_name.clone(),
        fetch_state: p.fetch_state.clone(),
        fetched_at: p.fetched_at,
        has_favicon: p.has_favicon,
        has_image: p.has_image,
        health_state: p.health_state.clone(),
        health_at: p.health_at,
        final_url: p.final_url.clone(),
    }
}
fn bookmark_projection(b: &BookmarkRow) -> Projection {
    Projection {
        resolved_title: b.resolved_title.clone(),
        resolved_description: b.resolved_description.clone(),
        site_name: b.site_name.clone(),
        fetch_state: b.fetch_state.clone(),
        fetched_at: b.fetched_at,
        has_favicon: b.has_favicon,
        has_image: b.has_image,
        health_state: b.health_state.clone(),
        health_at: b.health_at,
        final_url: b.final_url.clone(),
    }
}

fn board(s: &impl Rows, c: Change<BoardRow>) -> Result<()> {
    let Some(new) = c.new else { return Err(server_only()) };
    line(&new.name, 200, "The board name")?;
    bounded(&new.description, 2000, "The board description")?;
    bounded(&new.icon, 64, "The board icon")?;
    clean_color(&new.color)?;
    fixed_place(&new.place)?;
    one_of(&new.kind, &["private", "shared"], "The board kind")?;
    if !s.is_member(new.owner_id)? {
        return Err(error("keeper.owner_left", "The board owner is not in this workspace."));
    }
    match c.old {
        None => {
            if new.created_by != s.user()? || new.owner_id != new.created_by {
                return Err(invalid("A new board belongs to its creator."));
            }
            if new.created_at <= 0 {
                return Err(invalid("The creation time is invalid."));
            }
        }
        Some(old) => {
            if (old.owner_id, old.created_by, old.created_at) != (new.owner_id, new.created_by, new.created_at) {
                return Err(error("keeper.owner_required", "Transfer ownership with keeper.board.transfer."));
            }
            if old.kind != new.kind {
                return Err(invalid("Board privacy follows its membership and changes through its membership methods."));
            }
        }
    }
    let members = s.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(new.id)))?;
    // A board and its owner membership can arrive in either order during one sync transaction.
    if !members.is_empty() {
        if !members.iter().any(|m| m.user_id == new.owner_id) {
            return Err(error("keeper.owner_required", "The owner must remain a board member."));
        }
        if (new.kind == "private") != (members.len() == 1) {
            return Err(invalid("A private board has exactly its owner as a member."));
        }
    }
    Ok(())
}

fn member(s: &impl Rows, c: Change<BoardMemberRow>) -> Result<()> {
    let me = s.user()?;
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    let board = board_of(s, row.board_id)?;
    if board.archived {
        return Err(error("keeper.board_archived", "Restore this board before changing its membership."));
    }
    if !s.is_member(row.user_id)? {
        return Err(invalid("Board members must be in this workspace."));
    }
    match (c.old, c.new) {
        (None, Some(new)) => {
            if new.added_by != me || new.added_at <= 0 {
                return Err(invalid("The membership provenance is invalid."));
            }
            let existing = s.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(board.id)))?;
            let first = existing.iter().all(|m| (m.board_id, m.user_id) == (new.board_id, new.user_id));
            if first {
                if board.owner_id != me || new.user_id != me || board.created_by != me {
                    return Err(error("keeper.not_member", "Only the creator can add the first owner membership."));
                }
            } else if s.get::<BoardMemberRow>(&(board.id, me))?.is_none() || new.user_id == me {
                return Err(error("keeper.not_member", "Only an existing member can add another workspace member."));
            }
        }
        (Some(old), None) => {
            if old.user_id == board.owner_id {
                return Err(error("keeper.owner_required", "The owner cannot be removed. Transfer ownership first."));
            }
            if s.get::<BoardMemberRow>(&(board.id, me))?.is_none() {
                return Err(error("keeper.not_member", "You are not a member of this board."));
            }
            if board.kind == "private" {
                return Err(invalid("A private board has no other members to remove."));
            }
        }
        (Some(old), Some(new)) => {
            if old != new {
                return Err(invalid("Remove and add a membership instead of changing its provenance."));
            }
        }
        (None, None) => return Err(not_found()),
    }
    Ok(())
}

fn section(s: &impl Rows, c: Change<BoardSectionRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Archive a section rather than deleting it."));
    };
    writable_board(s, new.board_id)?;
    line(&new.name, 200, "The section name")?;
    fixed_place(&new.place)?;
    Ok(())
}
fn board_tag(s: &impl Rows, c: Change<BoardTagRow>) -> Result<()> {
    let Some(new) = c.new else {
        let old = c.old.ok_or_else(not_found)?;
        writable_board(s, old.board_id)?;
        return Ok(());
    };
    writable_board(s, new.board_id)?;
    line(&new.name, 80, "The tag name")?;
    clean_color(&new.color)
}
fn pin(s: &impl Rows, c: Change<PinRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Archive a pin rather than deleting it."));
    };
    writable_board(s, new.board_id)?;
    one_of(&new.kind, &["link", "note"], "The pin kind")?;
    bounded(&new.title, 2048, "The pin title")?;
    bounded(&new.note, MAX_TEXT, "The pin note")?;
    if new.kind == "link" {
        url::normalize(&new.url)?;
    } else if !new.url.is_empty() {
        return Err(invalid("A note pin has no URL."));
    }
    if new.kind == "note" && new.title.trim().is_empty() && new.note.trim().is_empty() {
        return Err(invalid("A note pin needs a title or note."));
    }
    if let Some(section) = new.section_id {
        let section = s.get::<BoardSectionRow>(&(new.board_id, section))?.ok_or_else(not_found)?;
        if !new.archived && section.archived {
            return Err(error("keeper.board_archived", "Choose an active board section."));
        }
    }
    if let Some(old) = c.old {
        let mut identity = new.clone();
        identity.archived = old.archived;
        if (old.archived || new.archived) && identity != *old {
            return Err(invalid("Archived pins are immutable; restore the pin before editing it."));
        }
    }
    let projection = pin_projection(new);
    validate_projection(&projection)?;
    match c.old {
        None => {
            if new.pinned_by != s.user()? || new.created_at <= 0 {
                return Err(invalid("A new pin belongs to its creator."));
            }
            if projection != Projection::pending() && new.kind == "link" {
                return Err(server_only());
            }
        }
        Some(old) => {
            if old.kind != new.kind || old.pinned_by != new.pinned_by || old.created_at != new.created_at {
                return Err(invalid("Pin identity and provenance cannot change."));
            }
            if pin_projection(old) != projection {
                return Err(server_only());
            }
        }
    }
    Ok(())
}
fn pin_tag(s: &impl Rows, c: Change<PinTagRow>) -> Result<()> {
    let Some(new) = c.new else {
        let old = c.old.ok_or_else(not_found)?;
        writable_board(s, old.board_id)?;
        return Ok(());
    };
    writable_board(s, new.board_id)?;
    let pin = s.get::<PinRow>(&(new.board_id, new.pin_id))?.ok_or_else(not_found)?;
    if pin.archived && !c.old.is_some() {
        return Err(invalid("Restore the pin before tagging it."));
    }
    if s.get::<BoardTagRow>(&(new.board_id, new.tag_id))?.is_none() {
        return Err(not_found());
    }
    Ok(())
}

fn pin_attachment<S: Rows>(s: &S, c: Change<PinAttachmentRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    writable_board(s, row.board_id)?;
    let Some(old) = c.old else {
        let new = c.new.ok_or_else(not_found)?;
        let pin = s.get::<PinRow>(&(new.board_id, new.pin_id))?.ok_or_else(not_found)?;
        if pin.archived || new.added_by != s.user()? || new.created_at <= 0 {
            return Err(invalid("An attachment belongs to an active pin and its uploader."));
        }
        line(&new.name, 255, "The attachment name")?;
        if new.name.trim_start_matches('.').trim().is_empty() || new.name.contains(['/', '\\', ':']) {
            return Err(invalid("The attachment must have a safe file name."));
        }
        line(&new.kind, 200, "The attachment MIME type")?;
        if !new.kind.is_ascii()
            || !new.kind.contains('/')
            || !new.kind.chars().all(|c| c.is_ascii_alphanumeric() || "!#$&^_.+-/; =\"".contains(c))
        {
            return Err(invalid("The attachment MIME type must look like image/png."));
        }
        if !(1..=25 * 1024 * 1024).contains(&new.size) {
            return Err(invalid("An attachment must contain 1 byte to 25 MiB."));
        }
        if new.place.len() > 128 || new.place.bytes().any(|b| b < 0x20 || b == 0x7f) {
            return Err(invalid("The attachment order is invalid."));
        }
        let count = s.count(
            PinAttachmentRow::query().filter(PinAttachmentRow::BOARD_ID.eq(new.board_id)).filter(PinAttachmentRow::PIN_ID.eq(new.pin_id)),
        )?;
        if count > 20 {
            return Err(invalid("A pin can have at most 20 attachments."));
        }
        return Ok(());
    };
    let Some(new) = c.new else { return Ok(()) };
    if old == new {
        // Reserving storage is an unchanged-row check, not an attachment edit.
        return Ok(());
    }
    if <S as Rows>::ON_DEVICE
        && (old.file, old.name.clone(), old.kind.clone(), old.size, old.place.clone(), old.added_by, old.created_at)
            == (new.file, new.name.clone(), new.kind.clone(), new.size, new.place.clone(), new.added_by, new.created_at)
    {
        return writable_board(s, new.board_id).and_then(|_| writable_board(s, old.board_id)).map(drop);
    }
    Err(server_only())
}

fn own_folder(s: &impl Rows, owner: UserId, id: Id<BookmarkFolderRow>) -> Result<BookmarkFolderRow> {
    let folder = s.get(&id)?.filter(|f: &BookmarkFolderRow| f.owner_id == owner).ok_or_else(not_found)?;
    Ok(folder)
}
pub fn check_folder_graph(folders: &[BookmarkFolderRow], owner: UserId) -> Result<()> {
    check_folder_graph_change(folders, owner, false)
}
fn check_folder_graph_change(folders: &[BookmarkFolderRow], owner: UserId, archiving: bool) -> Result<()> {
    let map: BTreeMap<_, _> = folders.iter().filter(|f| f.owner_id == owner).map(|f| (f.id, f)).collect();
    for folder in map.values() {
        let mut seen = BTreeSet::new();
        let mut at = Some(folder.id);
        let mut depth = 0;
        while let Some(id) = at {
            if !seen.insert(id) {
                return Err(error("keeper.folder_cycle", "A folder cannot contain itself."));
            }
            depth += 1;
            if depth > MAX_DEPTH {
                return Err(invalid("Folders can be nested at most 32 levels."));
            }
            let current = map.get(&id).ok_or_else(not_found)?;
            if let Some(parent) = current.parent_id {
                let parent_row = map.get(&parent).ok_or_else(not_found)?;
                if !current.archived && parent_row.archived && !archiving {
                    return Err(error("keeper.invalid", "Restore or move the parent folder first."));
                }
            }
            at = current.parent_id;
        }
    }
    Ok(())
}
fn folder(s: &impl Rows, c: Change<BookmarkFolderRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Archive a folder so it can be recovered."));
    };
    own(s, new.owner_id)?;
    line(&new.name, 200, "The folder name")?;
    fixed_place(&new.place)?;
    one_of(&new.source, &["manual", "chrome", "import"], "The folder source")?;
    one_of(&new.deletion_origin, &["normal", "chrome"], "The deletion origin")?;
    if new.created_at <= 0 {
        return Err(invalid("The creation time is invalid."));
    }
    if let Some(old) = c.old
        && (old.owner_id != new.owner_id || old.created_at != new.created_at || old.source != new.source)
    {
        return Err(server_only());
    }
    if let Some(old) = c.old
        && (old.archived || new.archived)
    {
        let allowed = BookmarkFolderRow {
            archived: new.archived,
            parent_id: new.parent_id,
            previous_parent_id: new.previous_parent_id,
            deletion_origin: new.deletion_origin.clone(),
            ..old.clone()
        };
        if allowed != *new {
            return Err(invalid("Archived folders are immutable; restore the folder before editing it."));
        }
    }
    if let Some(parent) = new.parent_id {
        let p = own_folder(s, new.owner_id, parent)?;
        // Archival is least-privilege and is cascaded by the hub after this check. An archived
        // parent must never contain an active child, including after a move or a sync merge.
        if p.archived && !new.archived {
            return Err(invalid("Restore or move the parent folder first."));
        }
    }
    let mut folders = s.all(BookmarkFolderRow::query())?;
    if let Some(row) = folders.iter_mut().find(|f| f.id == new.id) {
        *row = new.clone();
    } else {
        folders.push(new.clone());
    }
    check_folder_graph_change(&folders, new.owner_id, new.archived && c.old.is_none_or(|old| !old.archived))
}

fn bookmark(s: &impl Rows, c: Change<BookmarkRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Archive a bookmark so it can be recovered."));
    };
    own(s, new.owner_id)?;
    url::normalize(&new.url)?;
    bounded(&new.title, 2048, "The bookmark title")?;
    bounded(&new.note, MAX_TEXT, "The bookmark note")?;
    fixed_place(&new.place)?;
    one_of(&new.source, &["manual", "chrome", "import"], "The bookmark source")?;
    one_of(&new.deletion_origin, &["normal", "chrome"], "The deletion origin")?;
    if new.created_at <= 0 || new.added_at <= 0 {
        return Err(invalid("The bookmark times are invalid."));
    }
    if let Some(folder) = new.folder_id {
        let f = own_folder(s, new.owner_id, folder)?;
        if !new.archived && f.archived {
            return Err(invalid("Restore or move the destination folder first."));
        }
    }
    if let Some(old) = c.old
        && (old.owner_id != new.owner_id || old.created_at != new.created_at || old.added_at != new.added_at || old.source != new.source)
    {
        return Err(server_only());
    }
    if let Some(old) = c.old
        && (old.archived || new.archived)
    {
        let allowed = BookmarkRow {
            archived: new.archived,
            folder_id: new.folder_id,
            previous_folder_id: new.previous_folder_id,
            deletion_origin: new.deletion_origin.clone(),
            ..old.clone()
        };
        if allowed != *new {
            return Err(invalid("Archived bookmarks are immutable; restore the bookmark before editing it."));
        }
    }
    let projection = bookmark_projection(new);
    validate_projection(&projection)?;
    if c.old.is_none() && projection != Projection::pending() {
        return Err(server_only());
    }
    if c.old.is_some_and(|old| bookmark_projection(old) != projection) {
        return Err(server_only());
    }
    Ok(())
}
fn bookmark_tag(s: &impl Rows, c: Change<BookmarkTagRow>) -> Result<()> {
    let Some(new) = c.new else {
        let old = c.old.ok_or_else(not_found)?;
        return own(s, old.owner_id);
    };
    own(s, new.owner_id)?;
    line(&new.name, 80, "The tag name")?;
    clean_color(&new.color)?;
    if c.old.is_some_and(|old| old.owner_id != new.owner_id) {
        return Err(server_only());
    }
    Ok(())
}
fn bookmark_tag_link(s: &impl Rows, c: Change<BookmarkTagLinkRow>) -> Result<()> {
    let row = c.new.or(c.old).ok_or_else(not_found)?;
    own(s, row.owner_id)?;
    let bookmark = s.get::<BookmarkRow>(&row.bookmark_id)?.filter(|b: &BookmarkRow| b.owner_id == row.owner_id).ok_or_else(not_found)?;
    if bookmark.archived && c.new.is_some() {
        return Err(invalid("Restore the bookmark before tagging it."));
    }
    if s.get::<BookmarkTagRow>(&row.tag_id)?.is_none_or(|t: BookmarkTagRow| t.owner_id != row.owner_id) {
        return Err(not_found());
    }
    if c.old.is_some_and(|old| old.owner_id != row.owner_id) {
        return Err(server_only());
    }
    Ok(())
}

fn credential_of(p: &twodb_contract::Principal) -> Option<String> {
    match p {
        twodb_contract::Principal::ApiKey { key, .. } => Some(key.to_string()),
        _ => None,
    }
}
fn profile(s: &impl Rows, c: Change<BrowserProfileRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Revoke a browser profile rather than deleting its recovery state."));
    };
    own(s, new.owner_id)?;
    line(&new.name, 120, "The profile name")?;
    line(&new.installation_id, 200, "The installation id")?;
    line(&new.credential_id, 200, "The credential id")?;
    match c.old {
        None => {
            if new.paired_at <= 0 || new.last_seen_at.is_some() || new.revoked_at.is_some() {
                return Err(server_only());
            }
            // API-key/device pairing supplies the actual public key id. Interactive user registration
            // can explicitly bind "user" for development/native paired sessions; browser calls then
            // still require the exact same principal.
            if new.credential_id != "user" && twodb_contract::ApiKeyId::from_str(&new.credential_id).is_err() {
                return Err(invalid("The browser credential must be an authenticated API/device key id or an interactive user session."));
            }
        }
        Some(old) => {
            let allowed = BrowserProfileRow { last_seen_at: new.last_seen_at, revoked_at: new.revoked_at, ..old.clone() };
            if allowed != *new {
                return Err(server_only());
            }
            if new.last_seen_at.is_some_and(|t| t < old.last_seen_at.unwrap_or(0))
                || (old.revoked_at.is_some() && new.revoked_at != old.revoked_at)
            {
                return Err(server_only());
            }
        }
    }
    Ok(())
}
fn root(s: &impl Rows, c: Change<BrowserRootRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Disable a browser root rather than deleting its mapping."));
    };
    own(s, new.owner_id)?;
    let profile =
        s.get::<BrowserProfileRow>(&new.profile_id)?.filter(|p: &BrowserProfileRow| p.owner_id == new.owner_id).ok_or_else(not_found)?;
    if profile.revoked_at.is_some() {
        return Err(error("keeper.profile_revoked", "Pair this browser profile again."));
    }
    let folder = own_folder(s, new.owner_id, new.folder_id)?;
    if folder.source != "chrome" {
        return Err(invalid("A browser root must map to a Chrome folder."));
    }
    line(&new.root_chrome_id, 256, "The Chrome root id")?;
    bounded(&new.root_path, 4096, "The root path")?;
    if c.old.is_some_and(|old| old.owner_id != new.owner_id || old.folder_id != new.folder_id) {
        return Err(server_only());
    }
    Ok(())
}
fn node(s: &impl Rows, c: Change<BrowserNodeRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Tombstone a browser node rather than deleting its mapping."));
    };
    own(s, new.owner_id)?;
    one_of(&new.kind, &["folder", "bookmark"], "The browser node kind")?;
    line(&new.chrome_id, 256, "The Chrome node id")?;
    bounded(&new.row_id, 128, "The Keeper row id")?;
    bounded(&new.content_hash, 128, "The content hash")?;
    if new.position < 0 {
        return Err(invalid("The browser position cannot be negative."));
    }
    let profile =
        s.get::<BrowserProfileRow>(&new.profile_id)?.filter(|p: &BrowserProfileRow| p.owner_id == new.owner_id).ok_or_else(not_found)?;
    if profile.revoked_at.is_some() {
        return Err(error("keeper.profile_revoked", "Pair this browser profile again."));
    }
    if new.kind == "folder" {
        if new
            .row_id
            .parse::<Id<BookmarkFolderRow>>()
            .ok()
            .and_then(|id| s.get::<BookmarkFolderRow>(&id).ok().flatten())
            .is_none_or(|f| f.owner_id != new.owner_id)
        {
            return Err(not_found());
        }
    } else if new
        .row_id
        .parse::<Id<BookmarkRow>>()
        .ok()
        .and_then(|id| s.get::<BookmarkRow>(&id).ok().flatten())
        .is_none_or(|b| b.owner_id != new.owner_id)
    {
        return Err(not_found());
    }
    if c.old.is_some_and(|old| old.owner_id != new.owner_id || old.kind != new.kind || old.row_id != new.row_id) {
        return Err(server_only());
    }
    Ok(())
}
fn issue(s: &impl Rows, c: Change<BrowserIssueRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(server_only());
    };
    own(s, new.owner_id)?;
    one_of(&new.kind, &["conflict", "mapping_missing", "apply_failed", "permission", "needs_reconcile"], "The issue kind")?;
    one_of(&new.state, &["open", "resolved", "dismissed"], "The issue state")?;
    bounded(&new.code, 128, "The issue code")?;
    bounded(&new.details, 2048, "The issue details")?;
    match c.old {
        None => return Err(server_only()),
        Some(old) => {
            let allowed = BrowserIssueRow { state: new.state.clone(), resolved_at: new.resolved_at, ..old.clone() };
            if allowed != *new || (new.state != "open") != new.resolved_at.is_some() {
                return Err(server_only());
            }
            if old.state != "open" && new.state != old.state {
                return Err(invalid("A resolved browser issue cannot be reopened by a client."));
            }
        }
    }
    Ok(())
}
fn preference(s: &impl Rows, c: Change<PreferenceRow>) -> Result<()> {
    let Some(new) = c.new else {
        return Err(invalid("Save default preferences instead of deleting them."));
    };
    own(s, new.owner_id)?;
    if new.id != crate::preference_id(new.owner_id) {
        return Err(invalid("The preference id must be derived from its owner."));
    }
    if let Some(board) = new.default_board_id {
        board_of(s, board)?;
    }
    if let Some(folder) = new.default_folder_id {
        own_folder(s, new.owner_id, folder)?;
    }
    if c.old.is_some_and(|old| old.owner_id != new.owner_id) {
        return Err(server_only());
    }
    Ok(())
}

pub fn browser_allowed(profile: &BrowserProfileRow, principal: &twodb_contract::Principal) -> bool {
    profile.revoked_at.is_none()
        && (credential_of(principal).as_deref() == Some(&profile.credential_id)
            || (profile.credential_id == "user" && matches!(principal, twodb_contract::Principal::User(_))))
}

pub fn archive_folder_rows(folders: &mut [BookmarkFolderRow], bookmarks: &mut [BookmarkRow], root: Id<BookmarkFolderRow>, chrome: bool) {
    let mut ids = BTreeSet::from([root]);
    loop {
        let before = ids.len();
        let children: Vec<_> = folders.iter().filter(|f| f.parent_id.is_some_and(|p| ids.contains(&p))).map(|f| f.id).collect();
        ids.extend(children);
        if ids.len() == before {
            break;
        }
    }
    let origin = if chrome { "chrome" } else { "normal" };
    for f in folders.iter_mut().filter(|f| ids.contains(&f.id) && !f.archived) {
        f.previous_parent_id = f.previous_parent_id.or(f.parent_id);
        f.archived = true;
        f.deletion_origin = origin.into();
    }
    for b in bookmarks.iter_mut().filter(|b| b.folder_id.is_some_and(|f| ids.contains(&f)) && !b.archived) {
        b.previous_folder_id = b.previous_folder_id.or(b.folder_id);
        b.archived = true;
        b.deletion_origin = origin.into();
    }
}

pub fn new_pin_projection() -> Projection {
    Projection::pending()
}
pub fn default_time() -> i64 {
    now()
}
