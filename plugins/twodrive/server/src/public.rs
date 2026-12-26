//! Fixed anonymous browser operations. The edge supplies a redacted public credential, never a user.
//! Every request revalidates the live hash-only link record and the target's current ancestry.
use crate::{
    Cx, TwoDrive, Tx,
    access::{after_cursor, cursor_value, sort_infos, subtree_contains},
    tables::{DriveRow, NodeRow, PublicLinkRow},
    util::*,
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    io::{self, Write},
    path::{Path, PathBuf},
};
use twodb_sdk::{
    BrowserCredential, HttpReply, HttpRequest,
    http_types::{HeaderValue, Method, StatusCode, header},
    prelude::*,
};
use twodrive_api::{Contract, Node};

const SESSION_SECONDS: i64 = 60 * 60;
const ARCHIVE_SECONDS: i64 = 15 * 60;
const MAX_PUBLIC_FILES: usize = 10_000;
const MAX_ZIP_BYTES: u64 = u32::MAX as u64 - 1;
const MAX_MANIFEST_PATH_BYTES: usize = 8 << 20;

#[derive(Serialize)]
struct PublicNode {
    id: Id<Node>,
    kind: &'static str,
    name: String,
    size: u64,
    mime: String,
    updated_at: i64,
}
#[derive(Serialize)]
struct Crumb {
    id: Option<Id<Node>>,
    name: String,
}
#[derive(Serialize)]
struct Browse {
    root: PublicNode,
    items: Vec<PublicNode>,
    breadcrumb: Vec<Crumb>,
    next: Option<String>,
    expires_at: Option<i64>,
}
#[derive(Serialize)]
struct ArchiveReply {
    id: String,
    state: String,
    files_done: u64,
    files_total: u64,
    bytes_done: u64,
    bytes_total: u64,
    error: Option<String>,
}
#[derive(Deserialize)]
struct SessionRequest {
    workspace: WorkspaceId,
    link_id: Id<twodrive_api::PublicLink>,
    secret: String,
}
#[derive(Deserialize)]
struct ArchiveRequest {
    node_id: Option<Id<Node>>,
}

#[table(visible = "server", index = "link_id,state")]
pub struct PublicArchiveRow {
    pub id: Id<PublicArchive>,
    pub link_id: Id<twodrive_api::PublicLink>,
    pub target_id: Id<Node>,
    pub state: String,
    pub file_id: Option<FileId>,
    pub files_done: i64,
    pub files_total: i64,
    pub bytes_done: i64,
    pub bytes_total: i64,
    pub output_size: i64,
    pub created_at: i64,
    pub expires_at: i64,
    pub error: Option<String>,
}
#[table(visible = "server", index = "archive_id,ordinal")]
pub struct PublicArchiveEntryRow {
    pub id: Id<PublicArchiveEntry>,
    pub archive_id: Id<PublicArchive>,
    pub ordinal: i64,
    pub source_id: Id<Node>,
    pub path: String,
    pub size: i64,
    pub state: String,
}
pub struct PublicArchiveEntry;

pub use twodrive_api::{PublicArchive, RunPublicArchive};

#[derive(Clone)]
struct Grant {
    link: PublicLinkRow,
    root: NodeRow,
    node: NodeRow,
}
fn unavailable() -> Error {
    Error::new("twodrive.public_unavailable", "This shared link is not available.")
}

