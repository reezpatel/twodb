//! Signed-in browser and interactive-device file streams. The server edge authenticates the member;
//! a short-lived ticket narrows one fixed operation. No workspace cookie or API key reaches the handler.
use crate::{
    Cx,
    access::{Role, live_node},
    mounts::{host_error, open_handle, parse_fingerprint},
    tables::{NodeRow, UploadRow},
    util::*,
};
use futures_util::{StreamExt, stream};
use twodb_sdk::{
    HttpReply, HttpRequest, TicketClaims,
    http_types::{HeaderValue, Method, StatusCode, header},
    prelude::*,
};
use twodrive_api::{FileLink, ImagePreview, Node, Upload};

fn ticket(cx: &Cx, action: &str, resource: impl ToString, actor: impl ToString, bytes: Option<u64>) -> Result<String> {
    twodb_sdk::issue_ticket(
        cx,
        TicketClaims {
            action: action.into(),
            resource: resource.to_string(),
            actor: Some(actor.to_string()),
            bytes,
            expires_at: 0,
            nonce: String::new(),
        },
        300,
    )
}
pub fn mount_ticket(cx: &Cx, id: Id<Upload>, me: UserId) -> Result<String> {
    ticket(cx, "mount-upload", id, me, None)
}

/// An opaque IPC value binds the original ticket to this exact path and operation. The WebView never
/// learns its contents; native Rust may only redeem it against the same authenticated member.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NativeTransfer {
    pub path: String,
    pub ticket: String,
    pub download: bool,
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct SealedTransfer {
    transfer: NativeTransfer,
    expires_at: i64,
}

pub fn native_file_link(cx: &Cx, node: &NodeRow, download: bool, _image: Option<ImagePreview>) -> Result<FileLink> {
    let link = file_link(cx, node, download, None)?;
    let sealed = SealedTransfer {
        transfer: NativeTransfer {
            path: format!("/file/{}", node.id),
            ticket: parameter(&link.url, "ticket").ok_or_else(not_found)?,
            download,
        },
        expires_at: link.expires_at,
    };
    let plain = serde_json::to_vec(&sealed).map_err(Error::internal)?;
    let sealed = cx.seal("native-transfer-v1", &plain)?;
    Ok(FileLink { url: format!("twodrive-native:{}", hex(&sealed)), ..link })
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn unhex(text: &str) -> Result<Vec<u8>> {
    if text.len() % 2 != 0 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(not_found());
    }
    (0..text.len()).step_by(2).map(|at| u8::from_str_radix(&text[at..at + 2], 16).map_err(|_| not_found())).collect()
}
fn native_transfer(cx: &Cx, url: &str) -> Result<NativeTransfer> {
    let encoded = url.strip_prefix("twodrive-native:").ok_or_else(not_found)?;
    if encoded.len() > 4096 {
        return Err(not_found());
    }
    let raw = unhex(encoded)?;
    let bytes = cx.unseal("native-transfer-v1", &raw).map_err(|_| not_found())?;
    let sealed: SealedTransfer = serde_json::from_slice(&bytes).map_err(|_| not_found())?;
    if sealed.expires_at < cx.now() {
        return Err(not_found());
    }
    let transfer = sealed.transfer;
    if transfer.path.strip_prefix("/file/").is_none_or(|id| id.parse::<Id<Node>>().is_err() || id.contains('/')) {
        return Err(not_found());
    }
    Ok(transfer)
}

pub(crate) fn check_ticket(
    cx: &Cx,
    raw: &str,
    action: &str,
    resource: impl ToString,
    actor: impl ToString,
    bytes: Option<u64>,
) -> Result<()> {
    let claims = twodb_sdk::verify_ticket(cx, raw)?;
    if claims.action != action
        || claims.resource != resource.to_string()
        || claims.actor.as_deref() != Some(&actor.to_string())
        || claims.bytes != bytes
    {
        return Err(Error::new("ticket.invalid", "This file ticket does not match the requested item."));
    }
    Ok(())
}

