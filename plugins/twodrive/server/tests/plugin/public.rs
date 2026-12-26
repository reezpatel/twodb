//! Anonymous TwoDrive HTTP through the same browser handler used by the server edge.
//!
//! These tests use only the memory storage backend. The public secret is passed in the dedicated
//! `BrowserCredential`, just as the edge constructs it after stripping cookies and authorization.
use std::collections::BTreeMap;

use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use twodb_sdk::{
    BrowserCredential, HttpReply, HttpRequest, Id, UploadLink, WorkspaceId,
    http_types::{HeaderMap, HeaderValue, Method, StatusCode, header},
};
use twodb_sdk_test::{Caller, TestKernel};
use twodrive::TwoDrive;
use twodrive_api::*;

struct T {
    k: TestKernel,
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    bytes: Vec<u8>,
}

impl Reply {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.bytes)
            .unwrap_or_else(|e| panic!("invalid JSON in {} reply {e}: {}", self.status, String::from_utf8_lossy(&self.bytes)))
    }

    fn header(&self, name: header::HeaderName) -> &str {
        self.headers.get(&name).unwrap_or_else(|| panic!("{} reply has no {name} header", self.status)).to_str().unwrap()
    }
}

impl T {
    async fn start() -> Self {
        Self { k: TestKernel::start(|k| k.plugin::<TwoDrive>()).await }
    }

    fn asha(&self) -> Caller<'_> {
        self.k.as_user("asha")
    }

    async fn drive(&self, who: &Caller<'_>) -> DriveInfo {
        who.call(Start {}).await.unwrap().my_files
    }

    async fn folder(&self, who: &Caller<'_>, parent: Id<Node>, name: &str) -> NodeInfo {
        who.call(CreateFolder { parent_id: parent, name: name.into(), operation_key: Id::<()>::new().to_string() }).await.unwrap()
    }

    async fn file(&self, who: &Caller<'_>, parent: Id<Node>, name: &str, mime: &str, bytes: &'static [u8]) -> NodeInfo {
        let link = who
            .call(StartUpload {
                parent_id: parent,
                name: name.into(),
                size: bytes.len() as u64,
                mime: mime.into(),
                replace_node_id: None,
                confirm_replace: None,
                batch_id: None,
                operation_key: Id::<()>::new().to_string(),
            })
            .await
            .unwrap();
        self.k.files().upload(&UploadLink { url: link.url, headers: link.headers }, bytes).unwrap();
        who.call(FinishUpload { upload_id: link.upload_id, operation_key: Id::<()>::new().to_string() }).await.unwrap()
    }

    fn credential(&self, link: &CreatedPublicLink) -> BrowserCredential {
        BrowserCredential::Public { workspace: self.k.workspace().id(), link_id: link.link.id.to_string(), secret: link.token.clone() }
    }

    fn request(
        method: Method,
        path: impl Into<String>,
        query: &str,
        body: Option<Value>,
        credential: Option<BrowserCredential>,
    ) -> HttpRequest {
        let body = body
            .map(|value| {
                let bytes = serde_json::to_vec(&value).unwrap();
                stream::once(async move { Ok(bytes.into()) }).boxed()
            })
            .unwrap_or_else(|| stream::empty().boxed());
        HttpRequest { method, path: path.into(), query: query.into(), headers: HeaderMap::new(), browser_credential: credential, body }
    }

    async fn send(&self, signed_in: Option<twodb_kernel::SignedIn>, request: HttpRequest) -> Reply {
        self.send_at(self.k.workspace().id(), signed_in, request).await
    }

    async fn send_at(&self, workspace: WorkspaceId, signed_in: Option<twodb_kernel::SignedIn>, request: HttpRequest) -> Reply {
        let HttpReply { status, headers, mut body } =
            self.k.kernel().http_browser("twodrive", signed_in, workspace, request).await.unwrap();
        let mut bytes = Vec::new();
        while let Some(piece) = body.next().await {
            bytes.extend_from_slice(&piece.unwrap());
        }
        Reply { status, headers, bytes }
    }

    async fn public(&self, request: HttpRequest) -> Reply {
        self.send(None, request).await
    }

    async fn session(&self, workspace: WorkspaceId, link_id: Id<PublicLink>, secret: &str) -> Reply {
        self.public(T::request(
            Method::POST,
            "/public/session",
            "",
            Some(json!({ "workspace": workspace, "link_id": link_id, "secret": secret })),
            None,
        ))
        .await
    }

    async fn browse(&self, credential: BrowserCredential, query: &str) -> Reply {
        self.public(T::request(Method::GET, "/public/browse", query, None, Some(credential))).await
    }

    async fn archive(&self, credential: BrowserCredential, node: Id<Node>) -> Reply {
        self.public(T::request(Method::POST, "/public/archive", "", Some(json!({ "node_id": node })), Some(credential))).await
    }

    async fn archive_status(&self, credential: BrowserCredential, id: &str) -> Reply {
        self.public(T::request(Method::GET, "/public/archive", &format!("id={id}"), None, Some(credential))).await
    }

    async fn archive_download(&self, credential: BrowserCredential, id: &str) -> Reply {
        self.public(T::request(Method::GET, format!("/public/archive/{id}/download"), "", None, Some(credential))).await
    }
}

