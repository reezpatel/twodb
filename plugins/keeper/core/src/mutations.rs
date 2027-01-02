//! Transaction-neutral Keeper mutations shared by the hub and offline clients.
//!
//! Small operations copy immutable fields from the current row. Full-row saves intentionally do
//! not: their old/new pair is checked by the same table rules as a row arriving through sync.
use crate::{
    bounded,
    checks::{active_board, own, writable_board},
    invalid, line, not_found, now,
    store::{Changes, Rows},
};
use keeper_api::*;
use std::collections::BTreeSet;
use twodb_contract::{Id, Result, Row, UserId};

pub fn next_place<T: Row>(rows: &[T], place: impl Fn(&T) -> &str) -> String {
    let last = rows.iter().map(place).max();
    twodb_order::between(last, None).unwrap_or_else(|| "a0".into())
}

pub fn unique_names(names: &[String]) -> Result<Vec<String>> {
    if names.len() > 100 {
        return Err(invalid("At most 100 tags can be saved at once."));
    }
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for name in names {
        line(name, 80, "The tag name")?;
        let name = name.trim().to_string();
        if seen.insert(name.to_lowercase()) {
            out.push(name);
        }
    }
    Ok(out)
}

pub fn board_tag(s: &impl Changes, board: Id<BoardRow>, name: &str) -> Result<BoardTagRow> {
    line(name, 80, "The tag name")?;
    if let Some(tag) =
        s.all(BoardTagRow::query().filter(BoardTagRow::BOARD_ID.eq(board)))?.into_iter().find(|t| t.name.eq_ignore_ascii_case(name.trim()))
    {
        return Ok(tag);
    }
    let id = Id::derived("keeper.board_tag", &format!("{board}/{}", name.trim().to_lowercase()));
    if let Some(tag) = s.get::<BoardTagRow>(&(board, id))? {
        if !tag.name.eq_ignore_ascii_case(name.trim()) {
            return Err(crate::error("keeper.id_conflict", "This tag id is already used."));
        }
        return Ok(tag);
    }
    let tag = BoardTagRow { board_id: board, id, name: name.trim().into(), color: String::new() };
    s.insert(&tag)?;
    Ok(tag)
}

pub fn bookmark_tag(s: &impl Changes, owner: UserId, name: &str) -> Result<BookmarkTagRow> {
    own(s, owner)?;
    line(name, 80, "The tag name")?;
    if let Some(tag) = s
        .all(BookmarkTagRow::query().filter(BookmarkTagRow::OWNER_ID.eq(owner)))?
        .into_iter()
        .find(|t| t.name.eq_ignore_ascii_case(name.trim()))
    {
        return Ok(tag);
    }
    let id = Id::derived("keeper.bookmark_tag", &format!("{owner}/{}", name.trim().to_lowercase()));
    if let Some(tag) = s.get::<BookmarkTagRow>(&id)? {
        if tag.owner_id != owner || !tag.name.eq_ignore_ascii_case(name.trim()) {
            return Err(crate::error("keeper.id_conflict", "This tag id is already used."));
        }
        return Ok(tag);
    }
    let tag = BookmarkTagRow { id, owner_id: owner, name: name.trim().into(), color: String::new() };
    s.insert(&tag)?;
    Ok(tag)
}

pub fn replace_pin_tags(s: &impl Changes, board: Id<BoardRow>, pin: Id<PinRow>, names: &[String]) -> Result<()> {
    let row = s.get::<PinRow>(&(board, pin))?.ok_or_else(not_found)?;
    if row.archived {
        return Err(invalid("Restore the pin before tagging it."));
    }
    let names = unique_names(names)?;
    for link in s.all(PinTagRow::query().filter(PinTagRow::BOARD_ID.eq(board)).filter(PinTagRow::PIN_ID.eq(pin)))? {
        s.delete::<PinTagRow>(&(board, pin, link.tag_id))?;
    }
    for name in names {
        let tag = board_tag(s, board, &name)?;
        if s.get::<PinTagRow>(&(board, pin, tag.id))?.is_none() {
            s.insert(&PinTagRow { board_id: board, pin_id: pin, tag_id: tag.id })?;
        }
    }
    Ok(())
}

