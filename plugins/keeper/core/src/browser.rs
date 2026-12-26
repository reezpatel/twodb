//! Stable content identity and bounded validation for Chrome batches.
use crate::{bounded, invalid, one_of, url};
use keeper_api::{BrowserLocalChange, BrowserNodeValue};
use sha2::{Digest, Sha256};
use twodb_contract::Result;

pub const MAX_BATCH: usize = 200;
pub const MAX_REMOTE_PAGE: usize = 100;

pub fn node_hash(node: &BrowserNodeValue) -> Result<String> {
    node_value(node)?;
    let mut hasher = Sha256::new();
    hasher.update(b"keeper.browser.v1\0");
    for part in
        [&node.kind, &node.chrome_id, node.parent_chrome_id.as_deref().unwrap_or(""), &node.title, node.url.as_deref().unwrap_or("")]
    {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part.as_bytes());
    }
    hasher.update(node.position.to_be_bytes());
    hasher.update([node.present as u8]);
    Ok(format!("{:x}", hasher.finalize()))
}

pub fn node_value(node: &BrowserNodeValue) -> Result<()> {
    one_of(&node.kind, &["folder", "bookmark"], "The browser node kind")?;
    crate::line(&node.chrome_id, 256, "The Chrome node id")?;
    bounded(&node.title, 2048, "The browser node title")?;
    if node.position < 0 {
        return Err(invalid("The browser position cannot be negative."));
    }
    match node.kind.as_str() {
        "bookmark" => url::normalize(node.url.as_deref().ok_or_else(|| invalid("A browser bookmark needs a URL."))?).map(drop),
        _ if node.url.as_deref().is_some_and(|u| !u.is_empty()) => Err(invalid("A browser folder cannot have a URL.")),
        _ => Ok(()),
    }
}

pub fn batch(changes: &[BrowserLocalChange]) -> Result<()> {
    if changes.len() > MAX_BATCH {
        return Err(crate::error("keeper.limit", "Send at most 200 browser operations in one batch."));
    }
    let mut ids = std::collections::BTreeSet::new();
    for change in changes {
        if change.chunk.is_some() {
            if change.operation != "snapshot" || change.node.is_some() || change.chrome_id.is_none() {
                return Err(invalid("A resumable snapshot needs its chunk and root id."));
            }
            continue;
        }
        if change.operation == "snapshot" && change.node.is_none() {
            return Err(invalid("A snapshot operation needs its node or chunk."));
        }
        if !ids.insert(&change.operation_id) {
            return Err(invalid("Operation ids must be unique within a batch."));
        }
        one_of(&change.operation, &["create", "update", "move", "remove", "restore", "snapshot"], "The browser operation")?;
        if change.descendants.len() > 10_000 {
            return Err(crate::error("keeper.limit", "A subtree manifest is too large; run a full reconciliation."));
        }
        if let Some(node) = &change.node {
            node_value(node)?;
        }
        if change.operation != "snapshot" && change.node.is_none() && change.chrome_id.is_none() {
            return Err(invalid("A browser operation needs a node or Chrome id."));
        }
    }
    Ok(())
}

pub fn request_hash(
    batch_id: &str,
    after_revision: i64,
    generation: Option<&str>,
    activation: bool,
    changes: &[BrowserLocalChange],
) -> Result<String> {
    #[derive(serde::Serialize)]
    struct Request<'a> {
        batch_id: &'a str,
        after_revision: i64,
        generation: Option<&'a str>,
        activation: bool,
        changes: &'a [BrowserLocalChange],
    }
    let bytes = serde_json::to_vec(&Request { batch_id, after_revision, generation, activation, changes })
        .map_err(twodb_contract::Error::internal)?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn node() -> BrowserNodeValue {
        BrowserNodeValue {
            chrome_id: "42".into(),
            kind: "bookmark".into(),
            parent_chrome_id: Some("1".into()),
            title: "Example".into(),
            url: Some("https://example.com/?a=1".into()),
            position: 2,
            added_at: Some(1),
            present: true,
        }
    }
    #[test]
    fn hash_is_stable_and_covers_content_not_added_time() {
        let mut other = node();
        other.added_at = Some(999);
        assert_eq!(node_hash(&node()).unwrap(), node_hash(&other).unwrap());
        other.title = "Changed".into();
        assert_ne!(node_hash(&node()).unwrap(), node_hash(&other).unwrap());
        assert_eq!(node_hash(&node()).unwrap().len(), 64);
    }

    #[test]
    fn request_hash_covers_activation_and_every_replayed_field() {
        let change = BrowserLocalChange {
            operation_id: "operation-1".into(),
            operation: "create".into(),
            node: Some(node()),
            chrome_id: Some("42".into()),
            parent_chrome_id: Some("1".into()),
            position: Some(2),
            base_hash: None,
            descendants: vec![],
            removal_manifest: None,
            chunk: None,
        };
        let base = request_hash("batch-1", 7, Some("generation-1"), false, std::slice::from_ref(&change)).unwrap();
        assert_eq!(base, request_hash("batch-1", 7, Some("generation-1"), false, std::slice::from_ref(&change)).unwrap());
        assert_ne!(base, request_hash("batch-1", 7, Some("generation-1"), true, std::slice::from_ref(&change)).unwrap());
        assert_ne!(base, request_hash("batch-2", 7, Some("generation-1"), false, std::slice::from_ref(&change)).unwrap());
        assert_ne!(base, request_hash("batch-1", 8, Some("generation-1"), false, std::slice::from_ref(&change)).unwrap());
        assert_ne!(base, request_hash("batch-1", 7, None, false, std::slice::from_ref(&change)).unwrap());
        let mut changed = change;
        changed.operation = "update".into();
        assert_ne!(base, request_hash("batch-1", 7, Some("generation-1"), false, &[changed]).unwrap());
    }
}
