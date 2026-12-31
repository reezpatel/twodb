use crate::{
    Cx, TwoDrive,
    access::*,
    browse::node_info,
    tables::*,
    tree::{check_sibling, pending_file},
    util::*,
};
use twodb_sdk::prelude::*;
use twodrive_api::*;

pub fn register(r: &mut Registrar<TwoDrive>) {
    r.method(start_upload);
    r.method(finish_upload);
    r.method(abort_upload);
    r.method(download);
    r.method(preview);
    r.method(native_download);
    r.method(native_preview);
    r.method(native_upload);
}

async fn native_download(cx: Cx, r: NativeDownloadFile) -> Result<FileLink> {
    signed(&cx, r.node_id, None, true).await
}

async fn native_preview(cx: Cx, r: NativePreviewFile) -> Result<FileLink> {
    // The app requests original mounted bytes. Ordinary storage previews keep
    // the same smaller-image behavior as the website.
    let node = run(&cx, {
        let me = cx.user()?;
        move |tx| Ok(live_node(tx, r.node_id, me, Role::View)?.0)
    })
    .await?;
    may_preview(&node)?;
    signed(&cx, r.node_id, r.image, true).await
}

async fn native_upload(cx: Cx, r: NativeStartUpload) -> Result<TransferLink> {
    start_transfer(cx, r.upload, true).await
}

async fn start_upload(cx: Cx, r: StartUpload) -> Result<TransferLink> {
    start_transfer(cx, r, false).await
}

async fn start_transfer(cx: Cx, r: StartUpload, device: bool) -> Result<TransferLink> {
    let me = cx.user()?;
    let expected = i64::try_from(r.size).map_err(|_| Error::new("file.too_large", "This file is too large."))?;
    let (name, key) = normalize_name(&r.name)?;
    let mime = r.mime.trim().to_ascii_lowercase();
    if mime.is_empty() || mime.len() > 200 || !mime.contains('/') {
        return Err(invalid("A file MIME type must look like 'text/plain'."));
    }
    if r.replace_node_id.is_some() != r.confirm_replace.is_some() || r.replace_node_id != r.confirm_replace && r.confirm_replace.is_some() {
        return Err(invalid("Replacing content requires confirming the exact node id."));
    }
    let operation = if r.replace_node_id.is_some() { "replace" } else { "create" }.to_string();
    let request_hash = crate::idempotency::hash(<StartUpload as twodb_contract::Request>::NAME, &r)?;
    let mount_target = r.replace_node_id.unwrap_or(r.parent_id);
    let is_mount = run(&cx, move |tx| {
        Ok(tx.get::<NodeRow>(&mount_target)?.is_some_and(|node| {
            node.mount_path.is_some() || tx.get::<DriveRow>(&node.drive_id).ok().flatten().is_some_and(|drive| drive.kind == "mount")
        }))
    })
    .await?;
    if is_mount {
        return crate::mounts::start_upload(cx, r, request_hash, device).await;
    }
    let (node, file, upload) = run(&cx, move |tx| {
        crate::idempotency::validate(&r.operation_key)?;
        if let Some(old) =
            tx.first(UploadRow::query().filter(UploadRow::USER_ID.eq(me)).filter(UploadRow::OPERATION_KEY.eq(r.operation_key.clone())))?
        {
            if old.request_hash != request_hash {
                return Err(Error::new("twodrive.operation_conflict", "This operation key was used for a different upload."));
            }
            if old.state != "created" {
                return Err(Error::new("twodrive.upload_not_pending", "This upload is no longer pending."));
            }
            let node = tx.get::<NodeRow>(&old.node_id)?.ok_or_else(not_found)?;
            let file =
                node.pending_file_id.ok_or_else(|| Error::new("twodrive.upload_not_pending", "This upload is no longer pending."))?;
            return Ok((node, file, old));
        }
        let (node, file) = if let Some(replace_id) = r.replace_node_id {
            let (node, drive, _) = live_node(tx, replace_id, me, Role::Edit)?;
            if drive.kind == "mount" {
                return Err(unavailable());
            }
            if node.kind != "file" || node.file_id.is_none() {
                return Err(invalid("Only a ready file can be replaced."));
            }
            if node.pending_file_id.is_some() {
                return Err(Error::new("twodrive.upload_pending", "This file already has a pending replacement."));
            }
            if node.name_key != key || node.parent_id != Some(r.parent_id) {
                return Err(invalid("Replacement keeps the file's current parent and name. Rename separately."));
            }
            let file = FileId::new();
            tx.edit::<NodeRow>(&node.id, |n| {
                n.pending_file_id = Some(file);
                n.updated_at = tx.now();
                n.updated_by = me;
            })?;
            (tx.get::<NodeRow>(&node.id)?.ok_or_else(not_found)?, file)
        } else {
            let (parent, drive, _) = live_node(tx, r.parent_id, me, Role::Edit)?;
            if drive.kind == "mount" {
                return Err(unavailable());
            }
            if !matches!(parent.kind.as_str(), "root" | "folder") {
                return Err(invalid("A file must be uploaded into a folder."));
            }
            check_sibling(tx, parent.drive_id, Some(parent.id), &key, None)?;
            let file = FileId::new();
            let node = pending_file(&parent, name, key, me, file, mime.clone(), expected, tx.now());
            tx.insert(&node)?;
            (node, file)
        };
        let at = tx.now();
        let upload = UploadRow {
            id: Id::new(),
            user_id: me,
            node_id: node.id,
            operation,
            expected_size: expected,
            expected_mime: mime,
            state: "created".into(),
            created_at: at,
            expires_at: at + UPLOAD_LIFETIME,
            updated_at: at,
            error: None,
            operation_key: r.operation_key,
            request_hash,
        };
        tx.insert(&upload)?;
        if let Some(batch_id) = r.batch_id {
            if upload.operation != "create" {
                return Err(invalid("A replacement is not an entry in an upload batch."));
            }
            crate::batches::attach_upload(tx, me, batch_id, upload.id, &node)?;
        }
        Ok((node, file, upload))
    })
    .await?;
    let link = cx
        .files()
        .unfiltered("TwoDrive ACL checked before issuing an upload")
        .upload_link(&node, file, r.size, &upload.expected_mime)
        .await;
    match link {
        Ok(link) => Ok(TransferLink { upload_id: upload.id, url: link.url, headers: link.headers, expires_at: upload.expires_at }),
        Err(e) => {
            let id = upload.id;
            let _ = run(&cx, move |tx| {
                if let Some(mut upload) = tx.get::<UploadRow>(&id)? {
                    crate::batches::upload_failed(tx, &upload, "The upload link could not be created.")?;
                    upload.state = "failed".into();
                    upload.error = Some("upload_link_failed".into());
                    tx.edit::<UploadRow>(&id, |u| {
                        u.state = "failed".into();
                        u.error = Some("upload_link_failed".into());
                    })?;
                    if let Some(node) = tx.get::<NodeRow>(&upload.node_id)? {
                        if node.file_id.is_none() {
                            tx.delete::<NodeRow>(&node.id)?;
                        } else {
                            tx.edit::<NodeRow>(&node.id, |n| {
                                n.pending_file_id = None;
                            })?;
                        }
                    }
                }
                Ok(())
            })
            .await;
            Err(e)
        }
    }
}