pub(crate) fn live_link(tx: &Tx, id: Id<twodrive_api::PublicLink>) -> Result<(PublicLinkRow, NodeRow)> {
    let link = tx
        .get::<PublicLinkRow>(&id)?
        .filter(|link| link.revoked_at.is_none() && link.expires_at.is_none_or(|at| at > tx.now()))
        .ok_or_else(unavailable)?;
    let root =
        tx.get::<NodeRow>(&link.node_id)?.filter(|node| node.trashed_with.is_none() && node.state == "ready").ok_or_else(unavailable)?;
    let drive =
        tx.get::<DriveRow>(&link.drive_id)?.filter(|drive| drive.id == root.drive_id && drive.state == "active").ok_or_else(unavailable)?;
    if drive.kind == "mount" {
        let mount = tx
            .first(crate::mounts::MountRow::query().filter(crate::mounts::MountRow::DRIVE_ID.eq(drive.id)))?
            .filter(|mount| mount.state == "active" && mount.handle.is_some())
            .ok_or_else(unavailable)?;
        if root.mount_path.is_none() || mount.drive_id != root.drive_id {
            return Err(unavailable());
        }
    } else if root.mount_path.is_some() {
        return Err(unavailable());
    }
    Ok((link, root))
}
fn link(tx: &Tx, id: Id<twodrive_api::PublicLink>, secret: &str) -> Result<(PublicLinkRow, NodeRow)> {
    if secret.len() != 43 || Sha256::digest(secret.as_bytes()).to_vec() != live_link(tx, id)?.0.token_hash {
        return Err(unavailable());
    }
    live_link(tx, id)
}
fn grant(tx: &Tx, id: Id<twodrive_api::PublicLink>, secret: &str, node: Option<Id<Node>>) -> Result<Grant> {
    let (link, root) = link(tx, id, secret)?;
    let node = match node {
        Some(id) => tx.get::<NodeRow>(&id)?.filter(|n| n.trashed_with.is_none() && n.state == "ready").ok_or_else(unavailable)?,
        None => root.clone(),
    };
    if node.drive_id != root.drive_id || !subtree_contains(tx, root.id, &node)? {
        return Err(unavailable());
    }
    Ok(Grant { link, root, node })
}
fn info(node: &NodeRow) -> Result<PublicNode> {
    Ok(PublicNode {
        id: node.id,
        kind: if node.kind == "file" { "file" } else { "folder" },
        name: if node.kind == "root" { "Shared files".into() } else { node.name.clone() },
        size: size(node.size)?,
        mime: node.mime.clone(),
        updated_at: node.updated_at,
    })
}
fn archive_info(row: PublicArchiveRow, at: i64) -> Result<ArchiveReply> {
    let expired = row.state == "ready" && row.expires_at <= at;
    Ok(ArchiveReply {
        id: row.id.to_string(),
        state: if expired { "expired".into() } else { row.state },
        files_done: size(row.files_done)?,
        files_total: size(row.files_total)?,
        bytes_done: size(row.bytes_done)?,
        bytes_total: size(row.bytes_total)?,
        error: row.error,
    })
}

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.table::<PublicArchiveRow>();
    r.table::<PublicArchiveEntryRow>();
    r.job(build_archive);
    r.http_browser(dispatch);
}

async fn dispatch(cx: Cx, request: HttpRequest) -> HttpReply {
    if !request.path.starts_with("/public/") {
        return crate::http::browser(cx, request).await;
    }
    browser(cx, request).await
}

async fn browser(cx: Cx, request: HttpRequest) -> HttpReply {
    match route(cx, request).await {
        Ok(reply) => reply,
        Err(error) => {
            let status = if error.code == "twodrive.public_unavailable" { StatusCode::NOT_FOUND } else { StatusCode::BAD_REQUEST };
            HttpReply::json(status, &serde_json::json!({ "error": { "message": error.message, "data": { "code": error.code } } }))
        }
    }
}

