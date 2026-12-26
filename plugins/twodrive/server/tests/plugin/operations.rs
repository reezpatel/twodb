//! Core operations integration tests. These intentionally use only public method calls.

use twodb_sdk::{Id, Result, UploadLink};
use twodb_sdk_test::{Caller, TestKernel, user};
use twodrive::TwoDrive;
use twodrive_api::*;

struct T {
    k: TestKernel,
}
impl T {
    async fn start() -> Self {
        Self { k: TestKernel::start(|k| k.plugin::<TwoDrive>()).await }
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name)
    }
    async fn drive(&self, who: &Caller<'_>) -> DriveInfo {
        who.call(Start {}).await.unwrap().my_files
    }
    async fn folder(&self, who: &Caller<'_>, parent: Id<Node>, name: &str) -> NodeInfo {
        who.call(CreateFolder { parent_id: parent, name: name.into(), operation_key: Id::<()>::new().to_string() }).await.unwrap()
    }
    async fn file(&self, who: &Caller<'_>, parent: Id<Node>, name: &str, bytes: &'static [u8]) -> NodeInfo {
        self.file_with_key(who, parent, name, bytes, Id::<()>::new().to_string(), None).await
    }
    async fn file_with_key(
        &self,
        who: &Caller<'_>,
        parent: Id<Node>,
        name: &str,
        bytes: &'static [u8],
        key: String,
        batch: Option<Id<Batch>>,
    ) -> NodeInfo {
        let link = who
            .call(StartUpload {
                parent_id: parent,
                name: name.into(),
                size: bytes.len() as u64,
                mime: "text/plain".into(),
                batch_id: batch,
                replace_node_id: None,
                confirm_replace: None,
                operation_key: key.clone(),
            })
            .await
            .unwrap();
        self.k.files().upload(&UploadLink { url: link.url, headers: link.headers }, bytes).unwrap();
        who.call(FinishUpload { upload_id: link.upload_id, operation_key: key }).await.unwrap()
    }
}