pub fn file_link(cx: &Cx, node: &NodeRow, download: bool, image: Option<ImagePreview>) -> Result<FileLink> {
    let action = if download { "file-download" } else { "file-preview" };
    let ticket = ticket(cx, action, node.id, cx.user()?, Some(size(node.size)?))?;
    let variant = image.map(|image| match image {
        ImagePreview::Small => "small",
        ImagePreview::Large => "large",
    });
    let url = format!("/api/b/twodrive/file/{}?workspace={}&ticket={}", node.id, cx.scope().workspace, ticket);
    let url = if download { format!("{url}&download=1") } else { url };
    let url = variant.map_or(url.clone(), |variant| format!("{url}&variant={variant}"));
    Ok(FileLink {
        node_id: node.id,
        url,
        name: node.name.clone(),
        size: size(node.size)?,
        mime: node.mime.clone(),
        expires_at: cx.now() + LINK_LIFETIME,
    })
}

pub async fn app(cx: Cx, request: HttpRequest) -> HttpReply {
    app_transfer(cx, request).await
}

/// Runs the same device edge in integration tests without constructing an HTTP server.
#[doc(hidden)]
pub async fn app_transfer(cx: Cx, request: HttpRequest) -> HttpReply {
    if cx.caller_origin() != twodb_sdk::runtime::Origin::Person || !matches!(cx.caller(), Principal::User(_)) {
        return browser_result(Err(Error::new("interactive_only", "Only an interactive device can transfer mounted-drive files.")));
    }
    let reply = route(cx, request).await;
    browser_result(reply)
}

/// Used by tests of the device-key edge; an app never constructs or modifies this value itself.
pub async fn native_request(cx: &Cx, url: &str) -> Result<(String, String)> {
    let transfer = native_transfer(cx, url)?;
    Ok((transfer.path.clone(), format!("ticket={}&native=1", url.trim_start_matches("twodrive-native:"))))
}

pub async fn browser(cx: Cx, request: HttpRequest) -> HttpReply {
    let reply = route(cx, request).await;
    browser_result(reply)
}

pub fn browser_result(reply: Result<HttpReply>) -> HttpReply {
    match reply {
        Ok(reply) => reply,
        Err(error) => HttpReply::json(
            if error.code == "twodrive.not_found" { StatusCode::NOT_FOUND } else { StatusCode::BAD_REQUEST },
            &serde_json::json!({ "error": { "message": error.message, "data": { "code": error.code } } }),
        ),
    }
}
async fn route(cx: Cx, request: HttpRequest) -> Result<HttpReply> {
    if request.browser_credential.is_some() {
        return Err(not_found());
    }
    let me = cx.user()?;
    let path = request.path.clone();
    let query = request.query.clone();
    let native = parameter(&query, "native").as_deref() == Some("1");
    if native && request.method == Method::GET {
        if path != "/file/ticket" {
            return Err(not_found());
        }
        let transfer = native_transfer(&cx, &format!("twodrive-native:{}", parameter(&query, "ticket").ok_or_else(not_found)?))?;
        let id: Id<Node> = transfer.path.strip_prefix("/file/").and_then(|v| v.parse().ok()).ok_or_else(not_found)?;
        let node = run(&cx, move |tx| Ok(live_node(tx, id, me, Role::View)?.0)).await?;
        if node.kind != "file" || node.state != "ready" {
            return Err(not_found());
        }
        check_ticket(
            &cx,
            &transfer.ticket,
            if transfer.download { "file-download" } else { "file-preview" },
            id,
            me,
            Some(size(node.size)?),
        )?;
        let range = request.headers.get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_owned);
        return app_download(cx, node, range, transfer.download).await;
    }
    if request.method == Method::PUT && path.starts_with("/mount-upload/") {
        let id: Id<Upload> = path.rsplit('/').next().and_then(|v| v.parse().ok()).ok_or_else(not_found)?;
        return mount_upload(cx, me, id, &query, request).await;
    }
    if request.method != Method::GET {
        return Err(not_found());
    }
    let id: Id<Node> = path.strip_prefix("/file/").and_then(|v| v.split('/').next()).and_then(|v| v.parse().ok()).ok_or_else(not_found)?;
    let range = request.headers.get(header::RANGE).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let node = run(&cx, move |tx| Ok(live_node(tx, id, me, Role::View)?.0)).await?;
    if node.kind != "file" {
        return Err(not_found());
    }
    let download = query.split('&').any(|part| part == "download=1");
    check_ticket(
        &cx,
        &parameter(&query, "ticket").ok_or_else(not_found)?,
        if download { "file-download" } else { "file-preview" },
        id,
        me,
        Some(size(node.size)?),
    )?;
    let drive = run(&cx, move |tx| {
        let (_, drive, _) = live_node(tx, id, me, Role::View)?;
        Ok(drive)
    })
    .await?;
    if drive.kind == "mount" {
        return mount_download(cx, me, node, range).await;
    }
    let selection = twodb_mounts::RangeHeader::parse(range.as_deref(), size(node.size)?)
        .map_err(|_| invalid("Only one valid byte range is supported."))?;
    let range = match selection {
        twodb_mounts::RangeHeader::Single { range, .. } => Some((range.start, Some(range.end))),
        _ => None,
    };
    let file = node.file_id.ok_or_else(not_found)?;
    let stream = if let Some(variant) = parameter(&query, "variant") {
        if range.is_some() {
            return Err(invalid("Thumbnail requests do not accept byte ranges."));
        }
        // Thumbnails are generated by the framework's image service; a failed thumbnail never blocks
        // the original download action in the UI.
        let bytes = cx.files().unfiltered("member file ACL and scoped ticket checked").read(&node, file).await?;
        let side = if variant == "small" { 320 } else { 1600 };
        let (bytes, _) = cx.shrink_image(bytes, side).await?;
        stream::once(async move { Ok(bytes.into()) }).boxed()
    } else {
        cx.files().unfiltered("member file ACL and scoped ticket checked").stream(&node, file, range).await?
    };
    let mut reply =
        HttpReply::stream(if selection.is_partial() { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK }, safe_mime(&node.mime), stream);
    file_headers(&mut reply, &node.name, download, selection)?;
    Ok(reply)
}