async fn route(cx: Cx, request: HttpRequest) -> Result<HttpReply> {
    let path = request.path.trim_end_matches('/').to_owned();
    let method = request.method.clone();
    if path == "/public/session" && method == Method::POST {
        let input: SessionRequest = request.json(4096).await?;
        if input.workspace != cx.scope().workspace || input.secret.len() != 43 {
            return Err(unavailable());
        }
        let link_id = input.link_id;
        let secret = input.secret.clone();
        let (found, _) = run(&cx, move |tx| link(tx, link_id, &secret)).await?;
        let lifetime = found.expires_at.map_or(SESSION_SECONDS, |at| ((at - cx.now()) / 1000).min(SESSION_SECONDS).max(1));
        let cookie = format!(
            "twodrive-public={}:{}:{}; Path=/api/b/twodrive/public; HttpOnly; SameSite=Strict; Max-Age={lifetime}",
            cx.scope().workspace,
            found.id,
            input.secret
        );
        let mut reply = HttpReply::json(StatusCode::OK, &serde_json::json!({ "url": format!("/twodrive/public/{}", found.id) }));
        // The edge adds Secure and renames this to __Host- on HTTPS. It is never forwarded to the plugin.
        reply.headers.insert("x-twodb-public-cookie", HeaderValue::from_str(&cookie).map_err(Error::internal)?);
        return Ok(reply);
    }
    let Some(BrowserCredential::Public { workspace, link_id, secret }) = request.browser_credential.clone() else {
        return Err(unavailable());
    };
    if workspace != cx.scope().workspace {
        return Err(unavailable());
    }
    let link_id: Id<twodrive_api::PublicLink> = link_id.parse().map_err(|_| unavailable())?;
    match (method.clone(), path.as_str()) {
        (Method::GET, "/public/browse") => browse(cx, link_id, &secret, &request.query).await,
        (Method::GET, "/public/archive") => archive_status(cx, link_id, &secret, &request.query).await,
        (Method::POST, "/public/archive") => create_archive(cx, link_id, &secret, request.json(4096).await?).await,
        (Method::GET, _) if path.starts_with("/public/preview/") || path.starts_with("/public/download/") => {
            file(cx, link_id, &secret, &path, &request.headers, path.starts_with("/public/download/")).await
        }
        (Method::GET, _) if path.starts_with("/public/archive/") && path.ends_with("/download") => {
            download_archive(cx, link_id, &secret, path).await
        }
        (Method::GET, _) if path.starts_with("/public/archive/") => archive_status(cx, link_id, &secret, &path).await,
        _ => Err(unavailable()),
    }
}

fn query(request: &str, name: &str) -> Option<String> {
    // All values accepted by these fixed endpoints are ULIDs/cursors with an explicit length bound.
    request
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value)
        .filter(|v| v.len() <= 512)
        .map(str::to_owned)
}
async fn browse(cx: Cx, link_id: Id<twodrive_api::PublicLink>, secret: &str, raw: &str) -> Result<HttpReply> {
    let node = query(raw, "node").map(|id| id.parse().map_err(|_| unavailable())).transpose()?;
    let cursor = query(raw, "cursor");
    let secret = secret.to_owned();
    let result = run(&cx, move |tx| {
        let grant = grant(tx, link_id, &secret, node)?;
        let mut items = if grant.node.kind == "file" {
            vec![]
        } else {
            tx.all(
                NodeRow::query()
                    .filter(NodeRow::PARENT_ID.eq(grant.node.id))
                    .filter(NodeRow::TRASHED_WITH.is_null())
                    .filter(NodeRow::STATE.eq("ready")),
            )?
        };
        items.retain(|node| node.kind != "root");
        sort_infos(&mut items, "name", false);
        if let Some(cursor) = cursor {
            let (_, anchor) = decode_cursor("name", false, Some(&cursor))?.ok_or_else(|| invalid("This folder cursor is not valid."))?;
            let anchor: Id<Node> = anchor.parse().map_err(|_| invalid("This folder cursor is not valid."))?;
            let Some(previous) = items.iter().find(|node| node.id == anchor).cloned() else {
                return Err(invalid("This folder cursor is not valid."));
            };
            items.retain(|node| after_cursor(node, &previous, "name", false));
        }
        let next = (items.len() > 100).then(|| encode_cursor("name", false, &cursor_value(&items[99], "name"), items[99].id));
        items.truncate(100);
        let mut breadcrumb = vec![Crumb { id: None, name: info(&grant.root)?.name }];
        if grant.node.id != grant.root.id {
            let mut parents = vec![];
            let mut current = Some(grant.node.clone());
            for _ in 0..=MAX_DEPTH {
                let Some(node) = current else { break };
                if node.id == grant.root.id {
                    break;
                }
                parents.push(Crumb { id: Some(node.id), name: node.name.clone() });
                current = node.parent_id.and_then(|id| tx.get::<NodeRow>(&id).ok().flatten());
            }
            parents.reverse();
            breadcrumb.extend(parents);
        }
        Ok(Browse {
            root: info(&grant.root)?,
            items: items.iter().map(info).collect::<Result<_>>()?,
            breadcrumb,
            next,
            expires_at: grant.link.expires_at,
        })
    })
    .await?;
    Ok(HttpReply::json(StatusCode::OK, &result))
}

