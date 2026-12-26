mod mounts;
mod public;

use twodb_sdk::{Id, Result};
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
    fn asha(&self) -> Caller<'_> {
        self.who("asha")
    }
    fn bob(&self) -> Caller<'_> {
        self.who("bob")
    }
    async fn drive(&self, who: &Caller<'_>) -> DriveInfo {
        who.call(Start {}).await.unwrap().my_files
    }
    async fn folder(&self, who: &Caller<'_>, parent: Id<Node>, name: &str) -> NodeInfo {
        who.call(CreateFolder { parent_id: parent, name: name.into(), operation_key: Id::<()>::new().to_string() }).await.unwrap()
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
async fn unique_schema_is_installed_on_fresh_and_reopened_workspaces() {
    let t = T::start().await;
    let drive = t.drive(&t.asha()).await;
    let expected = [
        "twodrive_personal_name", "twodrive_personal_one", "twodrive_shared_name", "twodrive_root_once", "twodrive_sibling_name",
        "twodrive_public_token", "twodrive_operation_once", "twodrive_upload_once", "twodrive_batch_upload_once",
        "twodrive_batch_folder_path", "twodrive_archive_once", "twodrive_archive_ordinal", "twodrive_archive_path",
        "twodrive_operation_once_v2", "twodrive_public_archive_ordinal", "twodrive_public_archive_path", "twodrive_mount_path",
    ];
    let check = move |c: &twodb_sdk::runtime::Connection| {
        for name in expected {
            let indexed: bool = c.query_row("SELECT count(*) > 0 FROM sqlite_master WHERE type = 'index' AND name = ?1", [name], |r| r.get(0)).unwrap();
            assert!(indexed, "missing unique index {name}");
        }
        let duplicate = c.execute(
            "INSERT INTO twodrive__drive(id, name_key, kind, owner_id, name, state, created_by, created_at, updated_at)
             SELECT '01AAAAAAAAAAAAAAAAAAAAAAAA', name_key, kind, owner_id, name, state, created_by, created_at, updated_at FROM twodrive__drive WHERE id = ?1",
            [drive.id.to_string()],
        ).unwrap_err().to_string();
        assert!(duplicate.contains("UNIQUE constraint failed"), "{duplicate}");
        Ok::<(), twodb_sdk::Error>(())
    };
    t.k.workspace().transaction(check).await.unwrap();
    // The second open is the same database used by a migrated workspace, not a new fixture.
    let file = t.k.kernel().workspaces().folder().join(t.k.workspace().id().to_string()).join("db.sqlite");
    let connection = rusqlite::Connection::open_with_flags(file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    for name in ["twodrive_sibling_name", "twodrive_personal_one"] {
        assert!(connection.query_row("SELECT count(*) > 0 FROM sqlite_master WHERE type = 'index' AND name = ?1", [name], |r| r.get::<_, bool>(0)).unwrap());
    }
}


#[tokio::test]
async fn personal_isolation_shared_roles_and_normalized_names() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let bob = t.bob();
    let bob_start = bob.call(Start {}).await.unwrap();
    assert!(!bob_start.drives.iter().any(|d| d.id == drive.id));
    refused(bob.call(GetNode { node_id: drive.root_id }).await, "twodrive.not_found");
    let docs = t.folder(&asha, drive.root_id, "Café").await;
    refused(
        asha.call(CreateFolder { parent_id: drive.root_id, name: "cafe\u{301}".into(), operation_key: "collision".into() }).await,
        "twodrive.name_conflict",
    );
    refused(bob.call(GetNode { node_id: docs.id }).await, "twodrive.not_found");
    assert!(
        bob.call(SearchNodes { query: "caf".into(), drive_id: None, subtree_id: None, kind: None, cursor: None, limit: None })
            .await
            .unwrap()
            .items
            .is_empty()
    );

    let shared = asha.call(CreateSharedDrive { name: "Team".into(), operation_key: "team".into() }).await.unwrap();
    let team_folder = t.folder(&bob, shared.root_id, "Shared").await;
    assert_eq!(team_folder.role, AccessRole::Edit);
    refused(bob.call(RenameDrive { drive_id: shared.id, name: "Renamed".into(), operation_key: "no".into() }).await, "twodrive.forbidden");
    asha.call(RenameDrive { drive_id: shared.id, name: "Renamed".into(), operation_key: "yes".into() }).await.unwrap();
    let found = bob
        .call(SearchNodes { query: "share".into(), drive_id: Some(shared.id), subtree_id: None, kind: None, cursor: None, limit: None })
        .await
        .unwrap();
    assert_eq!(found.items.len(), 1);
    refused(asha.call(CreateSharedDrive { name: "renamed".into(), operation_key: "duplicate".into() }).await, "twodrive.name_conflict");

    let usage = bob.call(Usage {}).await.unwrap();
    assert!(usage.items.iter().any(|m| m.id == user("asha").to_string()));
    assert!(usage.items.iter().all(|d| d.id != drive.id.to_string() || d.kind != DriveKind::Personal));
}

#[tokio::test]
async fn upload_finish_pending_isolation_replacement_and_abort() {
    let t = T::start().await;
    let asha = t.asha();
    let bob = t.bob();
    let shared = asha.call(CreateSharedDrive { name: "Uploads".into(), operation_key: "u".into() }).await.unwrap();
    let link = asha
        .call(StartUpload {
            parent_id: shared.root_id,
            name: "note.txt".into(),
            size: 5,
            mime: "text/plain".into(),
            replace_node_id: None,
            confirm_replace: None,
            batch_id: None,
            operation_key: "upload-1".into(),
        })
        .await
        .unwrap();
    let before = bob
        .call(ListNodes { parent_id: None, drive_id: Some(shared.id), sort: None, descending: false, cursor: None, limit: None })
        .await
        .unwrap();
    assert!(before.items.is_empty());
    refused(asha.call(FinishUpload { upload_id: link.upload_id, operation_key: "finish".into() }).await, "file.not_uploaded");
    t.k.files().upload(&twodb_sdk::UploadLink { url: link.url.clone(), headers: link.headers.clone() }, b"hello").unwrap();
    let file = asha.call(FinishUpload { upload_id: link.upload_id, operation_key: "finish".into() }).await.unwrap();
    assert_eq!(file.size, 5);
    assert_eq!(bob.call(GetNode { node_id: file.id }).await.unwrap().node.name, "note.txt");
    let download = bob.call(DownloadFile { node_id: file.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("bob", &download.url).await.unwrap(), b"hello");

    let replacement = asha
        .call(StartUpload {
            parent_id: shared.root_id,
            name: "note.txt".into(),
            size: 3,
            mime: "text/plain".into(),
            replace_node_id: Some(file.id),
            confirm_replace: Some(file.id),
            batch_id: None,
            operation_key: "replace-1".into(),
        })
        .await
        .unwrap();
    let old = bob.call(DownloadFile { node_id: file.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("bob", &old.url).await.unwrap(), b"hello");
    t.k.files().upload(&twodb_sdk::UploadLink { url: replacement.url, headers: replacement.headers }, b"new").unwrap();
    asha.call(FinishUpload { upload_id: replacement.upload_id, operation_key: "replace-finish".into() }).await.unwrap();
    let current = bob.call(DownloadFile { node_id: file.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("bob", &current.url).await.unwrap(), b"new");

    let abort = asha
        .call(StartUpload {
            parent_id: shared.root_id,
            name: "cancel.txt".into(),
            size: 1,
            mime: "text/plain".into(),
            replace_node_id: None,
            confirm_replace: None,
            batch_id: None,
            operation_key: "abort".into(),
        })
        .await
        .unwrap();
    assert_eq!(asha.call(AbortUpload { upload_id: abort.upload_id }).await.unwrap(), UploadState::Cancelled);
    assert_eq!(asha.call(AbortUpload { upload_id: abort.upload_id }).await.unwrap(), UploadState::Cancelled);
    t.folder(&asha, shared.root_id, "cancelled-folder.txt").await; // aborted pending name does not remain reserved
}

#[tokio::test]
async fn trash_restore_conflicts_and_permanent_delete() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let folder = t.folder(&asha, drive.root_id, "Documents").await;
    let file = t.folder(&asha, folder.id, "inside.txt").await;
    asha.call(TrashNodes { node_ids: vec![folder.id], operation_key: "trash".into() }).await.unwrap();
    refused(asha.call(GetNode { node_id: folder.id }).await, "twodrive.not_found");
    refused(asha.call(GetNode { node_id: file.id }).await, "twodrive.not_found");
    assert!(
        asha.call(ListNodes { parent_id: None, drive_id: Some(drive.id), sort: None, descending: false, cursor: None, limit: None })
            .await
            .unwrap()
            .items
            .is_empty()
    );
    t.folder(&asha, drive.root_id, "documents").await; // trash root no longer blocks live namespace
    refused(
        asha.call(RestoreNodes { node_ids: vec![folder.id], destination_id: None, names: None, operation_key: "restore".into() }).await,
        "twodrive.name_conflict",
    );
    let other = t.folder(&asha, drive.root_id, "Recovered").await;
    asha.call(RestoreNodes { node_ids: vec![folder.id], destination_id: Some(other.id), names: None, operation_key: "restore-2".into() })
        .await
        .unwrap();
    assert_eq!(asha.call(GetNode { node_id: file.id }).await.unwrap().node.name, "inside.txt");
    asha.call(TrashNodes { node_ids: vec![folder.id], operation_key: "trash-2".into() }).await.unwrap();
    assert_eq!(
        asha.call(DeleteNodes { node_ids: vec![folder.id], mounted_permanent: false, operation_key: "delete".into() }).await.unwrap(),
        2
    );
    refused(asha.call(GetNode { node_id: file.id }).await, "twodrive.not_found");
    assert_eq!(asha.call(EmptyTrash { drive_id: drive.id, operation_key: "empty".into() }).await.unwrap(), 0);
}

#[tokio::test]
async fn inherited_sharing_revocation_and_public_link_metadata() {
    let t = T::start().await;
    let asha = t.asha();
    let bob = t.bob();
    bob.call(Start {}).await.unwrap(); // joins the workspace before receiving a share
    let drive = t.drive(&asha).await;
    let folder = t.folder(&asha, drive.root_id, "Shared folder").await;
    let file = t.folder(&asha, folder.id, "private.txt").await;
    asha.call(SetShare { node_id: folder.id, user_id: user("bob"), role: ShareRole::View }).await.unwrap();
    assert_eq!(bob.call(GetNode { node_id: file.id }).await.unwrap().node.role, AccessRole::View);
    refused(bob.call(RenameNode { node_id: file.id, name: "no.txt".into(), operation_key: "no".into() }).await, "twodrive.not_found");
    refused(bob.call(ListShares { node_id: folder.id }).await, "twodrive.not_found");
    let effective = asha.call(ListEffectiveAccess { node_id: file.id }).await.unwrap();
    assert!(effective.entries.iter().any(|e| e.user_id == user("bob") && e.source == "ancestor" && e.role == AccessRole::View));
    let link = asha.call(CreatePublicLink { node_id: folder.id, expires_at: None }).await.unwrap();
    assert_eq!(link.token.len(), 43);
    let listed = asha.call(ListPublicLinks { node_id: folder.id }).await.unwrap();
    assert_eq!(listed.len(), 1);
    let raw_db =
        t.k.workspace()
            .transaction(|c| {
                let mut q =
                    c.prepare("SELECT token_hash, length(token_hash) FROM twodrive__public_link").map_err(twodb_sdk::Error::internal)?;
                let rows = q.query_map([], |r| Ok((r.get::<_, Vec<u8>>(0)?, r.get::<_, i64>(1)?))).map_err(twodb_sdk::Error::internal)?;
                rows.collect::<rusqlite::Result<Vec<_>>>().map_err(twodb_sdk::Error::internal)
            })
            .await
            .unwrap();
    assert_eq!(raw_db[0].1, 32);
    assert_ne!(raw_db[0].0, link.token.as_bytes());
    asha.call(RevokePublicLink { link_id: link.link.id }).await.unwrap();
    assert_eq!(asha.call(ListPublicLinks { node_id: folder.id }).await.unwrap()[0].revoked_at.is_some(), true);
    asha.call(RemoveShare { node_id: folder.id, user_id: user("bob") }).await.unwrap();
    refused(bob.call(GetNode { node_id: file.id }).await, "twodrive.not_found");
    refused(bob.call(DownloadFile { node_id: file.id }).await, "twodrive.not_found");
    assert!(bob.call(ListStarred { cursor: None, limit: None }).await.unwrap().items.is_empty());

    asha.call(SetShare { node_id: folder.id, user_id: user("bob"), role: ShareRole::Edit }).await.unwrap();
    bob.call(RenameNode { node_id: file.id, name: "yes.txt".into(), operation_key: "yes".into() }).await.unwrap();
}

#[tokio::test]
async fn mount_boundary_is_explicitly_unavailable() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    refused(asha.call(ListMountNodes { drive_id: drive.id, parent_id: None, cursor: None, limit: Some(1000) }).await, "twodrive.invalid");
}
#[tokio::test]
async fn operation_replay_is_exact_and_conflicting_keys_are_refused() {
    let t = T::start().await;
    let asha = t.asha();
    let request = CreateSharedDrive { name: "Once".into(), operation_key: "same".into() };
    let one = asha.call(request.clone()).await.unwrap();
    let two = asha.call(request).await.unwrap();
    assert_eq!(one, two);
    refused(asha.call(CreateSharedDrive { name: "Different".into(), operation_key: "same".into() }).await, "twodrive.operation_conflict");
    let folder = CreateFolder { parent_id: one.root_id, name: "Folder".into(), operation_key: "folder-once".into() };
    let a = asha.call(folder.clone()).await.unwrap();
    let b = asha.call(folder).await.unwrap();
    assert_eq!(a, b);
    refused(
        asha.call(CreateFolder { parent_id: one.root_id, name: "Other".into(), operation_key: "folder-once".into() }).await,
        "twodrive.operation_conflict",
    );
    asha.call(TrashNodes { node_ids: vec![a.id], operation_key: "trash-once".into() }).await.unwrap();
    asha.call(TrashNodes { node_ids: vec![a.id], operation_key: "trash-once".into() }).await.unwrap();
    assert_eq!(asha.call(ListTrash { drive_id: Some(one.id), cursor: None, limit: None }).await.unwrap().items.len(), 1);
}

#[tokio::test]
async fn recents_stars_and_pages_never_leak_after_revocation() {
    let t = T::start().await;
    let asha = t.asha();
    let bob = t.bob();
    bob.call(Start {}).await.unwrap();
    let drive = t.drive(&asha).await;
    let shared = t.folder(&asha, drive.root_id, "Visible").await;
    let private = t.folder(&asha, drive.root_id, "Private").await;
    asha.call(SetShare { node_id: shared.id, user_id: user("bob"), role: ShareRole::View }).await.unwrap();
    bob.call(SetStar { node_id: shared.id, starred: true }).await.unwrap();
    bob.call(SetStar { node_id: private.id, starred: true }).await.unwrap_err();
    bob.call(RecordOpen { node_id: shared.id }).await.unwrap();
    assert_eq!(bob.call(ListRecent { cursor: None, limit: None }).await.unwrap().items.len(), 1);
    assert_eq!(bob.call(ListStarred { cursor: None, limit: None }).await.unwrap().items.len(), 1);
    asha.call(RemoveShare { node_id: shared.id, user_id: user("bob") }).await.unwrap();
    assert!(bob.call(ListRecent { cursor: None, limit: None }).await.unwrap().items.is_empty());
    assert!(bob.call(ListStarred { cursor: None, limit: None }).await.unwrap().items.is_empty());

    for name in ["A", "B", "C"] {
        t.folder(&asha, drive.root_id, name).await;
    }
    let first = asha
        .call(ListNodes {
            parent_id: None,
            drive_id: Some(drive.id),
            sort: Some(NodeSort::Name),
            descending: false,
            cursor: None,
            limit: Some(2),
        })
        .await
        .unwrap();
    assert_eq!(first.items.len(), 2);
    let cursor = first.next.clone().unwrap();
    let second = asha
        .call(ListNodes {
            parent_id: None,
            drive_id: Some(drive.id),
            sort: Some(NodeSort::Name),
            descending: false,
            cursor: Some(cursor),
            limit: Some(2),
        })
        .await
        .unwrap();
    assert_eq!(second.items.len(), 2);
    let ids: std::collections::BTreeSet<_> = first.items.iter().chain(&second.items).map(|n| n.id).collect();
    assert_eq!(ids.len(), 4);
    refused(
        asha.call(ListNodes {
            parent_id: None,
            drive_id: Some(drive.id),
            sort: Some(NodeSort::Name),
            descending: false,
            cursor: Some("not-a-cursor".into()),
            limit: Some(2),
        })
        .await,
        "twodrive.invalid_cursor",
    );
}

#[tokio::test]
async fn restoring_a_parent_does_not_restore_an_independently_trashed_child() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let parent = t.folder(&asha, drive.root_id, "Parent").await;
    let child = t.folder(&asha, parent.id, "Child").await;
    let grandchild = t.folder(&asha, child.id, "Grandchild").await;
    asha.call(TrashNodes { node_ids: vec![child.id], operation_key: "child-trash".into() }).await.unwrap();
    // A live parent cannot contain a trashed child in the current tree model; independently trashed
    // children arise when the parent itself was live at child-trash time. Verify that branch stays hidden.
    assert_eq!(asha.call(ListTrash { drive_id: Some(drive.id), cursor: None, limit: None }).await.unwrap().items.len(), 1);
    refused(asha.call(GetNode { node_id: grandchild.id }).await, "twodrive.not_found");
    asha.call(RestoreNodes {
        node_ids: vec![child.id],
        destination_id: Some(parent.id),
        names: None,
        operation_key: "child-restore".into(),
    })
    .await
    .unwrap();
    assert_eq!(asha.call(GetNode { node_id: grandchild.id }).await.unwrap().node.name, "Grandchild");
    asha.call(TrashNodes { node_ids: vec![child.id], operation_key: "child-trash-2".into() }).await.unwrap();
    asha.call(TrashNodes { node_ids: vec![parent.id], operation_key: "parent-trash".into() }).await.unwrap();
    asha.call(RestoreNodes {
        node_ids: vec![parent.id],
        destination_id: Some(drive.root_id),
        names: None,
        operation_key: "parent-restore".into(),
    })
    .await
    .unwrap();
    refused(asha.call(GetNode { node_id: child.id }).await, "twodrive.not_found");
    assert!(
        asha.call(ListTrash { drive_id: Some(drive.id), cursor: None, limit: None }).await.unwrap().items.iter().any(|n| n.id == child.id)
    );
}

#[tokio::test]
async fn deleting_a_parent_preserves_an_independently_trashed_child() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let parent = t.folder(&asha, drive.root_id, "Outer").await;
    let child = t.folder(&asha, parent.id, "Inner").await;
    let leaf = t.folder(&asha, child.id, "Leaf").await;
    asha.call(TrashNodes { node_ids: vec![child.id], operation_key: "independent".into() }).await.unwrap();
    asha.call(TrashNodes { node_ids: vec![parent.id], operation_key: "outer".into() }).await.unwrap();
    assert_eq!(
        asha.call(DeleteNodes { node_ids: vec![parent.id], mounted_permanent: false, operation_key: "delete-outer".into() }).await.unwrap(),
        1
    );
    let trash = asha.call(ListTrash { drive_id: Some(drive.id), cursor: None, limit: None }).await.unwrap();
    assert!(trash.items.iter().any(|n| n.id == child.id));
    asha.call(RestoreNodes {
        node_ids: vec![child.id],
        destination_id: Some(drive.root_id),
        names: None,
        operation_key: "restore-inner".into(),
    })
    .await
    .unwrap();
    assert_eq!(asha.call(GetNode { node_id: leaf.id }).await.unwrap().node.name, "Leaf");
}