/// Device HTTP reuses this already-authenticated, ticket-checked member stream. Script API keys never reach it.
pub async fn app_download(cx: Cx, node: NodeRow, range: Option<String>, download: bool) -> Result<HttpReply> {
    let (stream, selection) = crate::mounts::member_stream(&cx, node.clone(), cx.user()?, range).await?;
    let mut reply =
        HttpReply::stream(if selection.is_partial() { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK }, safe_mime(&node.mime), stream);
    file_headers(&mut reply, &node.name, download, selection)?;
    Ok(reply)
}

fn parameter(query: &str, name: &str) -> Option<String> {
    query.split('&').filter_map(|p| p.split_once('=')).find(|(key, _)| *key == name).map(|(_, value)| value.to_owned())
}
fn safe_mime(value: &str) -> &str {
    match value.split(';').next().unwrap_or_default().to_ascii_lowercase().as_str() {
        "image/jpeg" => "image/jpeg",
        "image/png" => "image/png",
        "image/webp" => "image/webp",
        "image/gif" => "image/gif",
        "application/pdf" => "application/pdf",
        "application/json" => "application/json",
        "text/csv" => "text/csv",
        "text/plain" => "text/plain",
        "audio/mpeg" => "audio/mpeg",
        "audio/mp4" => "audio/mp4",
        "audio/ogg" => "audio/ogg",
        "audio/wav" => "audio/wav",
        "video/mp4" => "video/mp4",
        "video/webm" => "video/webm",
        "video/ogg" => "video/ogg",
        _ => "application/octet-stream",
    }
}
fn file_headers(reply: &mut HttpReply, name: &str, download: bool, selection: twodb_mounts::RangeHeader) -> Result<()> {
    let filename: String = name.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.".contains(&b) { b as char } else { '_' }).collect();
    reply.headers.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("{}; filename=\"{}\"", if download { "attachment" } else { "inline" }, filename))
            .map_err(Error::internal)?,
    );
    reply.headers.insert(header::CONTENT_LENGTH, HeaderValue::from_str(&selection.len().to_string()).map_err(Error::internal)?);
    reply.headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    reply.headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    if let Some(value) = selection.content_range() {
        reply.headers.insert(header::CONTENT_RANGE, HeaderValue::from_str(&value).map_err(Error::internal)?);
    }
    Ok(())
}