#[track_caller]
fn assert_unavailable(reply: &Reply) {
    assert_eq!(reply.status, StatusCode::NOT_FOUND, "{}", String::from_utf8_lossy(&reply.bytes));
    assert_eq!(reply.json().pointer("/error/data/code").and_then(Value::as_str), Some("twodrive.public_unavailable"));
}

#[track_caller]
fn assert_ok(reply: &Reply) -> Value {
    assert_eq!(reply.status, StatusCode::OK, "{}", String::from_utf8_lossy(&reply.bytes));
    reply.json()
}

fn names(reply: &Value) -> Vec<&str> {
    reply["items"].as_array().unwrap().iter().map(|item| item["name"].as_str().unwrap()).collect()
}

/// Parses the stored ZIP entries emitted by `zip::ZipWriter`, including data descriptors.
/// This deliberately checks CRCs and the central directory instead of only looking for names.
fn zip_entries(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
    fn u16_at(bytes: &[u8], at: usize) -> u16 {
        u16::from_le_bytes(bytes[at..at + 2].try_into().unwrap())
    }
    fn u32_at(bytes: &[u8], at: usize) -> u32 {
        u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
    }
    fn crc32(bytes: &[u8]) -> u32 {
        let mut table = [0u32; 256];
        for (n, slot) in table.iter_mut().enumerate() {
            let mut crc = n as u32;
            for _ in 0..8 {
                crc = if crc & 1 != 0 { 0xedb8_8320 ^ (crc >> 1) } else { crc >> 1 };
            }
            *slot = crc;
        }
        let mut crc = !0u32;
        for byte in bytes {
            crc = table[((crc ^ u32::from(*byte)) & 0xff) as usize] ^ (crc >> 8);
        }
        !crc
    }

    let mut central = BTreeMap::new();
    let end = bytes.windows(4).rposition(|window| window == 0x0605_4b50u32.to_le_bytes()).expect("ZIP end-of-central-directory record");
    assert_eq!(u16_at(bytes, end + 8), u16_at(bytes, end + 10));
    assert_eq!(u16_at(bytes, end + 20), 0, "ZIP comments are not emitted");
    assert_eq!(end + 22, bytes.len());
    let mut at = u32_at(bytes, end + 16) as usize;
    while at < end {
        match u32_at(bytes, at) {
            0x0201_4b50 => {
                assert_eq!(u16_at(bytes, at + 8), (1 << 11) | (1 << 3), "unexpected general-purpose flags");
                assert_eq!(u16_at(bytes, at + 10), 0, "public ZIP entries must be stored, not compressed");
                let name_len = usize::from(u16_at(bytes, at + 28));
                let extra_len = usize::from(u16_at(bytes, at + 30));
                let comment_len = usize::from(u16_at(bytes, at + 32));
                let name = std::str::from_utf8(&bytes[at + 46..at + 46 + name_len]).unwrap().to_owned();
                let offset = u32_at(bytes, at + 42) as usize;
                central.insert(offset, (name, u32_at(bytes, at + 16), u32_at(bytes, at + 24) as usize));
                at += 46 + name_len + extra_len + comment_len;
            }
            0x0605_4b50 => break,
            signature => panic!("unexpected ZIP record {signature:#x} at byte {at}"),
        }
    }
    assert_eq!(u32_at(bytes, at), 0x0605_4b50);
    assert_eq!(at, end);
    assert!(central.len() <= usize::from(u16_at(bytes, at + 10)));

    let mut entries = Vec::new();
    for (offset, (central_name, expected_crc, expected_size)) in central {
        assert_eq!(u32_at(bytes, offset), 0x0403_4b50);
        assert_eq!(u16_at(bytes, offset + 6), (1 << 11) | (1 << 3));
        assert_eq!(u16_at(bytes, offset + 8), 0);
        assert_eq!(u32_at(bytes, offset + 14), 0);
        assert_eq!(u32_at(bytes, offset + 18), 0);
        assert_eq!(u32_at(bytes, offset + 22), 0);
        let name_len = usize::from(u16_at(bytes, offset + 26));
        let extra_len = usize::from(u16_at(bytes, offset + 28));
        let name = std::str::from_utf8(&bytes[offset + 30..offset + 30 + name_len]).unwrap().to_owned();
        assert_eq!(name, central_name);
        assert!(!name.starts_with('/'));
        assert!(!name.split('/').any(|part| part == ".." || part.contains('\\')));
        let start = offset + 30 + name_len + extra_len;
        let contents = bytes[start..start + expected_size].to_vec();
        assert_eq!(u32_at(bytes, start + expected_size), 0x0807_4b50);
        assert_eq!(u32_at(bytes, start + expected_size + 4), expected_crc);
        assert_eq!(u32_at(bytes, start + expected_size + 8), expected_size as u32);
        assert_eq!(u32_at(bytes, start + expected_size + 12), expected_size as u32);
        assert_eq!(crc32(&contents), expected_crc, "CRC mismatch for {name}");
        entries.push((name, contents));
    }
    entries
}