pub fn replace_bookmark_tags(s: &impl Changes, bookmark: Id<BookmarkRow>, owner: UserId, names: &[String]) -> Result<()> {
    own(s, owner)?;
    let row = s.get::<BookmarkRow>(&bookmark)?.filter(|b: &BookmarkRow| b.owner_id == owner).ok_or_else(not_found)?;
    if row.archived {
        return Err(invalid("Restore the bookmark before tagging it."));
    }
    let names = unique_names(names)?;
    for link in s.all(
        BookmarkTagLinkRow::query().filter(BookmarkTagLinkRow::OWNER_ID.eq(owner)).filter(BookmarkTagLinkRow::BOOKMARK_ID.eq(bookmark)),
    )? {
        s.delete::<BookmarkTagLinkRow>(&(bookmark, link.tag_id))?;
    }
    for name in names {
        let tag = bookmark_tag(s, owner, &name)?;
        if s.get::<BookmarkTagLinkRow>(&(bookmark, tag.id))?.is_none() {
            s.insert(&BookmarkTagLinkRow { bookmark_id: bookmark, tag_id: tag.id, owner_id: owner })?;
        }
    }
    Ok(())
}

pub fn summary(s: &impl Rows, id: Id<BoardRow>) -> Result<BoardSummary> {
    let board = crate::checks::board_of(s, id)?;
    if s.get::<BoardMemberRow>(&(id, s.user()?))?.is_none() {
        return Err(not_found());
    }
    let members = s.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(id)))?;
    let sections = s.all(BoardSectionRow::query().filter(BoardSectionRow::BOARD_ID.eq(id)))?;
    let pins = s.count(PinRow::query().filter(PinRow::BOARD_ID.eq(id)).filter(PinRow::ARCHIVED.eq(false)))? as u32;
    Ok(BoardSummary { board, members, sections, pins })
}

pub fn start(s: &impl Rows, _: Start) -> Result<Overview> {
    let user = s.user()?;
    let mut boards = Vec::new();
    for member in s.all(BoardMemberRow::query().filter(BoardMemberRow::USER_ID.eq(user)))? {
        boards.push(summary(s, member.board_id)?);
    }
    boards.sort_by(|a, b| a.board.place.cmp(&b.board.place).then_with(|| a.board.id.cmp(&b.board.id)));
    let mut recent_bookmarks = s.all(
        BookmarkRow::query()
            .filter(BookmarkRow::OWNER_ID.eq(user))
            .filter(BookmarkRow::ARCHIVED.eq(false))
            .order(BookmarkRow::CREATED_AT.desc()),
    )?;
    recent_bookmarks.truncate(20);
    Ok(Overview {
        boards,
        recent_bookmarks,
        profiles: s.all(BrowserProfileRow::query().filter(BrowserProfileRow::OWNER_ID.eq(user)))?,
        preference: s.get(&crate::preference_id(user))?,
        open_browser_issues: s.count(
            BrowserIssueRow::query().filter(BrowserIssueRow::OWNER_ID.eq(user)).filter(BrowserIssueRow::STATE.eq("open".to_string())),
        )? as u32,
    })
}

