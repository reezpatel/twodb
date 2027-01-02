//! Native Android Share and consent-based screenshot intake.
//!
//! This is deliberately not a web contract. The Android host supplies bytes it received
//! from another app, and this client commits a pin and all of its encrypted attachments
//! together. No new public RPC or synced table is needed.
use crate::{Keeper, store::Edit};
use keeper_api::{AddPin, PinAttachmentRow, PinRow};
use keeper_core::store::Rows;
use serde::{Deserialize, Serialize};
use std::io::Read;
use twodb_contract::{Error, FileId, Id, Result, Row};

pub const MAX_FILES: usize = 20;
pub const MAX_FILE_SIZE: usize = 25 * 1024 * 1024;
pub const MAX_TEXT: usize = 20_000;
pub const MAX_URL: usize = 8_192;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SharedFile {
    pub name: String,
    pub kind: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SharedPin {
    /// Stable across a retried Android delivery. It is not caller-selected workspace data.
    pub id: String,
    pub title: String,
    pub url: String,
    pub note: String,
    pub board: Option<String>,
    pub section: Option<String>,
    pub files: Vec<SharedFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SavedShare {
    pub board: String,
    pub pin: String,
    pub attachments: usize,
}

fn text(value: &str, limit: usize, name: &str, trim: bool) -> Result<String> {
    let value = if trim { value.trim() } else { value };
    if value.chars().count() > limit {
        return Err(Error::new("keeper.limit", format!("The shared {name} is too long.")));
    }
    Ok(value.to_owned())
}
fn id(value: &str) -> Result<Id<PinRow>> {
    if value.len() > 100 || value.is_empty() || !value.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
        return Err(Error::new("keeper.invalid", "The native share id is invalid."));
    }
    Ok(Id::derived("keeper.native_share", value))
}
fn file_name(value: &str) -> Result<String> {
    let value = value.trim().replace(['/', '\\', ':'], "_");
    let value = value.trim_start_matches('.').trim();
    if value.is_empty() || value.chars().count() > 255 || value.chars().any(char::is_control) {
        return Err(Error::new("keeper.invalid", "The shared file name is invalid."));
    }
    Ok(value.to_owned())
}
fn mime(value: &str) -> Result<String> {
    let value = value.trim().to_ascii_lowercase();
    if value.len() > 200
        || !value.contains('/')
        || value == "*/*"
        || !value.chars().all(|c| c.is_ascii_alphanumeric() || "!#$&^_.+-/; =\"".contains(c))
    {
        return Err(Error::new("keeper.invalid", "The shared file type is invalid."));
    }
    Ok(if value == "*/*" { "application/octet-stream".into() } else { value })
}
fn read(input: impl Read) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    input.take(MAX_FILE_SIZE as u64 + 1).read_to_end(&mut bytes).map_err(Error::internal)?;
    if bytes.is_empty() || bytes.len() > MAX_FILE_SIZE {
        return Err(Error::new("keeper.limit", "Each shared file must contain 1 byte to 25 MiB."));
    }
    Ok(bytes)
}
fn title(share: &SharedPin) -> Result<String> {
    let title = text(&share.title, 1024, "title", true)?;
    if !title.is_empty() || share.files.is_empty() {
        return Ok(title);
    }
    Ok(if share.files.len() == 1 { file_name(&share.files[0].name)? } else { format!("{} shared files", share.files.len()) })
}

impl Keeper {
    /// Where a native Share or screenshot goes: the chosen default, the first active board,
    /// or a new private board on first use. No archived or cross-workspace destination is chosen.
    pub async fn native_destination(&self, requested: Option<Id<keeper_api::BoardRow>>) -> Result<Id<keeper_api::BoardRow>> {
        Ok(self.native_destination_with_name(requested).await?.0)
    }

    /// The destination and its display name for Android's background-share toast.
    pub async fn native_destination_with_name(&self, requested: Option<Id<keeper_api::BoardRow>>) -> Result<(Id<keeper_api::BoardRow>, String)> {
        let data = self.data().await?;
        let selected = data.preference.and_then(|p| p.default_board_id);
        let wanted = requested.or(selected);
        if let Some(board) = data
            .boards
            .iter()
            .find(|b| !b.summary.board.archived && Some(b.summary.board.id) == wanted)
            .or_else(|| requested.is_none().then(|| data.boards.iter().find(|b| !b.summary.board.archived)).flatten())
        {
            return Ok((board.summary.board.id, board.summary.board.name.clone()));
        }
        if requested.is_some() {
            return Err(Error::new("keeper.no_board", "Choose an active board in Keeper before sharing or taking a screenshot."));
        }
        let name = "Private".to_owned();
        Ok((self
            .create_board(keeper_api::CreateBoard {
                id: Id::new(),
                name: name.clone(),
                description: String::new(),
                icon: String::new(),
                kind: "private".into(),
                members: vec![],
            })
            .await?
            .board
            .id, name))
    }