#[tokio::test]
async fn session_validates_secret_link_and_workspace_and_sets_only_a_scoped_cookie() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let folder = t.folder(&asha, drive.root_id, "Public").await;
    let link = asha.call(CreatePublicLink { node_id: folder.id, expires_at: None }).await.unwrap();
    let workspace = t.k.workspace().id();

    let ok = t.session(workspace, link.link.id, &link.token).await;
    let session = assert_ok(&ok);
    assert_eq!(session, json!({ "url": format!("/twodrive/public/{}", link.link.id) }));
    let cookie = ok.header(header::HeaderName::from_static("x-twodb-public-cookie"));
    assert!(cookie.starts_with(&format!("twodrive-public={workspace}:{}:{}; ", link.link.id, link.token)));
    assert!(cookie.contains("Path=/api/b/twodrive/public"));
    assert!(cookie.contains("HttpOnly"));
    assert!(cookie.contains("SameSite=Strict"));
    assert!(cookie.contains("Max-Age=3600"));
    assert!(!ok.headers.contains_key(header::SET_COOKIE));

    assert_unavailable(&t.session(workspace, link.link.id, "short").await);
    assert_unavailable(&t.session(workspace, link.link.id, &"A".repeat(43)).await);
    assert_unavailable(&t.session(workspace, Id::new(), &link.token).await);
    assert_unavailable(&t.session(Id::new(), link.link.id, &link.token).await);
    let foreign_workspace = t
        .public(T::request(
            Method::POST,
            "/public/session",
            "",
            Some(json!({ "workspace": WorkspaceId::new(), "link_id": link.link.id, "secret": link.token })),
            None,
        ))
        .await;
    assert_unavailable(&foreign_workspace);

    let missing_credential = t.public(T::request(Method::GET, "/public/browse", "", None, None)).await;
    assert_unavailable(&missing_credential);
    let wrong_credential_workspace = t
        .send_at(
            workspace,
            None,
            T::request(
                Method::GET,
                "/public/browse",
                "",
                None,
                Some(BrowserCredential::Public { workspace: Id::new(), link_id: link.link.id.to_string(), secret: link.token.clone() }),
            ),
        )
        .await;
    assert_unavailable(&wrong_credential_workspace);
}