pub fn data(s: &impl Rows, _: Data) -> Result<KeeperData> {
    let user = s.user()?;
    let memberships = s.all(BoardMemberRow::query().filter(BoardMemberRow::USER_ID.eq(user)))?;
    let mut boards = Vec::new();
    for membership in memberships {
        let id = membership.board_id;
        boards.push(BoardDetails {
            summary: summary(s, id)?,
            items: s.all(PinRow::query().filter(PinRow::BOARD_ID.eq(id)).order(PinRow::CREATED_AT.desc()).order(PinRow::ID.asc()))?,
            tags: s.all(BoardTagRow::query().filter(BoardTagRow::BOARD_ID.eq(id)))?,
            pin_tags: s.all(PinTagRow::query().filter(PinTagRow::BOARD_ID.eq(id)))?,
            attachments: s.all(
                PinAttachmentRow::query()
                    .filter(PinAttachmentRow::BOARD_ID.eq(id))
                    .order(PinAttachmentRow::PLACE.asc())
                    .order(PinAttachmentRow::ID.asc()),
            )?,
        });
    }
    Ok(KeeperData {
        boards,
        folders: s.all(BookmarkFolderRow::query().filter(BookmarkFolderRow::OWNER_ID.eq(user)))?,
        bookmarks: s.all(BookmarkRow::query().filter(BookmarkRow::OWNER_ID.eq(user)))?,
        tags: s.all(BookmarkTagRow::query().filter(BookmarkTagRow::OWNER_ID.eq(user)))?,
        links: s.all(BookmarkTagLinkRow::query().filter(BookmarkTagLinkRow::OWNER_ID.eq(user)))?,
        profiles: s.all(BrowserProfileRow::query().filter(BrowserProfileRow::OWNER_ID.eq(user)))?,
        roots: s.all(BrowserRootRow::query().filter(BrowserRootRow::OWNER_ID.eq(user)))?,
        nodes: s.all(BrowserNodeRow::query().filter(BrowserNodeRow::OWNER_ID.eq(user)))?,
        issues: s.all(BrowserIssueRow::query().filter(BrowserIssueRow::OWNER_ID.eq(user)))?,
        preference: s.get(&crate::preference_id(user))?,
    })
}

pub fn create_board(s: &impl Changes, r: CreateBoard) -> Result<BoardSummary> {
    line(&r.name, 200, "The board name")?;
    bounded(&r.description, 2000, "The board description")?;
    bounded(&r.icon, 64, "The board icon")?;
    crate::one_of(&r.kind, &["private", "shared"], "The board kind")?;
    let user = s.user()?;
    let mut wanted = BTreeSet::from([user]);
    wanted.extend(r.members);
    if r.kind == "private" && wanted.len() != 1 {
        return Err(invalid("A private board starts with only its owner."));
    }
    for member in &wanted {
        if !s.is_member(*member)? {
            return Err(invalid("Every board member must belong to this workspace."));
        }
    }
    if let Some(old) = s.get::<BoardRow>(&r.id)? {
        if old.owner_id != user || old.created_by != user || old.name != r.name.trim() || old.description != r.description.trim() || old.icon != r.icon {
            return Err(crate::error("keeper.id_conflict", "This board id already belongs to another board."));
        }
        return summary(s, r.id);
    }
    let at = now();
    let board = BoardRow {
        id: r.id,
        owner_id: user,
        kind: if wanted.len() == 1 { "private".into() } else { "shared".into() },
        name: r.name.trim().into(),
        description: r.description.trim().into(),
        icon: r.icon,
        color: String::new(),
        place: "a0".into(),
        archived: false,
        created_by: user,
        created_at: at,
    };
    let owner = BoardMemberRow { board_id: r.id, user_id: user, added_by: user, added_at: at };
    s.insert_first_board(&board, &owner)?;
    for member in wanted.into_iter().filter(|member| *member != user) {
        s.insert(&BoardMemberRow { board_id: r.id, user_id: member, added_by: user, added_at: at })?;
    }
    summary(s, r.id)
}

