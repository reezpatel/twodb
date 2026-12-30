//! JSON projection for Flutter over the authoritative, encrypted twodb workspace.
use crate::Keeper;
use base64::{Engine, engine::general_purpose::STANDARD};
use keeper_api::*;
use keeper_core::mutations;
use serde_json::{Value as Json, json};
use std::{
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
#[cfg(not(any(target_os = "android", target_os = "macos")))]
use twodb_client::Secrets;
use twodb_contract::{Error, Id, Result, Row, UserId};

pub struct LocalOptions {
    pub root: PathBuf,
}
fn runtime() -> &'static tokio::runtime::Runtime {
    crate::service::runtime()
}
fn bad(message: impl Into<String>) -> Error {
    Error::new("bridge.invalid", message.into())
}
fn text(args: &Json, name: &str) -> Result<String> {
    args[name].as_str().map(str::trim).filter(|v| !v.is_empty()).map(ToOwned::to_owned).ok_or_else(|| bad(format!("Missing {name}")))
}
fn id<T>(args: &Json, name: &str) -> Result<Id<T>> {
    text(args, name)?.parse().map_err(|_| bad(format!("Invalid {name}")))
}
fn optional_id<T>(args: &Json, name: &str) -> Result<Option<Id<T>>> {
    match args.get(name) {
        None | Some(Json::Null) => Ok(None),
        Some(Json::String(value)) if value.is_empty() => Ok(None),
        Some(Json::String(value)) => Ok(Some(value.parse().map_err(|_| bad(format!("Invalid {name}")))?)),
        _ => Err(bad(format!("Invalid {name}"))),
    }
}
fn names(args: &Json) -> Vec<String> {
    args["tags"].as_array().into_iter().flatten().filter_map(Json::as_str).map(ToOwned::to_owned).collect()
}
fn changed(args: &Json) -> &Json {
    &args["changedFields"]
}
fn data(k: &Keeper) -> Result<KeeperData> {
    runtime().block_on(k.data())
}
fn edit(k: &Keeper, operation: EditOperation) -> Result<()> {
    runtime().block_on(k.edit(Edit { operation }))
}
fn json(value: impl serde::Serialize) -> Result<Json> {
    serde_json::to_value(value).map_err(Error::internal)
}

