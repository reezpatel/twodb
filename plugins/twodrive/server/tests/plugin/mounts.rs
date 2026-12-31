//! Linux mount integration through the public plugin contract and browser routes.
use std::{fs, path::Path};
use twodb_sdk::{HttpRequest, Id, Result, http_types::Method};
use twodb_sdk_test::{Caller, TestKernel, user};
use twodrive::TwoDrive;
use twodrive_api::*;

struct T {
    k: TestKernel,
    host: tempfile::TempDir,
}
impl T {
    async fn start() -> Self {
        let host = tempfile::tempdir().unwrap();
        fs::write(host.path().join("existing.txt"), b"existing").unwrap();
        fs::create_dir(host.path().join("folder")).unwrap();
        fs::write(host.path().join("folder/old.txt"), b"old").unwrap();
        let roots = vec![twodb_mounts::RootConfig { name: "test".into(), path: host.path().into() }];
        let k = TestKernel::start_with_mounts(|k| k.plugin::<TwoDrive>(), roots).await;
        Self { k, host }
    }
    fn admin(&self) -> Caller<'_> {
        self.k.as_owner().super_admin()
    }
    fn member(&self) -> Caller<'_> {
        self.k.as_user("bob")
    }
    async fn mount(&self, mode: MountMode) -> MountInfo {
        self.admin().call(CreateMount { name: "NAS".into(), root: "test".into(), descendant: None, mode, scan_seconds: 60 }).await.unwrap()
    }
    async fn scan(&self) {
        let result = self.k.run_jobs().await;
        eprintln!("jobs: {result:?}");
        let mounts = self.admin().call(ListMounts {}).await.unwrap();
        eprintln!("mounts: {mounts:?}");
        assert!(result.iter().all(|(_, e)| e.is_none()), "{result:?}");
    }
    async fn list(&self, drive: Id<Drive>, parent: Option<Id<Node>>) -> Vec<NodeInfo> {
        self.member()
            .call(ListNodes {
                drive_id: parent.is_none().then_some(drive),
                parent_id: parent,
                sort: None,
                descending: false,
                cursor: None,
                limit: None,
            })
            .await
            .unwrap()
            .items
    }
    async fn signed_bytes(&self, name: &str, key: bool, request: HttpRequest) -> Result<Vec<u8>> {
        let signed = if key {
            twodb_kernel::SignedIn::ApiKey { key: twodb_sdk::ApiKeyId::new(), user: user(name) }
        } else {
            twodb_kernel::SignedIn::User(user(name))
        };
        let mut reply = self.k.kernel().http_from_outside("twodrive", signed, self.k.workspace().id(), request).await?;
        let mut out = Vec::new();
        while let Some(piece) = futures_util::StreamExt::next(&mut reply.body).await {
            out.extend_from_slice(&piece?);
        }
        if reply.status.is_success() {
            Ok(out)
        } else {
            Err(twodb_sdk::Error::internal(format!("{}: {}", reply.status, String::from_utf8_lossy(&out))))
        }
    }
    async fn bytes(&self, request: HttpRequest) -> Result<Vec<u8>> {
        let mut reply = self
            .k
            .kernel()
            .http_browser("twodrive", Some(twodb_kernel::SignedIn::User(user("bob"))), self.k.workspace().id(), request)
            .await?;
        let mut out = Vec::new();
        while let Some(piece) = futures_util::StreamExt::next(&mut reply.body).await {
            out.extend_from_slice(&piece?);
        }
        if reply.status.is_success() {
            Ok(out)
        } else {
            Err(twodb_sdk::Error::internal(format!("{}: {}", reply.status, String::from_utf8_lossy(&out))))
        }
    }
    async fn native_bytes(
        &self,
        name: &str,
        link: &str,
        range: Option<&str>,
        key: bool,
    ) -> Result<(twodb_sdk::http_types::StatusCode, Vec<u8>)> {
        let query = format!("ticket={}&native=1", link.strip_prefix("twodrive-native:").unwrap());
        let mut headers = twodb_sdk::http_types::HeaderMap::new();
        if let Some(range) = range {
            headers.insert(twodb_sdk::http_types::header::RANGE, range.parse().unwrap());
        }
        let signed = if key {
            twodb_kernel::SignedIn::ApiKey { key: twodb_sdk::ApiKeyId::new(), user: user(name) }
        } else {
            twodb_kernel::SignedIn::User(user(name))
        };
        let mut reply = self
            .k
            .kernel()
            .http_from_outside(
                "twodrive",
                signed,
                self.k.workspace().id(),
                HttpRequest {
                    method: Method::GET,
                    path: "/file/ticket".into(),
                    query,
                    headers,
                    browser_credential: None,
                    body: Box::pin(futures_util::stream::empty()),
                },
            )
            .await?;
        let mut bytes = Vec::new();
        while let Some(piece) = futures_util::StreamExt::next(&mut reply.body).await {
            bytes.extend_from_slice(&piece?);
        }
        Ok((reply.status, bytes))
    }
}
#[track_caller]
fn refused<X>(r: Result<X>, code: &str) {
    match r {
        Err(e) if e.code == code => {}
        Err(e) => panic!("{} instead of {code}: {e:?}", e.code),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}

#[tokio::test]
async fn mounted_files_are_indexed_streamed_and_changed_without_s3() {
    let t = T::start().await;
    let mount = t.mount(MountMode::Rw).await;
    t.scan().await;
    let drive = t.member().call(Start {}).await.unwrap().drives.into_iter().find(|d| d.id == mount.drive.id).unwrap();
    assert_eq!(drive.state, DriveState::Active);
    let files = t.list(drive.id, None).await;
    let folder = files.iter().find(|n| n.name == "folder").unwrap();
    let existing = files.iter().find(|n| n.name == "existing.txt").unwrap();
    assert_eq!(existing.size, 8);
    let link = t.member().call(DownloadFile { node_id: existing.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("bob", &link.url).await.unwrap(), b"existing");

    let new =
        t.member().call(CreateFolder { parent_id: drive.root_id, name: "created".into(), operation_key: "mkdir".into() }).await.unwrap();
    assert!(t.host.path().join("created").is_dir());
    let replay =
        t.member().call(CreateFolder { parent_id: drive.root_id, name: "created".into(), operation_key: "mkdir".into() }).await.unwrap();
    assert_eq!(replay.id, new.id);

    let link = t
        .member()
        .call(StartUpload {
            parent_id: new.id,
            name: "new.txt".into(),
            size: 6,
            mime: "text/plain".into(),
            replace_node_id: None,
            confirm_replace: None,
            batch_id: None,
            operation_key: "host-upload".into(),
        })
        .await
        .unwrap();
    assert!(link.url.starts_with("/api/b/twodrive/mount-upload/"));
    let request = HttpRequest {
        method: Method::PUT,
        path: format!("/mount-upload/{}", link.upload_id),
        query: link.url.split_once('?').unwrap().1.into(),
        headers: Default::default(),
        browser_credential: None,
        body: Box::pin(futures_util::stream::once(async { Ok(twodb_sdk::bytes::Bytes::from_static(b"newbye")) })),
    };
    assert_eq!(t.bytes(request).await.unwrap(), b"{\"ready\":true}");
    let file = t.member().call(FinishUpload { upload_id: link.upload_id, operation_key: "finish".into() }).await.unwrap();
    assert_eq!(file.state, NodeState::Ready);
    assert_eq!(fs::read(t.host.path().join("created/new.txt")).unwrap(), b"newbye");

    let replace = t
        .member()
        .call(StartUpload {
            parent_id: new.id,
            name: "new.txt".into(),
            size: 3,
            mime: "text/plain".into(),
            replace_node_id: Some(file.id),
            confirm_replace: Some(file.id),
            batch_id: None,
            operation_key: "host-replace".into(),
        })
        .await
        .unwrap();
    let request = HttpRequest {
        method: Method::PUT,
        path: format!("/mount-upload/{}", replace.upload_id),
        query: replace.url.split_once('?').unwrap().1.into(),
        headers: Default::default(),
        browser_credential: None,
        body: Box::pin(futures_util::stream::once(async { Ok(twodb_sdk::bytes::Bytes::from_static(b"new")) })),
    };
    t.bytes(request).await.unwrap();
    t.member().call(FinishUpload { upload_id: replace.upload_id, operation_key: "finish-replace".into() }).await.unwrap();
    assert_eq!(fs::read(t.host.path().join("created/new.txt")).unwrap(), b"new");

    t.member().call(RenameNode { node_id: new.id, name: "renamed".into(), operation_key: "rename".into() }).await.unwrap();
    assert!(t.host.path().join("renamed/new.txt").is_file());
    assert!(!t.host.path().join("created").exists());
    let removed = t
        .member()
        .call(DeleteNodes { node_ids: vec![file.id], mounted_permanent: true, operation_key: "delete-host".into() })
        .await
        .unwrap();
    assert_eq!(removed, 1);
    assert!(!t.host.path().join("renamed/new.txt").exists());
    assert!(t.host.path().join("renamed").exists());
    fs::rename(t.host.path().join("folder"), t.host.path().join("external")).unwrap();
    refused(
        t.member().call(RenameNode { node_id: folder.id, name: "bad".into(), operation_key: "other".into() }).await,
        "twodrive.mount_unavailable",
    );
}

#[tokio::test]
async fn read_only_mount_refuses_every_write_and_removal_keeps_host_bytes() {
    let t = T::start().await;
    let mount = t.mount(MountMode::Ro).await;
    t.scan().await;
    let existing = t.list(mount.drive.id, None).await.into_iter().find(|n| n.name == "existing.txt").unwrap();
    refused(
        t.member().call(CreateFolder { parent_id: mount.drive.root_id, name: "no".into(), operation_key: "ro-folder".into() }).await,
        "twodrive.mount_read_only",
    );
    refused(
        t.member()
            .call(StartUpload {
                parent_id: mount.drive.root_id,
                name: "no.txt".into(),
                size: 1,
                mime: "text/plain".into(),
                replace_node_id: None,
                confirm_replace: None,
                batch_id: None,
                operation_key: "ro-upload".into(),
            })
            .await,
        "twodrive.mount_read_only",
    );
    refused(
        t.member().call(DeleteNodes { node_ids: vec![existing.id], mounted_permanent: true, operation_key: "ro-delete".into() }).await,
        "twodrive.mount_read_only",
    );
    t.admin().call(RemoveMount { mount_id: mount.id, confirmation: "REMOVE MOUNT".into() }).await.unwrap();
    assert_eq!(fs::read(t.host.path().join("existing.txt")).unwrap(), b"existing");
    refused(t.member().call(DownloadFile { node_id: existing.id }).await, "twodrive.not_found");
}

#[tokio::test]
async fn mount_admin_requires_a_recent_super_admin_and_allowlisted_root() {
    let t = T::start().await;
    refused(
        t.member()
            .call(CreateMount { name: "No".into(), root: "test".into(), descendant: None, mode: MountMode::Ro, scan_seconds: 60 })
            .await,
        "forbidden",
    );
    refused(
        t.admin()
            .call(CreateMount { name: "No".into(), root: "other".into(), descendant: None, mode: MountMode::Ro, scan_seconds: 60 })
            .await,
        "twodrive.mount_unavailable",
    );
    refused(
        t.admin()
            .call(CreateMount {
                name: "No".into(),
                root: "test".into(),
                descendant: Some("../".into()),
                mode: MountMode::Ro,
                scan_seconds: 60,
            })
            .await,
        "twodrive.invalid_mount_path",
    );
    let root = Path::new("/");
    refused(
        t.admin()
            .call(CreateMount {
                name: "No".into(),
                root: root.to_str().unwrap().into(),
                descendant: None,
                mode: MountMode::Ro,
                scan_seconds: 60,
            })
            .await,
        "twodrive.mount_unavailable",
    );
}

#[tokio::test]
async fn mounted_files_support_public_links_archives_and_independent_copies() {
    let t = T::start().await;
    let mount = t.mount(MountMode::Rw).await;
    t.scan().await;
    let existing = t.list(mount.drive.id, None).await.into_iter().find(|n| n.name == "existing.txt").unwrap();
    let folder = t.list(mount.drive.id, None).await.into_iter().find(|n| n.name == "folder").unwrap();
    let public = t.member().call(CreatePublicLink { node_id: folder.id, expires_at: None }).await.unwrap();
    let credential = twodb_sdk::BrowserCredential::Public {
        workspace: t.k.workspace().id(),
        link_id: public.link.id.to_string(),
        secret: public.token.clone(),
    };
    let child = t.list(mount.drive.id, Some(folder.id)).await.into_iter().find(|n| n.name == "old.txt").unwrap();
    let request = HttpRequest {
        method: Method::GET,
        path: format!("/public/preview/{}", child.id),
        query: String::new(),
        headers: Default::default(),
        browser_credential: Some(credential),
        body: Box::pin(futures_util::stream::empty()),
    };
    assert_eq!(t.bytes(request).await.unwrap(), b"old");

    let archive = t
        .member()
        .call(CreateArchive { ids: vec![folder.id], name: "mounted.zip".into(), operation_key: "mount-archive".into() })
        .await
        .unwrap();
    assert!(t.k.run_jobs().await.iter().all(|(_, error)| error.is_none()));
    let ready = t.member().call(GetArchive { archive_id: archive.id }).await.unwrap();
    assert_eq!(ready.state, ArchiveState::Ready, "{ready:?}");
    let download = t.member().call(DownloadArchive { archive_id: archive.id }).await.unwrap();
    let zip = t.k.files().download(&download.url);
    assert!(zip.windows(b"old.txt".len()).any(|part| part == b"old.txt"));
    assert!(zip.windows(3).any(|part| part == b"old"));

    let personal = t.member().call(Start {}).await.unwrap().my_files;
    let copy = t
        .member()
        .call(CopyNodes {
            ids: vec![existing.id],
            destination_drive_id: personal.id,
            destination_parent_id: Some(personal.root_id),
            operation_key: "mount-out".into(),
        })
        .await
        .unwrap();
    assert!(t.k.run_jobs().await.iter().all(|(_, error)| error.is_none()));
    let copied = t.member().call(GetOperation { operation_id: copy.id }).await.unwrap();
    assert_eq!(copied.state, OperationState::Complete, "{copied:?}");
    let destination = t.list(personal.id, None).await.into_iter().find(|n| n.name == "existing.txt").unwrap();
    let link = t.member().call(DownloadFile { node_id: destination.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("bob", &link.url).await.unwrap(), b"existing");

    let incoming = t
        .member()
        .call(CopyNodes {
            ids: vec![destination.id],
            destination_drive_id: mount.drive.id,
            destination_parent_id: Some(folder.id),
            operation_key: "mount-in".into(),
        })
        .await
        .unwrap();
    assert!(t.k.run_jobs().await.iter().all(|(_, error)| error.is_none()));
    let incoming = t.member().call(GetOperation { operation_id: incoming.id }).await.unwrap();
    assert_eq!(incoming.state, OperationState::Complete, "{incoming:?}");
    assert_eq!(fs::read(t.host.path().join("folder/existing.txt")).unwrap(), b"existing");
    fs::write(t.host.path().join("folder/existing.txt"), b"host-only").unwrap();
    let link = t.member().call(DownloadFile { node_id: destination.id }).await.unwrap();
    assert_eq!(t.k.browser_bytes("bob", &link.url).await.unwrap(), b"existing");
}

#[tokio::test]
async fn native_mount_transfers_are_scoped_to_the_live_device_acl_and_ticket() {
    let t = T::start().await;
    let mount = t.mount(MountMode::Rw).await;
    t.scan().await;
    let existing = t.list(mount.drive.id, None).await.into_iter().find(|n| n.name == "existing.txt").unwrap();
    let ordinary = t.member().call(DownloadFile { node_id: existing.id }).await.unwrap();
    assert!(ordinary.url.starts_with("/api/b/twodrive/file/"), "browser behavior stays unchanged");
    assert_eq!(t.k.browser_bytes("bob", &ordinary.url).await.unwrap(), b"existing");
    refused(t.member().api_key().call(NativeDownloadFile { node_id: existing.id }).await, "interactive_only");
    let link = t.member().call(NativeDownloadFile { node_id: existing.id }).await.unwrap();
    assert!(link.url.starts_with("twodrive-native:"));
    let (status, bytes) = t.native_bytes("bob", &link.url, None, false).await.unwrap();
    assert_eq!(status, twodb_sdk::http_types::StatusCode::OK);
    assert_eq!(bytes, b"existing");
    let (status, bytes) = t.native_bytes("bob", &link.url, Some("bytes=1-3"), false).await.unwrap();
    assert_eq!(status, twodb_sdk::http_types::StatusCode::PARTIAL_CONTENT);
    assert_eq!(bytes, b"xis");
    let (status, _) = t.native_bytes("bob", &link.url, Some("bytes=1-3,5-6"), false).await.unwrap();
    assert!(!status.is_success());
    let error = t.native_bytes("asha", &link.url, None, false).await.unwrap_err();
    assert_eq!(error.code, "workspace.not_found");
    t.k.workspace().add_member(user("the owner"), user("asha")).await.unwrap();
    let borrowed = t.k.as_user("asha").call(NativeDownloadFile { node_id: existing.id }).await.unwrap();
    let (status, _) = t.native_bytes("asha", &borrowed.url, None, false).await.unwrap();
    assert!(status.is_success());
    t.k.workspace().remove_member(user("the owner"), user("asha")).await.unwrap();
    let error = t.native_bytes("asha", &borrowed.url, None, false).await.unwrap_err();
    assert_eq!(error.code, "workspace.not_found");
    let (status, _) = t.native_bytes("bob", &link.url, None, true).await.unwrap();
    assert!(!status.is_success());
    let mut changed = link.url.clone();
    let last = changed.pop().unwrap();
    changed.push(if last == '0' { '1' } else { '0' });
    let (status, _) = t.native_bytes("bob", &changed, None, false).await.unwrap();
    assert!(!status.is_success());
    t.k.wait(std::time::Duration::from_secs(301));
    let (status, _) = t.native_bytes("bob", &link.url, None, false).await.unwrap();
    assert!(!status.is_success());
}

#[tokio::test]
async fn native_mount_upload_uses_the_existing_atomic_writer_and_size_limits() {
    let t = T::start().await;
    let mount = t.mount(MountMode::Rw).await;
    t.scan().await;
    let request = StartUpload {
        parent_id: mount.drive.root_id,
        name: "native.txt".into(),
        size: 6,
        mime: "text/plain".into(),
        replace_node_id: None,
        confirm_replace: None,
        batch_id: None,
        operation_key: "native-upload".into(),
    };
    refused(t.member().api_key().call(NativeStartUpload { upload: request.clone() }).await, "interactive_only");
    let link = t.member().call(NativeStartUpload { upload: request }).await.unwrap();
    assert!(link.url.starts_with("/api/x/twodrive/mount-upload/"));
    let query = link.url.split_once('?').unwrap().1.to_owned();
    let send = |body: &'static [u8]| HttpRequest {
        method: Method::PUT,
        path: format!("/mount-upload/{}", link.upload_id),
        query: query.clone(),
        headers: Default::default(),
        browser_credential: None,
        body: Box::pin(futures_util::stream::once(async move { Ok(twodb_sdk::bytes::Bytes::from_static(body)) })),
    };
    let error = t.signed_bytes("bob", false, send(b"toolong")).await.unwrap_err();
    assert!(error.code.contains("twodrive.upload_size") || error.code == "internal", "{error:?}");
    assert!(!t.host.path().join("native.txt").exists());
    let bytes = t.signed_bytes("bob", false, send(b"native")).await.unwrap();
    assert_eq!(bytes, b"{\"ready\":true}");
    t.member().call(FinishUpload { upload_id: link.upload_id, operation_key: "native-finish".into() }).await.unwrap();
    assert_eq!(std::fs::read(t.host.path().join("native.txt")).unwrap(), b"native");
}