fn disposition(name: &str, download: bool) -> Result<HeaderValue> {
    let name: String = name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { b as char } else { '_' }).collect();
    HeaderValue::from_str(&format!("{}; filename=\"{}\"", if download { "attachment" } else { "inline" }, name)).map_err(Error::internal)
}
async fn file(
    cx: Cx,
    link_id: Id<twodrive_api::PublicLink>,
    secret: &str,
    path: &str,
    headers: &twodb_sdk::http_types::HeaderMap,
    download: bool,
) -> Result<HttpReply> {
    let id: Id<Node> = path.rsplit('/').next().and_then(|v| v.parse().ok()).ok_or_else(unavailable)?;
    let range = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let secret = secret.to_owned();
    let grant = run(&cx, move |tx| grant(tx, link_id, &secret, Some(id))).await?;
    if grant.node.kind != "file" {
        return Err(unavailable());
    }
    let selection: twodb_mounts::RangeHeader = twodb_mounts::RangeHeader::parse(range.as_deref(), size(grant.node.size)?)
        .map_err(|_| invalid("Only one valid byte range is supported."))?;
    let range_header = range.clone();
    let range = match selection {
        twodb_mounts::RangeHeader::Single { range, .. } => Some((range.start, Some(range.end))),
        _ => None,
    };
    let stream = if grant.node.mount_path.is_some() {
        crate::mounts::public_stream(&cx, grant.link.id, grant.node.clone(), range_header).await?.0
    } else {
        let file_id = grant.node.file_id.ok_or_else(unavailable)?;
        cx.files().unfiltered("public grant, live ancestry and link state checked").stream(&grant.node, file_id, range).await?
    };
    let mut reply = HttpReply::stream(
        if selection.is_partial() { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK },
        &safe_mime(&grant.node.mime),
        stream,
    );
    reply.headers.insert(header::CONTENT_DISPOSITION, disposition(&grant.node.name, download)?);
    reply.headers.insert(header::CONTENT_LENGTH, HeaderValue::from_str(&selection.len().to_string()).map_err(Error::internal)?);
    reply.headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    reply.headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    if let Some(value) = selection.content_range() {
        reply.headers.insert(header::CONTENT_RANGE, HeaderValue::from_str(&value).map_err(Error::internal)?);
    }
    Ok(reply)
}
fn safe_mime(value: &str) -> String {
    let base = value.split(';').next().unwrap_or_default().to_ascii_lowercase();
    match base.as_str() {
        "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf" | "text/plain" | "text/csv" | "application/json" => {
            base
        }
        value if value.starts_with("audio/") || value.starts_with("video/") => base,
        _ => "application/octet-stream".into(),
    }
}