pub fn snapshot(k: &Keeper, _options: &LocalOptions) -> Result<Json> {
    let cache_bytes = crate::assets::size(k)?;
    let data = data(k)?;
    let w = k.workspace();
    let state = w.state();
    let home = w.home();
    let (name, members) = w.read(|r| Ok::<_, Error>((r.workspace()?.map(|w| w.0), r.members()?)))?;
    let workspace = name.unwrap_or_else(|| home.workspace.to_string());
    let connection = if state.last_sync.is_some() && state.problem.is_none() { "connected" } else { "offline" };
    let uploads = w.uploads()?.into_iter().filter(|upload| upload.at.table == PinAttachmentRow::info().full_name()).collect::<Vec<_>>();
    let delivery = if state.refused > 0 || state.files_failed > 0 {
        "refused"
    } else if state.unsent || state.files_waiting > 0 {
        "localPending"
    } else {
        "synced"
    };
    let summary = json!({ "connection": connection, "kind": "native", "server": home.server, "workspace": workspace, "lastSync": state.last_sync, "pendingCount": state.refused + u32::from(state.unsent) + state.files_waiting + state.files_failed, "cacheBytes": cache_bytes, "contractVersion": "keeper.v1", "message": state.problem.as_ref().map(|e| &e.message) });
    let boards: Vec<_> = data.boards.iter().map(|b| {
        let members: Vec<_> = b.summary.members.iter().map(|m| {
            let name = members.iter().find(|p| p.user == m.user_id).map(|p| p.name.clone()).unwrap_or_default();
            json!({ "id": m.user_id, "name": if name.is_empty() { "Workspace member".into() } else { name }, "owner": b.summary.board.owner_id == m.user_id, "self": m.user_id == home.user })
        }).collect();
        json!({ "id": b.summary.board.id, "name": b.summary.board.name, "description": b.summary.board.description, "color": color(&b.summary.board.color), "members": members, "archived": b.summary.board.archived, "deletedAt": b.summary.board.archived.then_some(b.summary.board.created_at) })
    }).collect();
    let sections: Vec<_> = data
        .boards
        .iter()
        .flat_map(|b| b.summary.sections.iter().filter(|s| !s.archived))
        .map(|s| json!({ "id": s.id, "boardId": s.board_id, "name": s.name, "position": s.place }))
        .collect();
    let pins: Vec<_> = data.boards.iter().flat_map(|b| b.items.iter().map(|pin| {
        let tags = b.pin_tags.iter().filter(|link| link.pin_id == pin.id).filter_map(|link| b.tags.iter().find(|tag| tag.id == link.tag_id)).map(|tag| tag.name.clone()).collect::<Vec<_>>();
        json!({ "id": pin.id, "boardId": pin.board_id, "sectionId": pin.section_id, "title": if pin.title.is_empty() { pin.resolved_title.clone() } else { pin.title.clone() }, "url": (pin.kind == "link").then_some(pin.url.clone()), "note": pin.note, "tags": tags, "createdAt": pin.created_at, "delivery": delivery, "metadata": metadata(&pin.fetch_state), "hasFavicon": pin.has_favicon, "hasImage": pin.has_image, "fetchedTitle": pin.resolved_title, "fetchedDescription": pin.resolved_description, "siteName": pin.site_name, "archived": pin.archived, "deletedAt": pin.archived.then_some(pin.created_at), "previousSectionId": pin.section_id })
    })).collect();
    let attachments: Vec<_> = data.boards.iter().flat_map(|board| board.attachments.iter()).map(|row| {
        let upload = uploads.iter().find(|upload| upload.at.key == [row.id.to_string()]);
        json!({ "id": row.id, "boardId": row.board_id, "pinId": row.pin_id, "name": row.name, "kind": row.kind, "size": row.size, "createdAt": row.created_at, "addedBy": row.added_by, "delivery": upload.map_or("synced", |_| "localPending"), "problem": upload.and_then(|upload| upload.error.as_ref().map(|error| &error.message)) })
    }).collect();
    let folders: Vec<_> = data.folders.iter().map(|f| json!({ "id": f.id, "name": f.name, "parentId": f.parent_id, "position": f.place, "archived": f.archived, "deletedAt": f.archived.then_some(f.created_at), "previousParentId": f.previous_parent_id })).collect();
    let bookmarks: Vec<_> = data.bookmarks.iter().map(|b| {
        let tags = data.links.iter().filter(|link| link.bookmark_id == b.id).filter_map(|link| data.tags.iter().find(|tag| tag.id == link.tag_id)).map(|tag| tag.name.clone()).collect::<Vec<_>>();
        json!({ "id": b.id, "folderId": b.folder_id, "title": if b.title.is_empty() { b.resolved_title.clone() } else { b.title.clone() }, "url": b.url, "note": b.note, "tags": tags, "source": b.source, "position": b.place, "delivery": delivery, "metadata": metadata(&b.fetch_state), "hasFavicon": b.has_favicon, "hasImage": b.has_image, "fetchedTitle": b.resolved_title, "fetchedDescription": b.resolved_description, "siteName": b.site_name, "archived": b.archived, "deletedAt": b.archived.then_some(b.created_at), "previousFolderId": b.previous_folder_id })
    }).collect();
    let profiles: Vec<_> = data.profiles.iter().map(|p| {
        let issues: Vec<_> = data.issues.iter().filter(|issue| issue.profile_id == p.id && issue.state == "open").map(|issue| json!({ "id": issue.id, "title": issue.kind, "message": issue.details, "conflict": issue.kind == "conflict", "chromeId": issue.chrome_id, "rowId": issue.row_id, "operationId": issue.operation_id })).collect();
        let roots = data.roots.iter().filter(|r| r.profile_id == p.id && r.enabled).map(|r| r.root_path.clone()).collect::<Vec<_>>();
        json!({ "id": p.id, "name": p.name, "paired": p.revoked_at.is_none(), "roots": roots, "trackedNodes": data.nodes.iter().filter(|node| node.profile_id == p.id && node.present).count(), "lastSync": p.last_seen_at, "pending": issues.len(), "issues": issues, "lastError": Json::Null })
    }).collect();
    let mut pending = if state.unsent {
        vec![
            json!({ "id": "workspace-outbox", "title": "Local changes waiting to sync", "kind": "edit", "createdAt": state.last_sync.unwrap_or_else(now), "attempts": 0, "error": state.problem.as_ref().map(|e| &e.message), "workspaceBound": true }),
        ]
    } else {
        vec![]
    };
    for refused in w.refused()? {
        pending.push(json!({ "id": format!("refused-{}", refused.id), "title": format!("An edit to {} was refused", refused.at.table.trim_start_matches("keeper__").replace('_', " ")), "kind": "edit", "createdAt": refused.time, "attempts": 1, "error": refused.message, "workspaceBound": true }));
    }
    for draft in crate::intake::pending(w)? {
        pending.push(json!({ "id": format!("draft-{}", draft.id), "title": if draft.title.is_empty() { "Shared link awaiting confirmation" } else { &draft.title }, "kind": "shareDraft", "createdAt": draft.created_at, "attempts": 0, "error": Json::Null, "workspaceBound": true, "draft": crate::intake::to_json(&draft) }));
    }
    Ok(
        json!({ "summary": summary, "boards": boards, "sections": sections, "pins": pins, "attachments": attachments, "folders": folders, "bookmarks": bookmarks, "profiles": profiles, "pending": pending }),
    )
}
fn color(value: &str) -> i64 {
    i64::from_str_radix(value.strip_prefix('#').unwrap_or("526f61"), 16).unwrap_or(0x526f61)
}
fn metadata(value: &str) -> &str {
    match value {
        "ready" => "ready",
        "failed" | "unsupported" => "failed",
        "pending" | "fetching" | "stale" => "pending",
        _ => "unknown",
    }
}