async fn finish_upload(cx: Cx, r: FinishUpload) -> Result<NodeInfo> {
    enum Stage {
        Done(NodeInfo),
        Pending(UploadRow, NodeRow, FileId),
    }
    let me = cx.user()?;
    if crate::mounts::is_pending_upload(&cx, r.upload_id, me).await? {
        return crate::mounts::finish_upload(cx, r, me).await;
    }
    let stage = run(&cx, move |tx| {
        let upload = tx.get::<UploadRow>(&r.upload_id)?.ok_or_else(not_found)?;
        if upload.user_id != me {
            return Err(not_found());
        }
        let node = tx.get::<NodeRow>(&upload.node_id)?.ok_or_else(not_found)?;
        if upload.state == "ready" && node.file_id.is_some() {
            let role = node_role(tx, &node, me)?;
            return Ok(Stage::Done(node_info(tx, &node, role, me)?));
        }
        if upload.state != "created" {
            return Err(Error::new("twodrive.upload_not_pending", "This upload is not pending."));
        }
        if upload.expires_at < tx.now() {
            return Err(Error::new("twodrive.upload_expired", "This upload link has expired. Start the upload again."));
        }
        if upload.operation == "replace" {
            live_node(tx, node.id, me, Role::Edit)?;
        } else if let Some(parent) = node.parent_id {
            live_node(tx, parent, me, Role::Edit)?;
        } else {
            return Err(not_found());
        }
        let file = node.pending_file_id.ok_or_else(|| Error::new("twodrive.upload_not_pending", "This upload is not pending."))?;
        crate::batches::upload_finishing(tx, &upload)?;
        Ok(Stage::Pending(upload, node, file))
    })
    .await?;
    let Stage::Pending(upload, node, file) = stage else {
        let Stage::Done(info) = stage else { unreachable!() };
        return Ok(info);
    };
    cx.files().unfiltered("TwoDrive uploader and ACL checked before finish").finish(&node, file).await?;
    run(&cx, move |tx| {
        let current = tx.get::<UploadRow>(&upload.id)?.ok_or_else(not_found)?;
        let current_node = tx.get::<NodeRow>(&node.id)?.ok_or_else(not_found)?;
        if current.state == "ready" {
            let role = node_role(tx, &current_node, me)?;
            return node_info(tx, &current_node, role, me);
        }
        if current.state != "created" || current_node.pending_file_id != Some(file) {
            return Err(Error::new("twodrive.upload_not_pending", "This upload is not pending."));
        }
        let at = tx.now();
        tx.edit::<NodeRow>(&current_node.id, |n| {
            n.file_id = Some(file);
            n.pending_file_id = None;
            n.size = current.expected_size;
            n.mime = current.expected_mime.clone();
            n.state = "ready".into();
            n.updated_at = at;
            n.updated_by = me;
        })?;
        tx.edit::<UploadRow>(&current.id, |u| {
            u.state = "ready".into();
            u.updated_at = at;
            u.error = None;
        })?;
        let current_node = tx.get::<NodeRow>(&node.id)?.ok_or_else(not_found)?;
        crate::batches::upload_finished(tx, &current, &current_node)?;
        let role = node_role(tx, &current_node, me)?;
        node_info(tx, &current_node, role, me)
    })
    .await
}