#[tokio::test]
async fn browse_lists_only_the_live_shared_subtree_and_streams_read_only_files() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let shared = t.folder(&asha, drive.root_id, "Shared").await;
    let nested = t.folder(&asha, shared.id, "Nested").await;
    let text = t.file(&asha, nested.id, "hello world.txt", "text/plain; charset=utf-8", b"0123456789abcdef").await;
    let private = t.file(&asha, drive.root_id, "private.txt", "text/plain", b"private").await;
    t.file(&asha, shared.id, "script.html", "text/html", b"<script>not text/html</script>").await;
    let trashed = t.folder(&asha, shared.id, "Trashed").await;
    asha.call(TrashNodes { node_ids: vec![trashed.id], operation_key: "public-trash".into() }).await.unwrap();
    let link = asha.call(CreatePublicLink { node_id: shared.id, expires_at: None }).await.unwrap();

    let root = assert_ok(&t.browse(t.credential(&link), "").await);
    assert_eq!(root["root"]["id"], json!(shared.id));
    assert_eq!(root["root"]["kind"], "folder");
    assert_eq!(root["root"]["name"], "Shared");
    assert_eq!(names(&root), vec!["Nested", "script.html"]);
    assert_eq!(root["breadcrumb"], json!([{ "id": null, "name": "Shared" }]));
    assert_eq!(root["next"], Value::Null);

    let folder = assert_ok(&t.browse(t.credential(&link), &format!("node={}", nested.id)).await);
    assert_eq!(names(&folder), vec!["hello world.txt"]);
    assert_eq!(folder["items"][0]["id"], json!(text.id));
    assert_eq!(folder["items"][0]["size"], 16);
    assert_eq!(folder["items"][0]["mime"], "text/plain; charset=utf-8");
    assert_eq!(
        folder["breadcrumb"],
        json!([
            { "id": null, "name": "Shared" },
            { "id": nested.id, "name": "Nested" },
        ])
    );
    let file_view = assert_ok(&t.browse(t.credential(&link), &format!("node={}", text.id)).await);
    assert_eq!(file_view["items"], json!([]));
    assert_eq!(file_view["root"]["id"], json!(shared.id));

    let credential = || Some(t.credential(&link));
    let preview = t.public(T::request(Method::GET, format!("/public/preview/{}", text.id), "", None, credential())).await;
    assert_eq!(preview.status, StatusCode::OK, "{}", String::from_utf8_lossy(&preview.bytes));
    assert_eq!(preview.bytes, b"0123456789abcdef");
    assert_eq!(preview.header(header::CONTENT_TYPE), "text/plain");
    assert_eq!(preview.header(header::CONTENT_LENGTH), "16");
    assert_eq!(preview.header(header::CONTENT_DISPOSITION), "inline; filename=\"hello_world.txt\"");
    assert_eq!(preview.header(header::ACCEPT_RANGES), "bytes");
    assert_eq!(preview.header(header::HeaderName::from_static("x-content-type-options")), "nosniff");
    assert_eq!(preview.header(header::CACHE_CONTROL), "no-store");
    assert!(!preview.headers.contains_key(header::CONTENT_RANGE));

    let mut download_request = T::request(Method::GET, format!("/public/download/{}", text.id), "", None, credential());
    download_request.headers.insert(header::RANGE, HeaderValue::from_static("bytes=4-9"));
    let download = t.public(download_request).await;
    assert_eq!(download.status, StatusCode::PARTIAL_CONTENT, "{}", String::from_utf8_lossy(&download.bytes));
    assert_eq!(download.bytes, b"456789");
    assert_eq!(download.header(header::CONTENT_LENGTH), "6");
    assert_eq!(download.header(header::CONTENT_RANGE), "bytes 4-9/16");
    assert_eq!(download.header(header::CONTENT_DISPOSITION), "attachment; filename=\"hello_world.txt\"");
    assert_eq!(download.header(header::ACCEPT_RANGES), "bytes");

    let html = t
        .public(T::request(Method::GET, format!("/public/preview/{}", root["items"][1]["id"].as_str().unwrap()), "", None, credential()))
        .await;
    assert_eq!(html.status, StatusCode::OK);
    assert_eq!(html.header(header::CONTENT_TYPE), "application/octet-stream");
    assert_eq!(html.bytes, b"<script>not text/html</script>");

    for (method, path) in [
        (Method::POST, format!("/public/download/{}", text.id)),
        (Method::GET, "/public/upload".into()),
        (Method::POST, "/public/session/extra".into()),
    ] {
        let reply = t.public(T::request(method, path, "", Some(json!({})), credential())).await;
        assert_unavailable(&reply);
    }
    assert_unavailable(&t.public(T::request(Method::GET, format!("/public/download/{}", private.id), "", None, credential())).await);
    assert_unavailable(&t.public(T::request(Method::GET, format!("/public/preview/{}", nested.id), "", None, credential())).await);
    assert_unavailable(&t.public(T::request(Method::GET, format!("/public/download/{}", trashed.id), "", None, credential())).await);

    assert_eq!(t.k.as_user("asha").call(GetNode { node_id: text.id }).await.unwrap().node.name, "hello world.txt");
    assert_eq!(t.k.files().keys().len(), 3, "public reads must not create, replace, or remove stored files");
}

