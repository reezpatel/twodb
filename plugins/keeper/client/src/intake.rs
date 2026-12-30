//! Restart-safe, workspace-bound Share/deep-link drafts in the existing encrypted client vault.
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::io::Read;
use twodb_client::Workspace;
use twodb_contract::{Error, Id, Result, UserId, WorkspaceId};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Draft {
    pub id: String,
    pub workspace: WorkspaceId,
    pub user: UserId,
    pub url: String,
    pub title: String,
    pub note: String,
    pub destination: String,
    pub folder_id: Option<String>,
    pub board_id: Option<String>,
    pub section_id: Option<String>,
    pub created_at: i64,
}

fn key(id: &str) -> String {
    format!("keeper.intake.{id}")
}
fn private_key(id: &str) -> Result<String> {
    if id.len() > 100 || id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
        return Err(Error::new("keeper.invalid", "The draft id is invalid."));
    }
    Ok(format!("keeper-intake-{id}"))
}
fn bounded(input: &Json, name: &str, length: usize) -> Result<String> {
    let value = input[name].as_str().unwrap_or_default().trim().to_owned();
    if value.chars().count() > length {
        return Err(Error::new("keeper.limit", format!("The shared {name} is too long.")));
    }
    Ok(value)
}
fn optional(input: &Json, name: &str) -> Option<String> {
    input[name].as_str().map(str::trim).filter(|v| !v.is_empty()).map(ToOwned::to_owned)
}
fn decode(workspace: &Workspace, value: &Json) -> Result<(Draft, String)> {
    let id = optional(value, "stableId").unwrap_or_else(|| Id::<()>::new().to_string());
    if id.len() > 100 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
        return Err(Error::new("keeper.invalid", "The draft id is invalid."));
    }
    let destination = bounded(value, "destination", 20)?;
    if !destination.is_empty() && !["bookmark", "pin"].contains(&destination.as_str()) {
        return Err(Error::new("keeper.invalid", "Choose a bookmark or pin destination."));
    }
    let home = workspace.home();
    Ok((
        Draft {
            id: id.clone(),
            workspace: home.workspace,
            user: home.user,
            url: bounded(value, "url", 8192)?,
            title: bounded(value, "title", 1024)?,
            note: bounded(value, "note", 20000)?,
            destination,
            folder_id: optional(value, "folderId"),
            board_id: optional(value, "boardId"),
            section_id: optional(value, "sectionId"),
            created_at: std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64,
        },
        private_key(&id)?,
    ))
}

/// Stores one native private row. The idempotency row and payload commit in the same SQLCipher tx.
/// Duplicate calls never overwrite a user's edited draft. Replacing an existing draft requires
/// the same workspace/user binding, never a caller-selected workspace.
pub fn save(workspace: &Workspace, input: &Json) -> Result<String> {
    let (draft, private_key) = decode(workspace, input)?;
    let note_key = key(&draft.id);
    let bytes = serde_json::to_vec(&draft).map_err(Error::internal)?;
    let existing = workspace.read(|r| r.note(&note_key))?;
    if existing.is_some() {
        let original = workspace.read(|r| r.note(&note_key))?.unwrap_or_default();
        let original: Draft = serde_json::from_str(&original)
            .map_err(|_| Error::new("keeper.id_conflict", "The original shared draft cannot be verified. It has not been replaced."))?;
        // Delivery retries do not change the original capture time.
        let mut same = draft.clone();
        same.created_at = original.created_at;
        if original != same {
            return Err(Error::new(
                "keeper.id_conflict",
                "This shared draft id was already used for different content. Keep the original and choose a new id for this share.",
            ));
        }
        // Reading the encrypted payload proves the existing pending record is usable.
        pending(workspace)?;
        return Ok(draft.id);
    }
    workspace.private_transaction(&private_key, Some(&bytes), |tx| {
        tx.set_note(&note_key, Some(&serde_json::to_string(&draft).map_err(Error::internal)?))
    })?;
    Ok(draft.id)
}

pub fn pending(workspace: &Workspace) -> Result<Vec<Draft>> {
    let notes = workspace.notes("keeper.intake.")?;
    let mut out = Vec::new();
    for (name, value) in notes {
        if name.ends_with(".payload") {
            continue;
        }
        let draft: Draft =
            serde_json::from_str(&value).map_err(|_| Error::internal("A Keeper draft cannot be decoded. It has not been discarded."))?;
        if draft.workspace != workspace.home().workspace || draft.user != workspace.home().user {
            return Err(Error::new(
                "keeper.workspace_changed",
                "This draft belongs to another account or workspace. It has not been moved or synced.",
            ));
        }
        let file = workspace
            .read_private(&private_key(&draft.id)?)?
            .ok_or_else(|| Error::new("file.lost", "An encrypted shared draft is missing. It has not been discarded."))?;
        let mut content = String::new();
        let file = file;
        file.take(64 * 1024 + 1)
            .read_to_string(&mut content)
            .map_err(|_| Error::new("file.lost", "An encrypted shared draft cannot be read."))?;
        let stored: Draft = serde_json::from_str(&content)
            .map_err(|_| Error::new("file.lost", "An encrypted shared draft is damaged. It has not been discarded."))?;
        if stored != draft {
            return Err(Error::new("file.lost", "An encrypted shared draft does not match its durable record. It has not been discarded."));
        }
        out.push(draft);
    }
    out.sort_by_key(|d| (d.created_at, d.id.clone()));
    Ok(out)
}

pub fn discard(workspace: &Workspace, id: &str, confirmed: bool) -> Result<()> {
    if !confirmed {
        return Err(Error::new("keeper.confirm", "Confirm that this shared draft should be discarded."));
    }
    let private_key = private_key(id)?;
    workspace.private_transaction(&private_key, None, |tx| tx.set_note(&key(id), None))
}

pub fn confirm(workspace: &Workspace, id: Option<&str>) -> Result<()> {
    let Some(id) = id else { return Ok(()) };
    if !pending(workspace)?.iter().any(|draft| draft.id == id) {
        return Err(Error::new(
            "keeper.intake_missing",
            "This shared draft is missing or belongs to another workspace. The saved row was retained; no pending record was deleted.",
        ));
    }
    discard(workspace, id, true)
}

pub fn to_json(draft: &Draft) -> Json {
    serde_json::to_value(draft).unwrap_or(Json::Null)
}