pub fn search(k: &Keeper, args: &Json) -> Result<Json> {
    let page = args["page"].as_u64().unwrap_or(0);
    let scope = match args["scope"].as_str().unwrap_or("all") {
        "bookmarks" => "bookmarks",
        "boards" => "pins",
        _ => "all",
    };
    let result = runtime().block_on(k.search(Search {
        text: args["query"].as_str().unwrap_or_default().into(),
        scope: scope.into(),
        board: optional_id(args, "boardId")?,
        after: Some((page * 100).to_string()),
        count: 100,
    }))?;
    let data = data(k)?;
    let folder = optional_id(args, "folderId")?;
    let tag = args["tag"].as_str().map(str::trim).filter(|tag| !tag.is_empty()).map(str::to_lowercase);
    let in_folder = |candidate: Option<Id<BookmarkFolderRow>>| -> Result<bool> {
        let Some(root) = folder else { return Ok(true) };
        let mut candidate = candidate;
        let mut seen = std::collections::BTreeSet::new();
        while let Some(current) = candidate {
            if current == root {
                return Ok(true);
            }
            if !seen.insert(current) {
                return Ok(false);
            }
            candidate = data.folders.iter().find(|row| row.id == current).and_then(|row| row.parent_id);
        }
        Ok(false)
    };
    let mut out = vec![];
    for row in result.results {
        match row {
            SearchResult::Bookmark(b) => {
                let tags = data
                    .links
                    .iter()
                    .filter(|link| link.bookmark_id == b.id)
                    .filter_map(|link| data.tags.iter().find(|tag| tag.id == link.tag_id))
                    .map(|tag| tag.name.clone())
                    .collect::<Vec<_>>();
                if in_folder(b.folder_id)? && tag.as_ref().is_none_or(|wanted| tags.iter().any(|tag| tag.to_lowercase() == *wanted)) {
                    out.push(json!({ "id": b.id, "title": if b.title.is_empty() { b.resolved_title } else { b.title }, "subtitle": b.url, "kind": "bookmarks", "containerId": b.folder_id, "url": b.url, "tags": tags }));
                }
            }
            SearchResult::Pin(info) => {
                let tags = info
                    .tags
                    .into_iter()
                    .filter_map(|id| data.boards.iter().flat_map(|b| &b.tags).find(|tag| tag.id == id).map(|tag| tag.name.clone()))
                    .collect::<Vec<_>>();
                if tag.as_ref().is_none_or(|wanted| tags.iter().any(|tag| tag.to_lowercase() == *wanted)) {
                    out.push(json!({ "id": info.pin.id, "title": if info.pin.title.is_empty() { info.pin.resolved_title } else { info.pin.title }, "subtitle": info.board_name, "kind": "boards", "containerId": info.pin.board_id, "url": (info.pin.kind == "link").then_some(info.pin.url), "tags": tags }));
                }
            }
        }
    }
    json(out)
}