pub fn save_board(s: &impl Changes, r: SaveBoard) -> Result<BoardRow> {
    writable_board(s, r.id)?;
    line(&r.values.name, 200, "The board name")?;
    bounded(&r.values.description, 2000, "The board description")?;
    bounded(&r.values.icon, 64, "The board icon")?;
    crate::clean_color(&r.values.color)?;
    let old = crate::checks::board_of(s, r.id)?;
    if !old.archived && r.values.archived {
        archive_board_pins(s, r.id)?;
    }
    let next = BoardRow {
        name: r.values.name.trim().into(),
        description: r.values.description.trim().into(),
        icon: r.values.icon,
        color: r.values.color,
        place: r.values.place,
        archived: r.values.archived,
        ..old
    };
    s.edit(&r.id, |b: &mut BoardRow| *b = next)
}

pub fn archive_board_pins(s: &impl Changes, board: Id<BoardRow>) -> Result<()> {
    let pins = s.all(PinRow::query().filter(PinRow::BOARD_ID.eq(board)).filter(PinRow::ARCHIVED.eq(false)))?;
    for pin in pins {
        s.edit(&(board, pin.id), |p: &mut PinRow| p.archived = true)?;
    }
    Ok(())
}

pub fn change_members(s: &impl Changes, r: ChangeBoardMembers) -> Result<Vec<BoardMemberRow>> {
    let me = s.user()?;
    let board = writable_board(s, r.board)?;
    let add: BTreeSet<_> = r.add.into_iter().collect();
    let remove: BTreeSet<_> = r.remove.into_iter().collect();
    if add.contains(&board.owner_id) || remove.contains(&board.owner_id) {
        return Err(crate::error("keeper.owner_required", "The owner cannot be removed; transfer ownership first."));
    }
    if add.iter().any(|u| remove.contains(u)) {
        return Err(invalid("A member cannot be added and removed in one request."));
    }
    for user in add {
        if !s.is_member(user)? {
            return Err(invalid("Every board member must belong to this workspace."));
        }
        if s.get::<BoardMemberRow>(&(board.id, user))?.is_none() {
            s.insert(&BoardMemberRow { board_id: board.id, user_id: user, added_by: me, added_at: now() })?;
        }
    }
    for user in remove {
        if s.get::<BoardMemberRow>(&(board.id, user))?.is_some() {
            s.delete::<BoardMemberRow>(&(board.id, user))?;
        }
    }
    s.all(BoardMemberRow::query().filter(BoardMemberRow::BOARD_ID.eq(board.id)))
}

pub fn add_pin(s: &impl Changes, r: AddPin) -> Result<PinRow> {
    writable_board(s, r.board)?;
    crate::url::normalize(&r.url)?;
    let user = s.user()?;
    if let Some(old) = s.get::<PinRow>(&(r.board, r.id))? {
        if old.url != r.url || old.title != r.title || old.note != r.note || old.section_id != r.section {
            return Err(crate::error("keeper.id_conflict", "This pin id already has different content."));
        }
        return Ok(old);
    }
    let p = crate::checks::Projection::pending();
    let pin = PinRow {
        board_id: r.board,
        id: r.id,
        kind: "link".into(),
        url: r.url,
        title: r.title,
        note: r.note,
        section_id: r.section,
        pinned_by: user,
        created_at: now(),
        archived: false,
        resolved_title: p.resolved_title,
        resolved_description: p.resolved_description,
        site_name: p.site_name,
        fetch_state: p.fetch_state,
        fetched_at: p.fetched_at,
        has_favicon: p.has_favicon,
        has_image: p.has_image,
        health_state: p.health_state,
        health_at: p.health_at,
        final_url: p.final_url,
    };
    s.insert(&pin)?;
    replace_pin_tags(s, pin.board_id, pin.id, &r.tags)?;
    Ok(pin)
}