#[track_caller]
fn refused<X>(r: Result<X>, code: &str) {
    match r {
        Err(e) if e.code == code => {}
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}

#[tokio::test]
async fn move_is_metadata_atomic_and_copy_has_independent_bytes_without_acl() {
    let t = T::start().await;
    let asha = t.who("asha");
    let bob = t.who("bob");
    let drive = t.drive(&asha).await;
    let destination = t.folder(&asha, drive.root_id, "Destination").await;
    let source = t.folder(&asha, drive.root_id, "Source").await;
    let nested = t.folder(&asha, source.id, "Nested").await;
    let file = t.file(&asha, nested.id, "note.txt", b"first").await;
    let _ = t.drive(&bob).await;
    asha.call(SetShare { node_id: source.id, user_id: user("bob"), role: ShareRole::Edit }).await.unwrap();

    let copy = asha
        .call(CopyNodes {
            ids: vec![source.id],
            destination_drive_id: drive.id,
            destination_parent_id: Some(destination.id),
            operation_key: "copy-source".into(),
        })
        .await
        .unwrap();
    assert_eq!(copy.state, OperationState::Queued);
    assert!(t.k.run_jobs().await.iter().all(|(_, error)| error.is_none()));
    let copy = asha.call(GetOperation { operation_id: copy.id }).await.unwrap();
    assert_eq!(copy.state, OperationState::Complete);
    assert_eq!(copy.done, 3);
    assert_eq!(copy.total, 3);
    assert_eq!(copy.bytes_done, 5);
    let copied =
        asha.call(GetNode { node_id: Id::derived("twodrive.copy.node", &format!("{}/{}", copy.id, source.id)) }).await.unwrap().node;
    let copied_nested =
        asha.call(GetNode { node_id: Id::derived("twodrive.copy.node", &format!("{}/{}", copy.id, nested.id)) }).await.unwrap().node;
    let copied_file = asha
        .call(ListNodes { parent_id: Some(copied_nested.id), drive_id: None, sort: None, descending: false, cursor: None, limit: None })
        .await
        .unwrap()
        .items
        .into_iter()
        .find(|n| n.name == "note.txt")
        .unwrap();
    assert_ne!(copied_file.id, file.id);
    assert_eq!(copied_nested.parent_id, Some(copied.id));
    refused(bob.call(GetNode { node_id: copied_file.id }).await, "twodrive.not_found");
    assert!(asha.call(ListShares { node_id: copied.id }).await.unwrap().items.is_empty());
    let first = asha.call(DownloadFile { node_id: copied_file.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("asha", &first.url).await.unwrap(), b"first");

    // Replacement of the source does not mutate the copied file's FileId or bytes.
    let link = asha
        .call(StartUpload {
            parent_id: nested.id,
            name: "note.txt".into(),
            size: 6,
            mime: "text/plain".into(),
            batch_id: None,
            replace_node_id: Some(file.id),
            confirm_replace: Some(file.id),
            operation_key: "replace-source".into(),
        })
        .await
        .unwrap();
    t.k.files().upload(&UploadLink { url: link.url, headers: link.headers }, b"second").unwrap();
    asha.call(FinishUpload { upload_id: link.upload_id, operation_key: "replace-source-finish".into() }).await.unwrap();
    let after = asha.call(DownloadFile { node_id: copied_file.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("asha", &after.url).await.unwrap(), b"first");

    asha.call(RenameNode { node_id: source.id, name: "Original source".into(), operation_key: "rename-source".into() }).await.unwrap();
    let moved = asha
        .call(MoveNodes {
            ids: vec![copied.id],
            destination_drive_id: drive.id,
            destination_parent_id: Some(drive.root_id),
            operation_key: "move-copy".into(),
        })
        .await
        .unwrap();
    assert_eq!(moved.state, OperationState::Complete);
    assert_eq!(moved.done, 3);
    let moved_copy = asha.call(GetNode { node_id: copied.id }).await.unwrap().node;
    assert_eq!(moved_copy.parent_id, Some(drive.root_id));
    assert_eq!(asha.call(GetNode { node_id: copied_file.id }).await.unwrap().node.parent_id, Some(copied_nested.id));
    let replay = asha
        .call(MoveNodes {
            ids: vec![copied.id],
            destination_drive_id: drive.id,
            destination_parent_id: Some(drive.root_id),
            operation_key: "move-copy".into(),
        })
        .await
        .unwrap();
    assert_eq!(replay, moved);
}

#[tokio::test]
async fn move_refuses_cycles_and_revoked_copy_sources_fail_without_leaking_bytes() {
    let t = T::start().await;
    let asha = t.who("asha");
    let bob = t.who("bob");
    let drive = t.drive(&asha).await;
    let source = t.folder(&asha, drive.root_id, "Private").await;
    let child = t.folder(&asha, source.id, "Child").await;
    refused(
        asha.call(MoveNodes {
            ids: vec![source.id],
            destination_drive_id: drive.id,
            destination_parent_id: Some(child.id),
            operation_key: "cycle".into(),
        })
        .await,
        "twodrive.invalid",
    );
    let file = t.file(&asha, source.id, "secret.txt", b"secret").await;
    let _ = t.drive(&bob).await;
    asha.call(SetShare { node_id: source.id, user_id: user("bob"), role: ShareRole::View }).await.unwrap();
    let operation = bob
        .call(CopyNodes {
            ids: vec![source.id],
            destination_drive_id: t.drive(&bob).await.id,
            destination_parent_id: None,
            operation_key: "bob-copy".into(),
        })
        .await
        .unwrap();
    asha.call(RemoveShare { node_id: source.id, user_id: user("bob") }).await.unwrap();
    let _ = t.k.run_jobs().await;
    let failed = bob.call(GetOperation { operation_id: operation.id }).await.unwrap();
    assert_eq!(failed.state, OperationState::Failed);
    refused(bob.call(DownloadFile { node_id: file.id }).await, "twodrive.not_found");
    refused(asha.call(GetOperation { operation_id: operation.id }).await, "twodrive.not_found");
}

#[tokio::test]
async fn durable_batches_track_uploads_and_only_reuse_same_batch_folders() {
    let t = T::start().await;
    let asha = t.who("asha");
    let bob = t.who("bob");
    let drive = t.drive(&asha).await;
    let batch = asha
        .call(CreateBatch { drive_id: drive.id, destination_parent_id: None, expected_files: 1, expected_folders: 1, expected_bytes: 4 })
        .await
        .unwrap();
    assert_eq!(batch.pending, 1);
    refused(bob.call(GetBatch { batch_id: batch.id }).await, "twodrive.not_found");
    let folder = asha
        .call(EnsureFolder {
            drive_id: drive.id,
            parent_id: None,
            name: "Nested".into(),
            batch_id: batch.id,
            operation_key: "folder-one".into(),
        })
        .await
        .unwrap();
    let again = asha
        .call(EnsureFolder {
            drive_id: drive.id,
            parent_id: None,
            name: "nested".into(),
            batch_id: batch.id,
            operation_key: "folder-two".into(),
        })
        .await
        .unwrap();
    assert_eq!(folder.id, again.id);
    let other = asha
        .call(CreateBatch { drive_id: drive.id, destination_parent_id: None, expected_files: 0, expected_folders: 1, expected_bytes: 0 })
        .await
        .unwrap();
    refused(
        asha.call(EnsureFolder {
            drive_id: drive.id,
            parent_id: None,
            name: "Nested".into(),
            batch_id: other.id,
            operation_key: "other-folder".into(),
        })
        .await,
        "twodrive.name_conflict",
    );
    refused(
        asha.call(StartUpload {
            parent_id: folder.id,
            name: "note.txt".into(),
            size: 4,
            mime: "text/plain".into(),
            batch_id: Some(other.id),
            replace_node_id: None,
            confirm_replace: None,
            operation_key: "wrong-batch".into(),
        })
        .await,
        "twodrive.invalid",
    );
    // A failed attempt in another batch did not create a pending upload. Use the declared batch.
    let file = t.file_with_key(&asha, folder.id, "note.txt", b"data", "batched-file".into(), Some(batch.id)).await;
    assert_eq!(file.size, 4);
    let done = asha.call(GetBatch { batch_id: batch.id }).await.unwrap();
    assert_eq!(done.state, OperationState::Complete);
    assert_eq!(done.ready, 1);
    assert_eq!(done.pending, 0);
    assert_eq!(done.bytes_done, 4);
    assert!(done.entries.iter().any(|e| e.relative_path == "Nested/note.txt" && e.state == BatchEntryState::Ready));
    assert_eq!(asha.call(ListBatches { cursor: None, limit: Some(1) }).await.unwrap().items.len(), 1);

    let abort_batch = asha
        .call(CreateBatch { drive_id: drive.id, destination_parent_id: None, expected_files: 1, expected_folders: 0, expected_bytes: 1 })
        .await
        .unwrap();
    let link = asha
        .call(StartUpload {
            parent_id: drive.root_id,
            name: "abort.txt".into(),
            size: 1,
            mime: "text/plain".into(),
            batch_id: Some(abort_batch.id),
            replace_node_id: None,
            confirm_replace: None,
            operation_key: "abort-batch-file".into(),
        })
        .await
        .unwrap();
    asha.call(AbortUpload { upload_id: link.upload_id }).await.unwrap();
    let aborted = asha.call(GetBatch { batch_id: abort_batch.id }).await.unwrap();
    assert_eq!(aborted.state, OperationState::Cancelled);
    assert_eq!(aborted.cancelled, 1);
}

#[tokio::test]
async fn archive_is_a_real_private_zip_and_cancellation_has_no_partial_download() {
    let t = T::start().await;
    let asha = t.who("asha");
    let bob = t.who("bob");
    let drive = t.drive(&asha).await;
    let folder = t.folder(&asha, drive.root_id, "Café").await;
    let _empty = t.folder(&asha, folder.id, "Empty").await;
    let one = t.file(&asha, folder.id, "hello.txt", b"hello").await;
    let two = t.file(&asha, drive.root_id, "hello.txt", b"world").await;
    let archive = asha
        .call(CreateArchive { ids: vec![folder.id, two.id], name: "Receipts.zip".into(), operation_key: "archive-one".into() })
        .await
        .unwrap();
    assert_eq!(archive.files_total, 2);
    assert_eq!(archive.bytes_total, 10);
    assert!(t.k.run_jobs().await.iter().all(|(_, error)| error.is_none()));
    let ready = asha.call(GetArchive { archive_id: archive.id }).await.unwrap();
    assert_eq!(ready.state, ArchiveState::Ready);
    assert_eq!(ready.files_done, 2);
    let link = asha.call(DownloadArchive { archive_id: archive.id }).await.unwrap();
    assert_eq!(link.name, "Receipts.zip");
    let zip = t.k.files().download(&link.url);
    assert_eq!(&zip[..4], b"PK\x03\x04");
    assert!(zip.windows(5).any(|w| w == b"hello"));
    assert!(zip.windows(5).any(|w| w == b"world"));
    assert!(String::from_utf8_lossy(&zip).contains("Café/hello.txt"));
    assert!(String::from_utf8_lossy(&zip).contains("Café/Empty/"));
    assert!(String::from_utf8_lossy(&zip).contains("hello.txt"));
    assert!(zip.windows(4).any(|w| w == b"PK\x05\x06"));
    refused(bob.call(GetArchive { archive_id: archive.id }).await, "twodrive.not_found");
    refused(bob.call(DownloadArchive { archive_id: archive.id }).await, "twodrive.not_found");
    let replay = asha
        .call(CreateArchive { ids: vec![folder.id, two.id], name: "Receipts.zip".into(), operation_key: "archive-one".into() })
        .await
        .unwrap();
    assert_eq!(replay.id, archive.id);
    refused(
        asha.call(CreateArchive { ids: vec![one.id], name: "Different".into(), operation_key: "archive-one".into() }).await,
        "twodrive.operation_conflict",
    );

    let cancelled =
        asha.call(CreateArchive { ids: vec![one.id], name: "Stop".into(), operation_key: "archive-stop".into() }).await.unwrap();
    let cancelled = asha.call(CancelArchive { archive_id: cancelled.id }).await.unwrap();
    assert_eq!(cancelled.state, ArchiveState::Cancelled);
    let _ = t.k.run_jobs().await;
    refused(asha.call(DownloadArchive { archive_id: cancelled.id }).await, "twodrive.archive_unavailable");
    let resolved = asha.call(ResolveDriveFile { node_id: one.id }).await.unwrap();
    assert_eq!(resolved.file_id.to_string().len(), 26);
    refused(bob.call(ResolveDriveFile { node_id: one.id }).await, "twodrive.not_found");
}

#[tokio::test]
async fn operation_cancellation_and_empty_batches_are_durable() {
    let t = T::start().await;
    let asha = t.who("asha");
    let drive = t.drive(&asha).await;
    let folder = t.folder(&asha, drive.root_id, "Queued").await;
    let other = t.folder(&asha, drive.root_id, "Other destination").await;
    let operation = asha
        .call(CopyNodes {
            ids: vec![folder.id],
            destination_drive_id: drive.id,
            destination_parent_id: Some(other.id),
            operation_key: "cancel-copy".into(),
        })
        .await
        .unwrap();
    let cancelled = asha.call(CancelOperation { operation_id: operation.id }).await.unwrap();
    assert_eq!(cancelled.state, OperationState::Cancelled);
    let _ = t.k.run_jobs().await;
    assert_eq!(asha.call(GetOperation { operation_id: operation.id }).await.unwrap().state, OperationState::Cancelled);
    assert!(asha.call(ListOperations { cursor: None, limit: Some(1) }).await.unwrap().items.iter().any(|o| o.id == operation.id));
    refused(asha.call(ListOperations { cursor: Some("bad".into()), limit: None }).await, "twodrive.invalid_cursor");

    let empty = asha
        .call(CreateBatch { drive_id: drive.id, destination_parent_id: None, expected_files: 0, expected_folders: 0, expected_bytes: 0 })
        .await
        .unwrap();
    assert_eq!(empty.state, OperationState::Complete);
    assert_eq!(empty.pending, 0);
}