#[tokio::test]
async fn revocation_expiry_wrong_secrets_and_private_cross_drive_ids_are_never_authorized() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let shared = t.folder(&asha, drive.root_id, "Shared").await;
    let shared_file = t.file(&asha, shared.id, "shared.txt", "text/plain", b"shared").await;
    let private = t.file(&asha, drive.root_id, "private.txt", "text/plain", b"private").await;
    let bob = t.k.as_user("bob");
    let bob_drive = t.drive(&bob).await;
    let bob_private = t.file(&bob, bob_drive.root_id, "bob-private.txt", "text/plain", b"bob private").await;
    let link = asha.call(CreatePublicLink { node_id: shared.id, expires_at: None }).await.unwrap();

    for id in [private.id, bob_private.id] {
        assert_unavailable(&t.browse(t.credential(&link), &format!("node={id}")).await);
        let reply = t.public(T::request(Method::GET, format!("/public/download/{id}"), "", None, Some(t.credential(&link)))).await;
        assert_unavailable(&reply);
    }

    let wrong_secret =
        BrowserCredential::Public { workspace: t.k.workspace().id(), link_id: link.link.id.to_string(), secret: "A".repeat(43) };
    assert_unavailable(&t.browse(wrong_secret, "").await);
    let wrong_link = BrowserCredential::Public {
        workspace: t.k.workspace().id(),
        link_id: Id::<PublicLink>::new().to_string(),
        secret: link.token.clone(),
    };
    assert_unavailable(&t.browse(wrong_link, "").await);

    asha.call(RevokePublicLink { link_id: link.link.id }).await.unwrap();
    assert_unavailable(&t.browse(t.credential(&link), "").await);
    assert_unavailable(&t.session(t.k.workspace().id(), link.link.id, &link.token).await);

    let expiring = asha.call(CreatePublicLink { node_id: shared_file.id, expires_at: Some(t.k.kernel().now() + 60_000) }).await.unwrap();
    let before_expiry =
        t.public(T::request(Method::GET, format!("/public/preview/{}", shared_file.id), "", None, Some(t.credential(&expiring)))).await;
    assert_eq!(before_expiry.status, StatusCode::OK);
    assert_eq!(before_expiry.bytes, b"shared");
    t.k.wait(std::time::Duration::from_secs(61));
    assert_unavailable(&t.browse(t.credential(&expiring), "").await);
    assert_unavailable(&t.session(t.k.workspace().id(), expiring.link.id, &expiring.token).await);

    let new_link = asha.call(CreatePublicLink { node_id: shared.id, expires_at: None }).await.unwrap();
    let new_reply = t.browse(t.credential(&new_link), "").await;
    assert_eq!(new_reply.status, StatusCode::OK);
    assert_eq!(names(&assert_ok(&new_reply)), vec!["shared.txt"]);
}