async fn create_archive(cx: Cx, link_id: Id<twodrive_api::PublicLink>, secret: &str, input: ArchiveRequest) -> Result<HttpReply> {
    let secret = secret.to_owned();
    let row = run(&cx, move |tx| {
        let grant = grant(tx, link_id, &secret, input.node_id)?;
        let id = Id::derived("twodrive.public.archive.v1", &format!("{}\n{}", grant.link.id, grant.node.id));
        if let Some(old) = tx.get::<PublicArchiveRow>(&id)? {
            if old.state == "ready" && old.expires_at > tx.now() {
                return archive_info(old, tx.now());
            }
            if matches!(old.state.as_str(), "queued" | "running" | "storing") {
                return archive_info(old, tx.now());
            }
            for entry in tx.all(PublicArchiveEntryRow::query().filter(PublicArchiveEntryRow::ARCHIVE_ID.eq(id)))? {
                tx.delete::<PublicArchiveEntryRow>(&entry.id)?;
            }
            tx.delete::<PublicArchiveRow>(&id)?;
        }
        let mut files = vec![];
        let mut directories = BTreeSet::new();
        let mut paths = BTreeSet::new();
        let mut path_bytes = 0usize;
        let mut stack = vec![(grant.node.clone(), grant.node.name.clone())];
        let mut bytes = 0u64;
        while let Some((node, prefix)) = stack.pop() {
            if node.trashed_with.is_some() || node.state != "ready" || !subtree_contains(tx, grant.root.id, &node)? {
                return Err(unavailable());
            }
            if node.kind == "file" {
                if files.len() >= MAX_PUBLIC_FILES || paths.contains(&prefix) {
                    return Err(invalid("This shared folder is too large to archive safely."));
                }
                path_bytes += prefix.len();
                if path_bytes > MAX_MANIFEST_PATH_BYTES {
                    return Err(invalid("The archive manifest is too large."));
                }
                paths.insert(prefix.clone());
                bytes = bytes.checked_add(size(node.size)?).ok_or_else(|| invalid("The archive is too large."))?;
                if bytes > MAX_ZIP_BYTES {
                    return Err(invalid("The archive exceeds the ZIP32 size limit."));
                }
                files.push((node, prefix));
            } else {
                if !directories.insert(prefix.clone()) {
                    return Err(invalid("The archive contains a duplicate path."));
                }
                let mut children = tx.all(
                    NodeRow::query()
                        .filter(NodeRow::PARENT_ID.eq(node.id))
                        .filter(NodeRow::TRASHED_WITH.is_null())
                        .filter(NodeRow::STATE.eq("ready")),
                )?;
                children.sort_by(|a, b| b.name_key.cmp(&a.name_key).then(b.id.cmp(&a.id)));
                for child in children {
                    stack.push((child.clone(), format!("{prefix}/{}", child.name)));
                }
            }
        }
        let idem = PublicArchiveRow {
            id,
            link_id,
            target_id: grant.node.id,
            state: "queued".into(),
            file_id: None,
            files_done: 0,
            files_total: files.len() as i64,
            bytes_done: 0,
            bytes_total: bytes as i64,
            output_size: 0,
            created_at: tx.now(),
            expires_at: tx.now() + ARCHIVE_SECONDS * 1000,
            error: None,
        };
        tx.insert(&idem)?;
        for (index, (node, path)) in files.iter().enumerate() {
            tx.insert(&PublicArchiveEntryRow {
                id: Id::new(),
                archive_id: id,
                ordinal: index as i64,
                source_id: node.id,
                path: path.clone(),
                size: node.size,
                state: "pending".into(),
            })?;
        }
        for (index, path) in directories.iter().enumerate() {
            tx.insert(&PublicArchiveEntryRow {
                id: Id::new(),
                archive_id: id,
                ordinal: -(index as i64) - 1,
                source_id: grant.node.id,
                path: path.clone(),
                size: 0,
                state: "skipped".into(),
            })?;
        }
        archive_info(idem, tx.now())
    })
    .await?;
    // Keyed by archive id in the job table; the in-process builder is serialized by the same row lock.
    let archive_id: Id<PublicArchive> = row.id.parse().map_err(Error::internal)?;
    let key = format!("twodrive-public-archive:{}", row.id);
    cx.db().tx(move |tx| tx.enqueue(RunPublicArchive { archive_id }.key(key))).await?;
    Ok(HttpReply::json(StatusCode::OK, &row))
}