pub fn add_attachment(k: &Keeper, args: &Json) -> Result<Json> {
    let board = id(args, "boardId")?;
    let pin = id(args, "pinId")?;
    let attachment_id = id(args, "id")?;
    let path = PathBuf::from(text(args, "path")?);
    let size = std::fs::metadata(&path).map_err(|_| Error::new("file.unreadable", "This attachment cannot be read."))?.len();
    if size < 1 || size > 25 * 1024 * 1024 {
        return Err(keeper_core::invalid("An attachment must contain 1 byte to 25 MiB."));
    }
    let data = data(k)?;
    let board_data = data.boards.iter().find(|row| row.summary.board.id == board).ok_or_else(keeper_core::not_found)?;
    if board_data.summary.board.archived || !board_data.items.iter().any(|row| row.id == pin && !row.archived) {
        return Err(keeper_core::not_found());
    }
    let file = std::fs::File::open(&path).map_err(|_| Error::new("file.unreadable", "This attachment cannot be read."))?;
    let row = PinAttachmentRow {
        board_id: board,
        pin_id: pin,
        id: attachment_id,
        file: twodb_contract::FileId::new(),
        name: text(args, "name")?,
        kind: args["kind"].as_str().unwrap_or("application/octet-stream").into(),
        size: size as i64,
        added_by: k.workspace().home().user,
        created_at: now(),
        place: mutations::next_place(&board_data.attachments.iter().filter(|row| row.pin_id == pin).cloned().collect::<Vec<_>>(), |row| {
            &row.place
        }),
    };
    let id = k.attach_pin_file(AttachPinFile { attachment: row.clone() }, file)?.id;
    Ok(json!(id))
}

pub fn read_attachment(k: &Keeper, args: &Json) -> Result<Json> {
    let board = id(args, "boardId")?;
    let pin = id(args, "pinId")?;
    let id = id(args, "id")?;
    let data = data(k)?;
    let row = data
        .boards
        .iter()
        .find(|row| row.summary.board.id == board)
        .and_then(|row| row.attachments.iter().find(|row| row.pin_id == pin && row.id == id))
        .cloned()
        .ok_or_else(keeper_core::not_found)?;
    let bytes = runtime().block_on(k.read_pin_attachment(row))?;
    Ok(json!({ "data": STANDARD.encode(&bytes), "bytes": bytes.len() }))
}

pub fn remove_attachment(k: &Keeper, args: &Json) -> Result<Json> {
    k.remove_pin_attachment(RemovePinAttachment { board: id(args, "boardId")?, pin: id(args, "pinId")?, attachment: id(args, "id")? })?;
    Ok(Json::Null)
}