#[tokio::test]
async fn moving_the_link_root_out_of_its_original_drive_revokes_the_whole_public_grant() {
    let t = T::start().await;
    let asha = t.asha();
    let source = t.drive(&asha).await;
    let destination =
        asha.call(CreateSharedDrive { name: "Destination".into(), operation_key: "public-destination".into() }).await.unwrap();
    let outside = t.folder(&asha, source.root_id, "Outside").await;
    let shared = t.folder(&asha, outside.id, "Shared").await;
    let file = t.file(&asha, shared.id, "inside.txt", "text/plain", b"inside").await;
    let link = asha.call(CreatePublicLink { node_id: shared.id, expires_at: None }).await.unwrap();
    let archive = assert_ok(&t.archive(t.credential(&link), shared.id).await);
    let archive_id = archive["id"].as_str().unwrap().to_owned();
    let results = t.k.run_jobs().await;
    assert!(results.iter().all(|(_, error)| error.is_none()), "{results:?}");

    let moved = asha
        .call(MoveNodes {
            ids: vec![shared.id],
            destination_drive_id: destination.id,
            destination_parent_id: Some(destination.root_id),
            operation_key: "move-public-link-root".into(),
        })
        .await
        .unwrap();
    assert_eq!(moved.state, OperationState::Complete);

    assert_unavailable(&t.browse(t.credential(&link), "").await);
    let preview = t.public(T::request(Method::GET, format!("/public/preview/{}", file.id), "", None, Some(t.credential(&link)))).await;
    assert_unavailable(&preview);
    assert_unavailable(&t.archive_status(t.credential(&link), &archive_id).await);
    assert_unavailable(&t.archive_download(t.credential(&link), &archive_id).await);
    assert_unavailable(&t.archive(t.credential(&link), shared.id).await);
    assert_unavailable(&t.session(t.k.workspace().id(), link.link.id, &link.token).await);
}

#[tokio::test]
async fn public_zip_build_status_download_and_replay_are_bounded_to_the_link() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let shared = t.folder(&asha, drive.root_id, "Shared").await;
    let nested = t.folder(&asha, shared.id, "Nested").await;
    let empty = t.folder(&asha, nested.id, "Empty").await;
    t.file(&asha, shared.id, "alpha.txt", "text/plain", b"alpha").await;
    t.file(&asha, nested.id, "beta.bin", "application/x-private", b"beta bytes").await;
    let private = t.file(&asha, drive.root_id, "private.txt", "text/plain", b"private").await;
    let link = asha.call(CreatePublicLink { node_id: shared.id, expires_at: None }).await.unwrap();
    let other_link = asha.call(CreatePublicLink { node_id: private.id, expires_at: None }).await.unwrap();

    let created = assert_ok(&t.archive(t.credential(&link), nested.id).await);
    let id = created["id"].as_str().unwrap().to_owned();
    assert_eq!(created["state"], "queued");
    assert_eq!(created["files_total"], 1);
    assert_eq!(created["bytes_total"], 10);
    let replay = assert_ok(&t.archive(t.credential(&link), nested.id).await);
    assert_eq!(replay["id"], created["id"]);

    let results = t.k.run_jobs().await;
    assert!(results.iter().all(|(_, error)| error.is_none()), "{results:?}");
    let ready = assert_ok(&t.archive_status(t.credential(&link), &id).await);
    assert_eq!(ready["id"], json!(id));
    assert_eq!(ready["state"], "ready");
    assert_eq!(ready["files_done"], 1);
    assert_eq!(ready["files_total"], 1);
    assert_eq!(ready["bytes_done"], 10);
    assert_eq!(ready["bytes_total"], 10);
    assert_eq!(ready["error"], Value::Null);
    let after_build = assert_ok(&t.archive(t.credential(&link), nested.id).await);
    assert_eq!(after_build["id"], json!(id));
    assert_eq!(after_build["state"], "ready");

    let downloaded = t.archive_download(t.credential(&link), &id).await;
    assert_eq!(downloaded.status, StatusCode::OK, "{}", String::from_utf8_lossy(&downloaded.bytes));
    assert_eq!(downloaded.header(header::CONTENT_TYPE), "application/zip");
    assert_eq!(downloaded.header(header::CONTENT_DISPOSITION), "attachment; filename=\"shared-files.zip\"");
    assert_eq!(downloaded.header(header::CONTENT_LENGTH), downloaded.bytes.len().to_string());
    assert_eq!(downloaded.header(header::CACHE_CONTROL), "no-store");
    let entries = zip_entries(&downloaded.bytes);
    assert_eq!(entries.iter().find(|(name, _)| name == "Nested/").map(|(_, body)| body.as_slice()), Some(&[][..]));
    assert_eq!(entries.iter().find(|(name, _)| name == "Nested/Empty/").map(|(_, body)| body.as_slice()), Some(&[][..]));
    assert_eq!(entries.iter().find(|(name, _)| name == "Nested/beta.bin").map(|(_, body)| body.as_slice()), Some(&b"beta bytes"[..]));
    assert!(!entries.iter().any(|(name, _)| name.contains("alpha") || name.contains("private")));
    assert_eq!(empty.kind, NodeKind::Folder);

    assert_unavailable(&t.archive_status(t.credential(&other_link), &id).await);
    assert_unavailable(&t.archive_download(t.credential(&other_link), &id).await);
    assert_unavailable(&t.archive(t.credential(&other_link), shared.id).await);
    let unknown = Id::<PublicArchive>::new();
    assert_unavailable(&t.archive_status(t.credential(&link), &unknown.to_string()).await);
    assert_unavailable(&t.archive_download(t.credential(&link), &unknown.to_string()).await);

    asha.call(RevokePublicLink { link_id: other_link.link.id }).await.unwrap();
    assert_unavailable(&t.archive_status(t.credential(&other_link), &id).await);
}

