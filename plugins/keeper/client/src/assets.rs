//! Offline image bytes, authorized by Keeper's server-side asset endpoint.
use crate::{Keeper, service::runtime};
use base64::{Engine, engine::general_purpose::STANDARD};
use keeper_api::{AssetUrl, LinkTarget};
use serde_json::{Value as Json, json};
use sha2::{Digest, Sha256};
use std::io::Read;
use twodb_contract::{Error, Id, Result};

const MAX_IMAGE: usize = 8 * 1024 * 1024;

fn key(id: &str, kind: &str) -> String {
    format!("keeper.asset.{id}.{kind}")
}
fn private(id: &str) -> String {
    format!("keeper-asset-{id}")
}
fn target(k: &Keeper, target: &str) -> Result<LinkTarget> {
    let data = runtime().block_on(k.data())?;
    if let Some(row) = data.bookmarks.iter().find(|b| b.id.to_string() == target) {
        return Ok(LinkTarget::Bookmark { id: row.id });
    }
    if let Some(pin) = data.boards.iter().flat_map(|b| b.items.iter()).find(|p| p.id.to_string() == target) {
        return Ok(LinkTarget::Pin { board: pin.board_id, id: pin.id });
    }
    Err(Error::new("keeper.not_found", "This bookmark or pin is not visible."))
}

pub fn local(k: &Keeper, target: &str, kind: &str) -> Result<Json> {
    if !["favicon", "og_image"].contains(&kind) {
        return Err(Error::new("keeper.invalid", "Choose a favicon or Open Graph image."));
    }
    let w = k.workspace();
    let identity = w.read(|r| r.note(&key(target, kind)))?;
    let Some(identity) = identity else { return Ok(Json::Null) };
    let info: Json = serde_json::from_str(&identity).map_err(Error::internal)?;
    let id = info["id"].as_str().ok_or_else(|| Error::internal("The asset cache identity is missing."))?;
    let Some(mut file) = w.read_private(&private(id))? else { return Ok(Json::Null) };
    if file.size() as usize > MAX_IMAGE {
        return Err(Error::new("file.lost", "The cached image exceeds the size limit."));
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(|_| Error::new("file.lost", "The cached image is damaged."))?;
    let actual = format!("{:x}", Sha256::digest(&bytes));
    if Some(actual.as_str()) != info["sha256"].as_str() {
        return Err(Error::new("file.lost", "The cached image did not pass its integrity check."));
    }
    let content_type = info["kind"].as_str().unwrap_or_default();
    if !["image/png", "image/jpeg", "image/webp", "image/gif", "image/x-icon", "image/vnd.microsoft.icon"].contains(&content_type) {
        return Err(Error::new("keeper.unsupported_image", "The cached asset is not an inert supported image."));
    }
    Ok(json!({ "data": STANDARD.encode(&bytes), "kind": content_type, "bytes": bytes.len(), "cached": true }))
}

pub fn fetch(k: &Keeper, target: &str, kind: &str) -> Result<Json> {
    let target_id = self::target(k, target)?;
    let link = runtime().block_on(k.asset_url(AssetUrl { target: target_id, kind: kind.into() }))?;
    let id = Id::<()>::derived("keeper.local_asset", &link.content_hash).to_string();
    let key = key(target, kind);
    let w = k.workspace();
    if let Some(old) = w.read(|r| r.note(&key))? {
        let old: Json = serde_json::from_str(&old).map_err(Error::internal)?;
        if old["hash"].as_str() == Some(link.content_hash.as_str()) {
            return local(k, target, kind);
        }
    }
    let (bytes, mime) = runtime().block_on(w.asset_bytes(&link.url, MAX_IMAGE))?;
    let mime = mime.split(';').next().unwrap_or_default().trim().to_lowercase();
    if !["image/png", "image/jpeg", "image/webp", "image/gif", "image/x-icon", "image/vnd.microsoft.icon"].contains(&mime.as_str()) {
        return Err(Error::new("keeper.unsupported_image", "Keeper only caches inert PNG, JPEG, WebP, GIF, and icon images."));
    }
    let hash = format!("{:x}", Sha256::digest(&bytes));
    let old =
        w.read(|r| r.note(&key))?.and_then(|v| serde_json::from_str::<Json>(&v).ok()).and_then(|v| v["id"].as_str().map(ToOwned::to_owned));
    let identity = json!({ "id": id, "hash": link.content_hash, "sha256": hash, "kind": mime });
    w.private_transaction(&private(&id), Some(&bytes), |tx| {
        tx.set_note(&key, Some(&serde_json::to_string(&identity).map_err(Error::internal)?))
    })?;
    if let Some(old) = old.filter(|old| *old != id) {
        let _ = w.delete_private(&private(&old));
    }
    local(k, target, kind)
}

pub fn size(k: &Keeper) -> Result<u64> {
    let mut total = k.workspace().download_cache_bytes()?;
    for (_, value) in k.workspace().notes("keeper.asset.")? {
        let info: Json = serde_json::from_str(&value).map_err(Error::internal)?;
        if let Some(id) = info["id"].as_str()
            && let Some(file) = k.workspace().read_private(&private(id))?
        {
            total = total.saturating_add(file.size());
        }
    }
    Ok(total)
}

pub fn clear(k: &Keeper) -> Result<u64> {
    let w = k.workspace();
    let notes = w.notes("keeper.asset.")?;
    for (_, value) in &notes {
        if let Ok(info) = serde_json::from_str::<Json>(value)
            && let Some(id) = info["id"].as_str()
        {
            w.delete_private(&private(id))?;
        }
    }
    w.edit(|tx| {
        for (name, _) in &notes {
            tx.set_note(name, None)?;
        }
        Ok::<(), Error>(())
    })?;
    w.clear_download_cache()?;
    Ok(0)
}