pub fn create_board(k: &Keeper, args: &Json) -> Result<Json> {
    let id = Id::new();
    runtime().block_on(k.create_board(CreateBoard {
        id,
        description: args["description"].as_str().unwrap_or_default().into(),
        name: text(args, "name")?,
        kind: "private".into(),
        members: vec![],
    }))?;
    Ok(json!(id))
}
pub fn save_board(k: &Keeper, args: &Json) -> Result<Json> {
    let id = id(args, "id")?;
    let data = data(k)?;
    let board = find_board(&data, id)?;
    let changed = changed(args);
    runtime().block_on(k.save_board(SaveBoard {
        id,
        values: BoardValues {
            description: changed["description"].as_str().map(ToOwned::to_owned).unwrap_or_else(|| board.board.description.clone()),
            name: changed["name"].as_str().unwrap_or(&board.board.name).into(),
            icon: board.board.icon,
            color: changed["color"].as_i64().map(|n| format!("#{n:06x}")).unwrap_or(board.board.color),
            place: board.board.place,
            archived: board.board.archived,
        },
    }))?;
    Ok(Json::Null)
}
pub fn change_members(k: &Keeper, args: &Json) -> Result<Json> {
    let add = args["add"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Json::as_str)
        .map(|v| v.parse().map_err(|_| bad("Invalid member id")))
        .collect::<Result<Vec<UserId>>>()?;
    let remove = args["remove"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Json::as_str)
        .map(|v| v.parse().map_err(|_| bad("Invalid member id")))
        .collect::<Result<Vec<UserId>>>()?;
    Ok(json!(runtime().block_on(k.change_members(ChangeBoardMembers { board: id(args, "boardId")?, add, remove }))?))
}
pub fn transfer_ownership(k: &Keeper, args: &Json) -> Result<Json> {
    let board = id(args, "boardId")?;
    let current = find_board(&data(k)?, board)?;
    Ok(json!(runtime().block_on(k.transfer_board(TransferBoard {
        board,
        expected_owner: current.board.owner_id,
        to: id(args, "memberId")?,
        remove_old_owner: false
    }))?))
}
pub fn archive_board(k: &Keeper, args: &Json) -> Result<Json> {
    let id = id(args, "id")?;
    let board = find_board(&data(k)?, id)?;
    runtime().block_on(k.save_board(SaveBoard {
        id,
        values: BoardValues {
            archived: args["archived"].as_bool().unwrap_or(true),
            description: board.board.description.clone(),
            name: board.board.name,
            icon: board.board.icon,
            color: board.board.color,
            place: board.board.place,
        },
    }))?;
    Ok(Json::Null)
}
pub fn create_section(k: &Keeper, args: &Json) -> Result<Json> {
    let board = id(args, "boardId")?;
    let data = data(k)?;
    let current = find_board(&data, board)?;
    let id = Id::new();
    let place = mutations::next_place(&current.sections, |s| &s.place);
    edit(
        k,
        EditOperation::SaveSection { row: BoardSectionRow { board_id: board, id, name: text(args, "name")?, place, archived: false } },
    )?;
    Ok(json!(id))
}
pub fn create_pin(k: &Keeper, args: &Json) -> Result<Json> {
    let board = id(args, "boardId")?;
    let id = args["id"].as_str().and_then(|v| v.parse().ok()).unwrap_or_else(Id::new);
    let url = text(args, "url")?;
    let title = args["title"].as_str().unwrap_or_default().into();
    let section = optional_id(args, "sectionId")?;
    if args["destination"].as_str() == Some("pin") && url.is_empty() {
        let pin = PinRow {
            board_id: board,
            id,
            kind: "note".into(),
            url: String::new(),
            title,
            note: args["note"].as_str().unwrap_or_default().into(),
            section_id: section,
            pinned_by: k.workspace().home().user,
            created_at: now(),
            archived: false,
            resolved_title: String::new(),
            resolved_description: String::new(),
            site_name: String::new(),
            fetch_state: "unsupported".into(),
            fetched_at: None,
            has_favicon: false,
            has_image: false,
            health_state: "unchecked".into(),
            health_at: None,
            final_url: String::new(),
        };
        edit(k, EditOperation::SavePin { pin, tags: names(args) })?;
    } else {
        runtime().block_on(k.add_pin(AddPin {
            board,
            id,
            url,
            title,
            note: args["note"].as_str().unwrap_or_default().into(),
            section: optional_id(args, "sectionId")?,
            tags: names(args),
        }))?;
    }
    crate::intake::confirm(k.workspace(), args["draftId"].as_str())?;
    Ok(json!(id))
}
pub fn save_pin(k: &Keeper, args: &Json) -> Result<Json> {
    let id = id(args, "id")?;
    let data = data(k)?;
    let (board, mut pin) = data
        .boards
        .iter()
        .flat_map(|b| b.items.iter().map(|p| (b.summary.board.id, p.clone())))
        .find(|(_, p)| p.id == id)
        .ok_or_else(keeper_core::not_found)?;
    let c = changed(args);
    if let Some(v) = c["title"].as_str() {
        pin.title = v.into();
    }
    if c.get("url").is_some() {
        pin.url = c["url"].as_str().unwrap_or_default().into();
    }
    if let Some(v) = c["note"].as_str() {
        pin.note = v.into();
    }
    let tags = c["tags"].as_array().map(|_| names(c)).unwrap_or_else(|| {
        data.boards
            .iter()
            .find(|b| b.summary.board.id == board)
            .map(|b| {
                b.pin_tags
                    .iter()
                    .filter(|l| l.pin_id == id)
                    .filter_map(|l| b.tags.iter().find(|t| t.id == l.tag_id).map(|t| t.name.clone()))
                    .collect()
            })
            .unwrap_or_default()
    });
    edit(k, EditOperation::SavePin { pin, tags })?;
    Ok(Json::Null)
}
pub fn move_pin(k: &Keeper, args: &Json) -> Result<Json> {
    let board = id(args, "boardId")?;
    let pin = id(args, "pinId")?;
    let section = optional_id(args, "sectionId")?;
    let data = data(k)?;
    let current = data.boards.iter().find(|b| b.summary.board.id == board).ok_or_else(keeper_core::not_found)?;
    let mut row = current.items.iter().find(|p| p.id == pin).cloned().ok_or_else(keeper_core::not_found)?;
    row.section_id = section;
    let tags = current
        .pin_tags
        .iter()
        .filter(|link| link.pin_id == pin)
        .filter_map(|link| current.tags.iter().find(|tag| tag.id == link.tag_id).map(|tag| tag.name.clone()))
        .collect();
    edit(k, EditOperation::SavePin { pin: row, tags })?;
    Ok(Json::Null)
}
pub fn move_or_copy_pin(k: &Keeper, args: &Json) -> Result<Json> {
    let source = args["sourceKey"].as_array().ok_or_else(|| bad("Missing sourceKey"))?;
    if source.len() != 2 {
        return Err(bad("Invalid sourceKey"));
    }
    let source_board: Id<BoardRow> = source[0].as_str().unwrap_or_default().parse().map_err(|_| bad("Invalid source board"))?;
    let source_pin: Id<PinRow> = source[1].as_str().unwrap_or_default().parse().map_err(|_| bad("Invalid source pin"))?;
    let destination_board = id(args, "destinationBoard")?;
    let destination_pin = Id::new();
    let section = optional_id(args, "sectionId")?;
    Ok(json!(
        runtime()
            .block_on(k.move_pin(MovePin {
                source_board,
                source_pin,
                destination_board,
                destination_pin,
                section,
                r#move: args["move"].as_bool().unwrap_or(false)
            }))?
            .id
    ))
}
pub fn archive_pin(k: &Keeper, args: &Json) -> Result<Json> {
    let key = args["key"].as_array().ok_or_else(|| bad("Missing pin key"))?;
    if key.len() != 2 {
        return Err(bad("Invalid pin key"));
    }
    edit(
        k,
        EditOperation::ArchivePin {
            board: key[0].as_str().unwrap_or_default().parse().map_err(|_| bad("Invalid board"))?,
            pin: key[1].as_str().unwrap_or_default().parse().map_err(|_| bad("Invalid pin"))?,
            archived: args["archived"].as_bool().unwrap_or(true),
        },
    )?;
    Ok(Json::Null)
}
pub fn create_folder(k: &Keeper, args: &Json) -> Result<Json> {
    let id = Id::new();
    let parent = optional_id(args, "parentId")?;
    let data = data(k)?;
    let rows = data.folders.iter().filter(|f| f.parent_id == parent).cloned().collect::<Vec<_>>();
    edit(
        k,
        EditOperation::SaveFolder {
            row: BookmarkFolderRow {
                id,
                owner_id: k.workspace().home().user,
                parent_id: parent,
                name: text(args, "name")?,
                place: mutations::next_place(&rows, |f| &f.place),
                source: "manual".into(),
                created_at: now(),
                archived: false,
                previous_parent_id: None,
                deletion_origin: "normal".into(),
            },
        },
    )?;
    Ok(json!(id))
}
pub fn move_folder(k: &Keeper, args: &Json) -> Result<Json> {
    let id = id(args, "id")?;
    let row = data(k)?.folders.into_iter().find(|f| f.id == id).ok_or_else(keeper_core::not_found)?;
    edit(k, EditOperation::SaveFolder { row: BookmarkFolderRow { parent_id: optional_id(args, "newParent")?, ..row } })?;
    Ok(Json::Null)
}
pub fn create_bookmark(k: &Keeper, args: &Json) -> Result<Json> {
    let id = args["id"].as_str().and_then(|v| v.parse().ok()).unwrap_or_else(Id::new);
    runtime().block_on(k.add_bookmark(AddBookmark {
        id,
        folder: optional_id(args, "folderId")?,
        url: text(args, "url")?,
        title: args["title"].as_str().unwrap_or_default().into(),
        note: args["note"].as_str().unwrap_or_default().into(),
        tags: names(args),
    }))?;
    crate::intake::confirm(k.workspace(), args["draftId"].as_str())?;
    Ok(json!(id))
}
pub fn save_bookmark(k: &Keeper, args: &Json) -> Result<Json> {
    let id = id(args, "id")?;
    let data = data(k)?;
    let mut bookmark = data.bookmarks.iter().find(|b| b.id == id).cloned().ok_or_else(keeper_core::not_found)?;
    let c = changed(args);
    if let Some(v) = c["title"].as_str() {
        bookmark.title = v.into();
    }
    if let Some(v) = c["url"].as_str() {
        bookmark.url = v.into();
    }
    if let Some(v) = c["note"].as_str() {
        bookmark.note = v.into();
    }
    if c.get("folderId").is_some() {
        bookmark.folder_id = optional_id(c, "folderId")?;
    }
    let tags = c["tags"].as_array().map(|_| names(c)).unwrap_or_else(|| {
        data.links
            .iter()
            .filter(|l| l.bookmark_id == id)
            .filter_map(|l| data.tags.iter().find(|t| t.id == l.tag_id).map(|t| t.name.clone()))
            .collect()
    });
    edit(k, EditOperation::SaveBookmark { bookmark, tags })?;
    Ok(Json::Null)
}
pub fn move_bookmark(k: &Keeper, args: &Json) -> Result<Json> {
    let id = id(args, "id")?;
    let folder = optional_id(args, "folderId")?;
    let data = data(k)?;
    let mut others: Vec<_> = data.bookmarks.iter().filter(|b| b.id != id && b.folder_id == folder && !b.archived).collect();
    others.sort_by(|a, b| a.place.cmp(&b.place).then_with(|| a.id.cmp(&b.id)));
    let at = (args["place"]["position"].as_i64().unwrap_or(i64::MAX).max(0) as usize).min(others.len());
    let place =
        twodb_order::between(others.get(at.wrapping_sub(1)).filter(|_| at > 0).map(|p| &*p.place), others.get(at).map(|p| &*p.place))
            .ok_or_else(|| keeper_core::invalid("The list needs to be compacted before reordering."))?;
    edit(k, EditOperation::OrderBookmark { id, folder, place })?;
    Ok(Json::Null)
}
pub fn archive_bookmark(k: &Keeper, args: &Json) -> Result<Json> {
    edit(
        k,
        EditOperation::ArchiveBookmark { id: id(args, "id")?, archived: args["archived"].as_bool().unwrap_or(true), restore_folder: None },
    )?;
    Ok(Json::Null)
}
pub fn archive_folder(k: &Keeper, args: &Json) -> Result<Json> {
    edit(
        k,
        EditOperation::ArchiveFolder { id: id(args, "id")?, archived: args["archived"].as_bool().unwrap_or(true), restore_parent: None },
    )?;
    Ok(Json::Null)
}
pub fn archive(k: &Keeper, method: &str, args: &Json) -> Result<Json> {
    if method == "deleteBookmark" {
        archive_bookmark(k, &json!({ "id": args["id"], "archived": true }))
    } else {
        archive_pin(k, &json!({ "key": args["key"], "archived": true }))
    }
}
pub fn restore(k: &Keeper, args: &Json) -> Result<Json> {
    match args["kind"].as_str().unwrap_or_default() {
        "bookmark" => edit(
            k,
            EditOperation::ArchiveBookmark { id: id(args, "id")?, archived: false, restore_folder: optional_id(args, "destinationId")? },
        ),
        "folder" => edit(
            k,
            EditOperation::ArchiveFolder { id: id(args, "id")?, archived: false, restore_parent: optional_id(args, "destinationId")? },
        ),
        "pin" => edit(k, EditOperation::ArchivePin { board: id(args, "destinationId")?, pin: id(args, "id")?, archived: false }),
        "board" => archive_board(k, &json!({ "id": args["id"], "archived": false })).map(drop),
        _ => Err(bad("Unknown recovery kind")),
    }?;
    Ok(Json::Null)
}
pub fn retry_browser(k: &Keeper, args: &Json) -> Result<Json> {
    if args["full"].as_bool() == Some(true) {
        return Err(Error::new(
            "keeper.online_required",
            "Start full reconciliation in the Chrome extension so it can supply a complete selected-root snapshot.",
        ));
    }
    Ok(json!(runtime().block_on(k.resolve_browser_issue(ResolveBrowserIssue { id: id(args, "profileId")?, choice: "retry".into() }))?))
}
pub fn refresh(k: &Keeper, args: &Json) -> Result<Json> {
    let target = text(args, "target")?;
    let data = data(k)?;
    let target = if let Some(b) = data.bookmarks.iter().find(|b| b.id.to_string() == target) {
        LinkTarget::Bookmark { id: b.id }
    } else if let Some(p) = data.boards.iter().flat_map(|b| &b.items).find(|p| p.id.to_string() == target) {
        LinkTarget::Pin { board: p.board_id, id: p.id }
    } else {
        return Err(keeper_core::not_found());
    };
    Ok(json!(runtime().block_on(k.refresh_link(RefreshLink { target }))?))
}
fn find_board(data: &KeeperData, id: Id<BoardRow>) -> Result<BoardSummary> {
    data.boards.iter().find(|b| b.summary.board.id == id).map(|b| b.summary.clone()).ok_or_else(keeper_core::not_found)
}
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