    /// Creates a native share as one pin with all of its files in the same encrypted transaction.
    /// Repeating a delivery with the same id and identical content is a no-op, never a second pin.
    pub fn save_shared_pin(&self, share: SharedPin) -> Result<SavedShare> {
        if share.files.len() > MAX_FILES {
            return Err(Error::new("keeper.limit", "A share may contain at most 20 files."));
        }
        let pin_id = id(&share.id)?;
        let board = share
            .board
            .as_deref()
            .unwrap_or_default()
            .parse()
            .map_err(|_| Error::new("keeper.invalid", "The destination board is invalid."))?;
        let section = share
            .section
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(str::parse)
            .transpose()
            .map_err(|_| Error::new("keeper.invalid", "The destination section is invalid."))?;
        let title = title(&share)?;
        let url = text(&share.url, MAX_URL, "URL", true)?;
        let note = text(&share.note, MAX_TEXT, "note", false)?;
        if url.is_empty() && note.is_empty() && share.files.is_empty() {
            return Err(Error::new("keeper.invalid", "There is nothing to save."));
        }
        let mut files = Vec::with_capacity(share.files.len());
        for file in &share.files {
            let bytes = read(&file.bytes[..])?;
            files.push((file_name(&file.name)?, mime(&file.kind)?, bytes));
        }
        let workspace = self.workspace();
        if let Some(pin) = workspace.read(|rows| rows.get::<keeper_api::PinRow>(&(board, pin_id)))? {
            if pin.url != url || pin.title != title || pin.note != note || pin.section_id != section || pin.archived {
                return Err(Error::new("keeper.id_conflict", "This native share id was already used for different content."));
            }
            let attachments = workspace.read(|rows| {
                crate::store::Copy(rows)
                    .all(PinAttachmentRow::query().filter(PinAttachmentRow::BOARD_ID.eq(board)).filter(PinAttachmentRow::PIN_ID.eq(pin_id)))
            })?;
            if attachments.len() != files.len()
                || attachments
                    .iter()
                    .zip(&files)
                    .any(|(old, (name, kind, bytes))| old.name != *name || old.kind != *kind || old.size != bytes.len() as i64)
            {
                return Err(Error::new("keeper.id_conflict", "This native share id was already used for different files."));
            }
            return Ok(SavedShare { board: board.to_string(), pin: pin_id.to_string(), attachments: attachments.len() });
        }

        let mut pending = Vec::with_capacity(files.len());
        let at = keeper_core::now();
        for (name, kind, bytes) in files {
            let file = FileId::new();
            let new = match workspace.add_file_as(file, &bytes[..], &kind) {
                Ok(file) => file,
                Err(error) => {
                    for (_, file) in pending {
                        workspace.drop_file(file);
                    }
                    return Err(error);
                }
            };
            if new.size() != bytes.len() as u64 {
                workspace.drop_file(new);
                for (_, file) in pending {
                    workspace.drop_file(file);
                }
                return Err(Error::internal("The shared encrypted file has the wrong size."));
            }
            let row = PinAttachmentRow {
                id: Id::new(),
                board_id: board,
                pin_id,
                file,
                name,
                kind,
                size: bytes.len() as i64,
                added_by: workspace.home().user,
                created_at: at,
                place: format!("a{:02}", pending.len()),
            };
            pending.push((row, new));
        }
        let result = workspace.edit(|tx| {
            let edit = Edit(tx);
            if url.is_empty() {
                let projection = keeper_core::checks::Projection::pending();
                let pin = keeper_api::PinRow {
                    board_id: board,
                    id: pin_id,
                    kind: "note".into(),
                    url: String::new(),
                    title,
                    note,
                    section_id: section,
                    pinned_by: workspace.home().user,
                    created_at: at,
                    archived: false,
                    resolved_title: projection.resolved_title,
                    resolved_description: projection.resolved_description,
                    site_name: projection.site_name,
                    fetch_state: "unsupported".into(),
                    fetched_at: None,
                    has_favicon: false,
                    has_image: false,
                    health_state: "unchecked".into(),
                    health_at: None,
                    final_url: String::new(),
                };
                keeper_core::mutations::edit(
                    &Edit(tx),
                    keeper_api::Edit { operation: keeper_api::EditOperation::SavePin { pin, tags: vec![] } },
                )?;
            } else {
                keeper_core::mutations::add_pin(&edit, AddPin { board, id: pin_id, url, title, note, section, tags: vec![] })?;
            }
            for (row, file) in &pending {
                keeper_core::mutations::attach_pin_file(&edit, keeper_api::AttachPinFile { attachment: row.clone() })?;
                tx.send_file(file, row)?;
            }
            Ok(())
        });
        if let Err(error) = result {
            for (_, file) in pending {
                workspace.drop_file(file);
            }
            return Err(error);
        }
        Ok(SavedShare { board: board.to_string(), pin: pin_id.to_string(), attachments: pending.len() })
    }
}