async fn archive_status(cx: Cx, link_id: Id<twodrive_api::PublicLink>, secret: &str, raw: &str) -> Result<HttpReply> {
    let id: Id<PublicArchive> = query(raw, "id").and_then(|id| id.parse().ok()).ok_or_else(unavailable)?;
    let secret = secret.to_owned();
    let row = run(&cx, move |tx| {
        let (_, _) = link(tx, link_id, &secret)?;
        let row = tx.get::<PublicArchiveRow>(&id)?.filter(|row| row.link_id == link_id).ok_or_else(unavailable)?;
        let target = tx.get::<NodeRow>(&row.target_id)?.ok_or_else(unavailable)?;
        grant(tx, link_id, &secret, Some(target.id))?;
        archive_info(row, tx.now())
    })
    .await?;
    Ok(HttpReply::json(StatusCode::OK, &row))
}

async fn download_archive(cx: Cx, link_id: Id<twodrive_api::PublicLink>, secret: &str, path: String) -> Result<HttpReply> {
    let id: Id<PublicArchive> =
        path.trim_end_matches("/download").rsplit('/').next().and_then(|id| id.parse().ok()).ok_or_else(unavailable)?;
    let secret = secret.to_owned();
    let row = run(&cx, move |tx| {
        let (_, _) = link(tx, link_id, &secret)?;
        let row = tx
            .get::<PublicArchiveRow>(&id)?
            .filter(|row| row.link_id == link_id && row.state == "ready" && row.expires_at > tx.now())
            .ok_or_else(unavailable)?;
        let target = tx.get::<NodeRow>(&row.target_id)?.ok_or_else(unavailable)?;
        grant(tx, link_id, &secret, Some(target.id))?;
        Ok(row)
    })
    .await?;
    let file = row.file_id.ok_or_else(unavailable)?;
    let stream = cx.files().unfiltered("ready public archive and live public grant checked").stream(&row, file, None).await?;
    let mut reply = HttpReply::stream(StatusCode::OK, "application/zip", stream);
    reply.headers.insert(header::CONTENT_DISPOSITION, disposition("shared-files.zip", true)?);
    reply.headers.insert(header::CONTENT_LENGTH, HeaderValue::from_str(&size(row.output_size)?.to_string()).map_err(Error::internal)?);
    Ok(reply)
}

fn temporary(id: Id<PublicArchive>) -> PathBuf {
    std::env::temp_dir().join(format!("twodrive-public-{id}.zip"))
}
fn io_error(_error: io::Error) -> Error {
    Error::new("twodrive.archive_io", "The shared ZIP could not be written. Try again.")
}

/// Archive jobs have no signed-in member. Read server-visible rows only after the fixed HTTP route
/// created a bounded manifest; every source still passes `live_link` and ancestry checks.
async fn server_run<T: Send + 'static>(cx: &Cx, f: impl FnOnce(&Tx) -> Result<T> + Send + 'static) -> Result<T> {
    cx.db().unfiltered("public archive job with live link and ancestry checks").tx(f).await
}

async fn build_archive(cx: Cx, job: RunPublicArchive) -> Result<()> {
    let id = job.archive_id;
    let initial = server_run(&cx, move |tx| Ok(tx.get::<PublicArchiveRow>(&id)?.filter(|row| row.state == "queued"))).await?;
    // A replay may have enqueued the same keyed archive before the first worker finished.
    let Some(initial) = initial else { return Ok(()) };
    let path = temporary(id);
    let result = write_archive(&cx, initial.clone(), &path).await;
    if let Err(error) = result {
        let _ = std::fs::remove_file(&path);
        server_run(&cx, move |tx| {
            tx.edit::<PublicArchiveRow>(&id, |row| {
                row.state = "failed".into();
                row.error = Some(error.message.to_string());
            })?;
            Ok(())
        })
        .await?;
        return Ok(());
    }
    let length = std::fs::metadata(&path).map_err(Error::internal)?.len();
    let reserved = server_run(&cx, move |tx| {
        tx.get::<PublicArchiveRow>(&id)?.filter(|row| row.state == "queued" || row.state == "running").ok_or_else(unavailable)?;
        tx.edit::<PublicArchiveRow>(&id, |row| {
            row.state = "storing".into();
            row.file_id = Some(row.file_id.unwrap_or_else(FileId::new));
            row.output_size = length as i64;
        })
    })
    .await?;
    let upload = tokio::fs::File::open(&path).await.map_err(Error::internal)?;
    let body = tokio_util::io::ReaderStream::new(upload).map(|piece| piece.map_err(Error::internal));
    let store = cx
        .files()
        .unfiltered("store a public archive built from a live authorized manifest")
        .save_stream(&reserved, reserved.file_id.ok_or_else(unavailable)?, "application/zip", length, Box::pin(body))
        .await;
    let _ = std::fs::remove_file(&path);
    store?;
    server_run(&cx, move |tx| {
        tx.edit::<PublicArchiveRow>(&id, |row| {
            row.state = "ready".into();
            row.expires_at = tx.now() + ARCHIVE_SECONDS * 1000;
        })?;
        Ok(())
    })
    .await?;
    Ok(())
}