#[tokio::test]
async fn a_public_browser_credential_never_authorizes_arbitrary_rpc_or_private_browser_routes() {
    let t = T::start().await;
    let asha = t.asha();
    let drive = t.drive(&asha).await;
    let folder = t.folder(&asha, drive.root_id, "Public").await;
    let public_file = t.file(&asha, folder.id, "public.txt", "text/plain", b"public").await;
    let private = t.file(&asha, drive.root_id, "private.txt", "text/plain", b"private").await;
    let link = asha.call(CreatePublicLink { node_id: folder.id, expires_at: None }).await.unwrap();

    // A request carrying only a public cookie reaches the fixed browser dispatcher as an anonymous
    // caller; RPC methods are not browser routes and the dispatcher must refuse this path.
    let anonymous_rpc = t.k.kernel().http_browser(
        "twodrive",
        None,
        t.k.workspace().id(),
        T::request(Method::POST, "/twodrive.nodes.get", "", Some(json!({ "node_id": private.id })), None),
    );
    let anonymous_rpc = anonymous_rpc.await.unwrap();
    assert!(!anonymous_rpc.status.is_success(), "an anonymous browser request reached an RPC method");

    let public_download =
        t.public(T::request(Method::GET, format!("/public/download/{}", public_file.id), "", None, Some(t.credential(&link)))).await;
    assert_eq!(public_download.status, StatusCode::OK);
    assert_eq!(public_download.bytes, b"public");

    for id in [public_file.id, private.id] {
        let private_link = asha.call(DownloadFile { node_id: id }).await.unwrap();
        let (path, query) = private_link.url.split_once('?').unwrap();
        let path = path.strip_prefix("/api/b/twodrive").unwrap();
        let with_public_cookie = t.public(T::request(Method::GET, path, query, None, Some(t.credential(&link)))).await;
        assert_eq!(with_public_cookie.status, StatusCode::NOT_FOUND);
        assert_eq!(with_public_cookie.json().pointer("/error/data/code").and_then(Value::as_str), Some("twodrive.not_found"));
        let anonymous = t.public(T::request(Method::GET, path, query, None, None)).await;
        assert!(!anonymous.status.is_success(), "private signed-in file route accepted an anonymous request");
    }

    let member_still_uses_ticket =
        t.k.browser_bytes("asha", &asha.call(DownloadFile { node_id: private.id }).await.unwrap().url).await.unwrap();
    assert_eq!(member_still_uses_ticket, b"private");
}