pub fn add_bookmark(s: &impl Changes, r: AddBookmark) -> Result<BookmarkRow> {
    crate::url::normalize(&r.url)?;
    let user = s.user()?;
    folder_destination(s, user, r.folder, None)?;
    if let Some(old) = s.get::<BookmarkRow>(&r.id)? {
        if old.owner_id != user || old.folder_id != r.folder || old.url != r.url || old.title != r.title || old.note != r.note {
            return Err(crate::error("keeper.id_conflict", "This bookmark id already has different content."));
        }
        return Ok(old);
    }
    let at = now();
    let p = crate::checks::Projection::pending();
    let existing = s.all(BookmarkRow::query().filter(BookmarkRow::OWNER_ID.eq(user)).filter(BookmarkRow::FOLDER_ID.eq(r.folder)))?;
    let place = next_place(&existing, |row| &row.place);
    let bookmark = BookmarkRow {
        id: r.id,
        owner_id: user,
        folder_id: r.folder,
        url: r.url,
        title: r.title,
        note: r.note,
        place,
        source: "manual".into(),
        created_at: at,
        added_at: at,
        archived: false,
        previous_folder_id: None,
        deletion_origin: "normal".into(),
        resolved_title: p.resolved_title,
        resolved_description: p.resolved_description,
        site_name: p.site_name,
        fetch_state: p.fetch_state,
        fetched_at: p.fetched_at,
        has_favicon: p.has_favicon,
        has_image: p.has_image,
        health_state: p.health_state,
        health_at: p.health_at,
        final_url: p.final_url,
    };
    s.insert(&bookmark)?;
    replace_bookmark_tags(s, bookmark.id, user, &r.tags)?;
    Ok(bookmark)
}

pub fn move_pin(s: &impl Changes, r: MovePin) -> Result<PinRow> {
    writable_board(s, r.source_board)?;
    writable_board(s, r.destination_board)?;
    let source = s.get::<PinRow>(&(r.source_board, r.source_pin))?.ok_or_else(not_found)?;
    if source.archived {
        return Err(invalid("Restore the pin before moving or copying it."));
    }
    if r.destination_board == r.source_board && r.destination_pin == r.source_pin {
        return Err(crate::error("keeper.id_conflict", "Choose a fresh destination pin id."));
    }
    if s.get::<PinRow>(&(r.destination_board, r.destination_pin))?.is_some() {
        return Err(crate::error("keeper.id_conflict", "The destination pin id is already used."));
    }
    let mut destination = PinRow {
        board_id: r.destination_board,
        id: r.destination_pin,
        section_id: r.section,
        pinned_by: s.user()?,
        created_at: now(),
        archived: false,
        ..source.clone()
    };
    s.insert(&destination)?;
    let old_tags = s.all(PinTagRow::query().filter(PinTagRow::BOARD_ID.eq(source.board_id)).filter(PinTagRow::PIN_ID.eq(source.id)))?;
    let mut names = Vec::new();
    for old in old_tags {
        if let Some(tag) = s.get::<BoardTagRow>(&(source.board_id, old.tag_id))? {
            names.push(tag.name);
        }
    }
    replace_pin_tags(s, destination.board_id, destination.id, &names)?;
    if r.r#move {
        destination = s.edit(&(source.board_id, source.id), |p: &mut PinRow| p.archived = true).map(|_| destination)?;
    }
    Ok(destination)
}

pub fn attach_pin_file(s: &impl Changes, r: AttachPinFile) -> Result<PinAttachmentRow> {
    if s.get::<PinAttachmentRow>(&r.attachment.id)?.is_some() {
        return Err(crate::error("keeper.id_conflict", "This attachment id is already used."));
    }
    s.insert(&r.attachment)?;
    Ok(r.attachment)
}

pub fn remove_pin_attachment(s: &impl Changes, r: RemovePinAttachment) -> Result<()> {
    let key = r.attachment;
    if s.get::<PinAttachmentRow>(&key)?.is_none() {
        return Ok(());
    }
    s.delete::<PinAttachmentRow>(&key)
}

pub fn save_preference(s: &impl Changes, r: SavePreference) -> Result<()> {
    let user = s.user()?;
    if r.preference.owner_id != user || r.preference.id != crate::preference_id(user) {
        return Err(invalid("Preferences belong only to their signed-in user."));
    }
    if s.get::<PreferenceRow>(&r.preference.id)?.is_some() {
        let id = r.preference.id;
        s.edit(&id, |p: &mut PreferenceRow| *p = r.preference).map(drop)
    } else {
        s.insert(&r.preference)
    }
}