#[cfg(not(any(target_os = "android", target_os = "macos")))]
/// Local-only secret provider for host integration tests; mobile uses Keystore/Keychain.
pub struct FileSecrets {
    folder: PathBuf,
}
#[cfg(not(any(target_os = "android", target_os = "macos")))]
impl FileSecrets {
    pub fn new(folder: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&folder).map_err(Error::internal)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o700)).map_err(Error::internal)?;
        }
        Ok(Self { folder })
    }
    fn path(&self, name: &str) -> Result<PathBuf> {
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) {
            return Err(bad("Invalid secret name"));
        }
        Ok(self.folder.join(name))
    }
}
#[cfg(not(any(target_os = "android", target_os = "macos")))]
impl Secrets for FileSecrets {
    fn get(&self, name: &str) -> Result<Option<String>> {
        match std::fs::read_to_string(self.path(name)?) {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(Error::internal(e)),
        }
    }
    fn set(&self, name: &str, value: &str) -> Result<()> {
        let path = self.path(name)?;
        std::fs::write(&path, value).map_err(Error::internal)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600)).map_err(Error::internal)?;
        }
        Ok(())
    }
    fn delete(&self, name: &str) -> Result<()> {
        match std::fs::remove_file(self.path(name)?) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(Error::internal(e)),
        }
    }
}