async fn mount_download(cx: Cx, me: UserId, node: NodeRow, range: Option<String>) -> Result<HttpReply> {
    let (stream, selection) = crate::mounts::member_stream(&cx, node.clone(), me, range).await?;
    let mut reply =
        HttpReply::stream(if selection.is_partial() { StatusCode::PARTIAL_CONTENT } else { StatusCode::OK }, safe_mime(&node.mime), stream);
    file_headers(&mut reply, &node.name, true, selection)?;
    Ok(reply)
}

async fn mount_upload(cx: Cx, me: UserId, id: Id<Upload>, query: &str, request: HttpRequest) -> Result<HttpReply> {
    check_ticket(&cx, &parameter(query, "ticket").ok_or_else(not_found)?, "mount-upload", id, me, None)?;
    let (upload, node, mount) = run(&cx, move |tx| {
        let upload = tx.get::<UploadRow>(&id)?.filter(|upload| upload.user_id == me && upload.state == "created").ok_or_else(not_found)?;
        let node = tx.get::<NodeRow>(&upload.node_id)?.ok_or_else(not_found)?;
        live_node(tx, node.id, me, Role::Edit)?;
        let mount = tx
            .first(
                crate::mounts::MountRow::query()
                    .filter(crate::mounts::MountRow::DRIVE_ID.eq(node.drive_id))
                    .filter(crate::mounts::MountRow::STATE.ne("removed")),
            )?
            .ok_or_else(not_found)?;
        if mount.mode != "rw" {
            return Err(Error::new("twodrive.mount_read_only", "This mount is read-only."));
        }
        Ok((upload, node, mount))
    })
    .await?;
    let handle = open_handle(&cx, &mount, mount.handle.unwrap_or_default() as u64).await?;
    let path = node.mount_path.clone().ok_or_else(not_found)?;
    let parent = twodb_mounts::RelativePath::new(&path)
        .and_then(|path| {
            path.parent().ok_or_else(|| twodb_mounts::Error::new(twodb_mounts::ErrorCode::InvalidPath, "A mounted file needs a parent."))
        })
        .map_err(host_error)?;
    let name = std::ffi::OsString::from(&node.name);
    let size = size(upload.expected_size)?;
    let expected = node.mount_fingerprint.as_deref().map(parse_fingerprint).transpose()?;
    let mode = expected.map(|expected| twodb_mounts::UploadMode::Replace { expected }).unwrap_or(twodb_mounts::UploadMode::CreateNew);
    let mut writer = handle.run(move |mount| mount.begin_upload(&parent, &name, size, mode)).await.map_err(host_error)?;
    let mut body = request.body;
    let mut received = 0u64;
    while let Some(piece) = body.next().await {
        let piece = piece?;
        received += piece.len() as u64;
        if received > size {
            return Err(Error::new("twodrive.upload_size", "This upload exceeds its announced size."));
        }
        writer = handle
            .run(move |mount| {
                let _ = mount;
                let mut writer = writer;
                writer.write(&piece)?;
                Ok(writer)
            })
            .await
            .map_err(host_error)?;
    }
    if received != size {
        return Err(Error::new("twodrive.upload_size", "This upload ended before its announced size."));
    }
    let fingerprint = handle
        .run(move |mount| {
            let _ = mount;
            writer.finish()
        })
        .await
        .map_err(host_error)?;
    let id = upload.id;
    run(&cx, move |tx| {
        let node = tx.edit::<NodeRow>(&node.id, |node| {
            node.size = received as i64;
            node.mount_fingerprint = Some(crate::mounts::fingerprint(fingerprint));
            node.updated_at = tx.now();
            node.updated_by = me;
            node.state = "ready".into();
        })?;
        tx.edit::<UploadRow>(&id, |upload| upload.state = "ready".into())?;
        let upload = tx.get::<UploadRow>(&id)?.ok_or_else(not_found)?;
        crate::batches::upload_finished(tx, &upload, &node)?;
        Ok(())
    })
    .await?;
    Ok(HttpReply::json(StatusCode::OK, &serde_json::json!({ "ready": true })))
}