pub fn folder_destination(
    s: &impl Rows,
    owner: UserId,
    folder: Option<Id<BookmarkFolderRow>>,
    moving: Option<Id<BookmarkFolderRow>>,
) -> Result<()> {
    let Some(folder) = folder else { return Ok(()) };
    let destination = s.get::<BookmarkFolderRow>(&folder)?.filter(|f: &BookmarkFolderRow| f.owner_id == owner).ok_or_else(not_found)?;
    if destination.archived {
        return Err(invalid("Restore or move the destination folder first."));
    }
    if let Some(moving) = moving {
        let mut at = Some(folder);
        let mut seen = BTreeSet::new();
        while let Some(id) = at {
            if id == moving || !seen.insert(id) {
                return Err(crate::error("keeper.folder_cycle", "A folder cannot contain itself."));
            }
            at = s.get::<BookmarkFolderRow>(&id)?.and_then(|f| f.parent_id);
        }
    }
    Ok(())
}

pub fn archive_folder_rows_local(s: &impl Changes, root: Id<BookmarkFolderRow>) -> Result<()> {
    let owner = s.get::<BookmarkFolderRow>(&root)?.map(|f| f.owner_id).ok_or_else(not_found)?;
    own(s, owner)?;
    let mut folders = s.all(BookmarkFolderRow::query().filter(BookmarkFolderRow::OWNER_ID.eq(owner)))?;
    let mut bookmarks = s.all(BookmarkRow::query().filter(BookmarkRow::OWNER_ID.eq(owner)))?;
    crate::checks::archive_folder_rows(&mut folders, &mut bookmarks, root, false);
    for folder in folders {
        let old = s.get::<BookmarkFolderRow>(&folder.id)?.ok_or_else(not_found)?;
        if old != folder {
            s.edit(&folder.id, |f: &mut BookmarkFolderRow| *f = folder.clone())?;
        }
    }
    for bookmark in bookmarks {
        let old = s.get::<BookmarkRow>(&bookmark.id)?.ok_or_else(not_found)?;
        if old != bookmark {
            s.edit(&bookmark.id, |b: &mut BookmarkRow| *b = bookmark.clone())?;
        }
    }
    Ok(())
}

pub fn restore_folder_tree(
    s: &impl Changes,
    owner: UserId,
    root: Id<BookmarkFolderRow>,
    parent: Option<Id<BookmarkFolderRow>>,
) -> Result<()> {
    folder_destination(s, owner, parent, Some(root))?;
    let folders = s.all(BookmarkFolderRow::query().filter(BookmarkFolderRow::OWNER_ID.eq(owner)))?;
    let mut ids = BTreeSet::from([root]);
    loop {
        let before = ids.len();
        let children: Vec<_> = folders.iter().filter(|f| f.parent_id.is_some_and(|p| ids.contains(&p))).map(|f| f.id).collect();
        ids.extend(children);
        if ids.len() == before {
            break;
        }
    }
    for folder in folders.into_iter().filter(|f| ids.contains(&f.id) && f.archived) {
        s.edit(&folder.id, |f: &mut BookmarkFolderRow| {
            f.archived = false;
            if f.id == root {
                f.parent_id = parent;
            }
            f.previous_parent_id = None;
        })?;
        let bookmarks = s.all(
            BookmarkRow::query()
                .filter(BookmarkRow::OWNER_ID.eq(owner))
                .filter(BookmarkRow::FOLDER_ID.eq(folder.id))
                .filter(BookmarkRow::ARCHIVED.eq(true)),
        )?;
        for bookmark in bookmarks {
            if bookmark.previous_folder_id == Some(folder.id) {
                s.edit(&bookmark.id, |b: &mut BookmarkRow| {
                    b.archived = false;
                    b.previous_folder_id = None;
                })?;
            }
        }
    }
    Ok(())
}