async fn write_archive(cx: &Cx, archive: PublicArchiveRow, path: &Path) -> Result<()> {
    let id = archive.id;
    let entries = server_run(cx, move |tx| {
        Ok(tx.all(
            PublicArchiveEntryRow::query().filter(PublicArchiveEntryRow::ARCHIVE_ID.eq(id)).order(PublicArchiveEntryRow::ORDINAL.asc()),
        )?)
    })
    .await?;
    let link = archive.link_id;
    let file = std::fs::File::create(path).map_err(io_error)?;
    let mut zip = crate::zip::ZipWriter::new(std::io::BufWriter::new(file));
    let mut directories = BTreeSet::new();
    for entry in entries {
        let (source, current) = server_run(cx, move |tx| {
            let current =
                tx.get::<PublicArchiveRow>(&id)?.filter(|row| row.state == "queued" || row.state == "running").ok_or_else(unavailable)?;
            let (_, root) = live_link(tx, link)?;
            let node = tx
                .get::<NodeRow>(&entry.source_id)?
                .filter(|node| node.trashed_with.is_none() && node.state == "ready")
                .ok_or_else(unavailable)?;
            if !subtree_contains(tx, root.id, &node)? {
                return Err(unavailable());
            }
            if node.size != entry.size {
                return Err(invalid("A shared file changed. Create a new archive."));
            }
            Ok((node, current))
        })
        .await?;
        if entry.state == "skipped" {
            if directories.insert(entry.path.clone()) {
                zip.directory(&entry.path).map_err(io_error)?;
            }
            continue;
        }
        if current.state == "queued" {
            server_run(cx, move |tx| {
                tx.edit::<PublicArchiveRow>(&id, |row| row.state = "running".into())?;
                Ok(())
            })
            .await?;
        }
        let file = source.file_id;
        let mut stream = if source.mount_path.is_some() {
            crate::mounts::public_stream(cx, link, source.clone(), None).await?.0
        } else {
            cx.files()
                .unfiltered("public archive source ancestry checked immediately before streaming")
                .stream(&source, file.ok_or_else(unavailable)?, None)
                .await?
        };
        let mut output = zip.file(&entry.path).map_err(io_error)?;
        let mut total = 0u64;
        while let Some(piece) = stream.next().await {
            let piece = piece?;
            total += piece.len() as u64;
            if total > size(entry.size)? {
                return Err(invalid("A shared file changed. Create a new archive."));
            }
            output.write_all(&piece).map_err(io_error)?;
        }
        output.finish().map_err(io_error)?;
        if total != size(entry.size)? {
            return Err(invalid("A shared file changed. Create a new archive."));
        }
        server_run(cx, move |tx| {
            tx.edit::<PublicArchiveEntryRow>(&entry.id, |entry| entry.state = "done".into())?;
            tx.edit::<PublicArchiveRow>(&id, |row| {
                row.files_done += 1;
                row.bytes_done += entry.size;
            })?;
            Ok(())
        })
        .await?;
        tokio::task::yield_now().await;
    }
    zip.finish().map_err(io_error)?.flush().map_err(io_error)?;
    Ok(())
}