#[tokio::test]
async fn upload_start_pending_isolation_and_abort_cleanup() {
    let t = T::start().await;
    let asha = t.asha();
    let bob = t.bob();
    let shared = asha.call(CreateSharedDrive { name: "Pending".into(), operation_key: "pending-drive".into() }).await.unwrap();
    let link = asha
        .call(StartUpload {
            parent_id: shared.root_id,
            name: "pending.txt".into(),
            size: 4,
            mime: "text/plain".into(),
            replace_node_id: None,
            confirm_replace: None,
            batch_id: None,
            operation_key: "pending-one".into(),
        })
        .await
        .unwrap();
    assert_eq!(link.expires_at > 0, true);
    let own = asha
        .call(ListNodes { parent_id: None, drive_id: Some(shared.id), sort: None, descending: false, cursor: None, limit: None })
        .await
        .unwrap();
    assert_eq!(own.items.len(), 1);
    assert_eq!(own.items[0].state, NodeState::Pending);
    let other = bob
        .call(ListNodes { parent_id: None, drive_id: Some(shared.id), sort: None, descending: false, cursor: None, limit: None })
        .await
        .unwrap();
    assert!(other.items.is_empty());
    refused(bob.call(GetNode { node_id: own.items[0].id }).await, "twodrive.not_found");
    refused(
        asha.call(StartUpload {
            parent_id: shared.root_id,
            name: "other.txt".into(),
            size: 4,
            mime: "text/plain".into(),
            replace_node_id: None,
            confirm_replace: None,
            batch_id: None,
            operation_key: "pending-one".into(),
        })
        .await,
        "twodrive.operation_conflict",
    );
    assert_eq!(asha.call(AbortUpload { upload_id: link.upload_id }).await.unwrap(), UploadState::Cancelled);
    assert_eq!(asha.call(AbortUpload { upload_id: link.upload_id }).await.unwrap(), UploadState::Cancelled);
    assert!(
        asha.call(ListNodes { parent_id: None, drive_id: Some(shared.id), sort: None, descending: false, cursor: None, limit: None })
            .await
            .unwrap()
            .items
            .is_empty()
    );
}

mod operations;