pub fn edit(s: &impl Changes, r: Edit) -> Result<()> {
    match r.operation {
        EditOperation::SaveSection { row } => {
            if s.get::<BoardSectionRow>(&(row.board_id, row.id))?.is_some() {
                let key = (row.board_id, row.id);
                s.edit(&key, |old: &mut BoardSectionRow| *old = row).map(drop)
            } else {
                s.insert(&row)
            }
        }
        EditOperation::SavePin { pin, tags } => {
            let key = (pin.board_id, pin.id);
            if s.get::<PinRow>(&key)?.is_some() {
                s.edit(&key, |old: &mut PinRow| *old = pin)?;
            } else {
                s.insert(&pin)?;
            }
            replace_pin_tags(s, key.0, key.1, &tags)
        }
        EditOperation::ArchivePin { board, pin, archived } => {
            if !archived {
                active_board(s, board)?;
            }
            s.edit(&(board, pin), |p: &mut PinRow| p.archived = archived).map(drop)
        }
        EditOperation::SaveFolder { row } => {
            if s.get::<BookmarkFolderRow>(&row.id)?.filter(|f: &BookmarkFolderRow| f.owner_id == row.owner_id).is_some() {
                let id = row.id;
                s.edit(&id, |old: &mut BookmarkFolderRow| *old = row).map(drop)
            } else {
                s.insert(&row)
            }
        }
        EditOperation::ArchiveFolder { id, archived, restore_parent } => {
            let user = s.user()?;
            let old = s.get::<BookmarkFolderRow>(&id)?.filter(|f: &BookmarkFolderRow| f.owner_id == user).ok_or_else(not_found)?;
            if archived {
                if old.archived {
                    return Ok(());
                }
                archive_folder_rows_local(s, id)
            } else if old.archived {
                restore_folder_tree(s, user, id, restore_parent.or(old.previous_parent_id))
            } else {
                Ok(())
            }
        }
        EditOperation::SaveBookmark { bookmark, tags } => {
            let id = bookmark.id;
            let owner = bookmark.owner_id;
            s.get::<BookmarkRow>(&id)?.filter(|b: &BookmarkRow| b.owner_id == owner).ok_or_else(not_found)?;
            s.edit(&id, |old: &mut BookmarkRow| *old = bookmark)?;
            replace_bookmark_tags(s, id, owner, &tags)
        }
        EditOperation::OrderBookmark { id, folder, place } => {
            let user = s.user()?;
            let old = s.get::<BookmarkRow>(&id)?.filter(|b: &BookmarkRow| b.owner_id == user).ok_or_else(not_found)?;
            if old.archived {
                return Err(invalid("Restore the bookmark before moving it."));
            }
            folder_destination(s, user, folder, None)?;
            s.edit(&id, |b: &mut BookmarkRow| {
                b.folder_id = folder;
                b.place = place;
            })
            .map(drop)
        }
        EditOperation::ArchiveBookmark { id, archived, restore_folder } => {
            let user = s.user()?;
            let old = s.get::<BookmarkRow>(&id)?.filter(|b: &BookmarkRow| b.owner_id == user).ok_or_else(not_found)?;
            if archived {
                if old.archived {
                    return Ok(());
                }
                s.edit(&id, |b: &mut BookmarkRow| {
                    b.previous_folder_id = old.folder_id;
                    b.archived = true;
                    b.deletion_origin = "normal".into();
                })
                .map(drop)
            } else if old.archived {
                let folder = restore_folder.or(old.previous_folder_id);
                folder_destination(s, user, folder, None)?;
                s.edit(&id, |b: &mut BookmarkRow| {
                    b.archived = false;
                    b.folder_id = folder;
                    b.previous_folder_id = None;
                })
                .map(drop)
            } else {
                Ok(())
            }
        }
    }
}