async fn abort_upload(cx: Cx, r: AbortUpload) -> Result<UploadState> {
    let me = cx.user()?;
    if crate::mounts::is_pending_upload(&cx, r.upload_id, me).await? {
        return crate::mounts::abort_upload(cx, r, me).await;
    }
    run(&cx, move |tx| {
        let upload = tx.get::<UploadRow>(&r.upload_id)?.ok_or_else(not_found)?;
        if upload.user_id != me {
            return Err(not_found());
        }
        if upload.state == "ready" {
            return Ok(UploadState::Ready);
        }
        if upload.state == "cancelled" {
            return Ok(UploadState::Cancelled);
        }
        let node = tx.get::<NodeRow>(&upload.node_id)?;
        crate::batches::upload_cancelled(tx, &upload)?;
        tx.edit::<UploadRow>(&upload.id, |u| {
            u.state = "cancelled".into();
            u.updated_at = tx.now();
            u.error = None;
        })?;
        if let Some(node) = node {
            if node.file_id.is_none() {
                tx.delete::<NodeRow>(&node.id)?;
            } else {
                tx.edit::<NodeRow>(&node.id, |n| {
                    n.pending_file_id = None;
                    n.updated_at = tx.now();
                    n.updated_by = me;
                })?;
            }
        }
        Ok(UploadState::Cancelled)
    })
    .await
}

async fn signed(cx: &Cx, id: Id<Node>, image: Option<ImagePreview>, device: bool) -> Result<FileLink> {
    let me = cx.user()?;
    let (node, mounted) = run(cx, move |tx| {
        let (node, drive, _) = live_node(tx, id, me, Role::View)?;
        if node.kind != "file" || node.state != "ready" {
            return Err(not_found());
        }
        Ok((node, drive.kind == "mount"))
    })
    .await?;
    if mounted {
        // Native previews read original mounted bytes; there is no S3 thumbnail.
        return if device {
            crate::http::native_file_link(&cx, &node, image.is_none(), None)
        } else {
            crate::http::file_link(&cx, &node, image.is_none(), image)
        };
    }
    if device {
        let file = node.file_id.ok_or_else(not_found)?;
        let files = cx.files().unfiltered("TwoDrive ACL checked before issuing a device download");
        let url = match image {
            None => files.download_link(&node, file, &node.name).await?,
            Some(ImagePreview::Small) => files.image_link(&node, file, twodb_sdk::ImageSize::Small).await?,
            Some(ImagePreview::Large) => files.image_link(&node, file, twodb_sdk::ImageSize::Large).await?,
        };
        return Ok(FileLink {
            node_id: id,
            url,
            name: node.name,
            size: size(node.size)?,
            mime: node.mime,
            expires_at: cx.now() + LINK_LIFETIME,
        });
    }
    crate::http::file_link(&cx, &node, image.is_none(), image)
}

fn may_preview(node: &NodeRow) -> Result<()> {
    let safe_image = matches!(node.mime.as_str(), "image/jpeg" | "image/png" | "image/webp" | "image/gif");
    let safe_text = node.mime == "text/plain" || node.mime.starts_with("text/x-") || node.mime == "application/json";
    let safe_media = node.mime.starts_with("audio/") || node.mime.starts_with("video/") || node.mime == "application/pdf";
    if safe_image || safe_text || safe_media {
        Ok(())
    } else {
        Err(Error::new("twodrive.preview_unsupported", "This file can only be downloaded."))
    }
}

async fn download(cx: Cx, r: DownloadFile) -> Result<FileLink> {
    signed(&cx, r.node_id, None, false).await
}
async fn preview(cx: Cx, r: PreviewFile) -> Result<FileLink> {
    if r.image.is_some() {
        return signed(&cx, r.node_id, r.image, false).await;
    }
    let node = run(&cx, {
        let me = cx.user()?;
        move |tx| {
            let (node, _, _) = live_node(tx, r.node_id, me, Role::View)?;
            Ok(node)
        }
    })
    .await?;
    may_preview(&node)?;
    signed(&cx, r.node_id, None, false).await
}
