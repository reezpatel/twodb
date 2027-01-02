//! End-to-end plugin behavior in the real kernel.
use keeper::Keeper;
use keeper_api::*;
use twodb_sdk::{Error, Id, Result};
use twodb_sdk_test::{Caller, TestKernel, user};

fn refused<X>(r: Result<X>, code: &str) -> Error {
    match r {
        Err(e) if e.code == code => e,
        Err(e) => panic!("{} instead of {code}: {e} {:?}", e.code, e.detail),
        Ok(_) => panic!("it worked instead of {code}"),
    }
}
struct T {
    k: TestKernel,
}
impl T {
    async fn start() -> Self {
        Self { k: TestKernel::start(|k| k.plugin::<Keeper>()).await }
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
}
fn board(id: Id<BoardRow>, members: Vec<twodb_sdk::UserId>) -> CreateBoard {
    CreateBoard {
        id,
        description: String::new(),
        icon: String::new(),
        name: "Reading".into(),
        kind: if members.is_empty() { "private".into() } else { "shared".into() },
        members,
    }
}
fn bookmark(id: Id<BookmarkRow>) -> AddBookmark {
    AddBookmark {
        id,
        folder: None,
        url: "https://example.com/docs?id=7&utm_source=test".into(),
        title: "Docs".into(),
        note: "Read".into(),
        tags: vec!["dev".into()],
    }
}
fn profile(name: &str) -> RegisterProfile {
    RegisterProfile { installation_id: format!("install-{name}"), name: name.into(), credential_id: "user".into() }
}
fn node(id: &str, parent: Option<&str>, title: &str, url: Option<&str>, position: i64) -> BrowserNodeValue {
    BrowserNodeValue {
        chrome_id: id.into(),
        kind: if url.is_some() { "bookmark".into() } else { "folder".into() },
        parent_chrome_id: parent.map(Into::into),
        title: title.into(),
        url: url.map(Into::into),
        position,
        added_at: Some(1000),
        present: true,
    }
}
fn batch(profile: Id<BrowserProfileRow>, id: &str, generation: Option<String>, changes: Vec<BrowserLocalChange>) -> BrowserSync {
    BrowserSync { profile, batch_id: id.into(), after_revision: 0, generation, activation: false, request_hash: None, changes, count: 100 }
}
fn at() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as i64
}
fn offline_bookmark(id: Id<BookmarkRow>, owner: twodb_sdk::UserId) -> BookmarkRow {
    BookmarkRow {
        id,
        owner_id: owner,
        folder_id: None,
        url: "https://example.com/private".into(),
        title: "private".into(),
        note: String::new(),
        source: "manual".into(),
        place: "a0".into(),
        created_at: at(),
        added_at: at(),
        archived: false,
        previous_folder_id: None,
        deletion_origin: "normal".into(),
        resolved_title: String::new(),
        resolved_description: String::new(),
        site_name: String::new(),
        fetch_state: "pending".into(),
        fetched_at: None,
        has_favicon: false,
        has_image: false,
        health_state: "unchecked".into(),
        health_at: None,
        final_url: String::new(),
    }
}

#[tokio::test]
async fn boards_members_owner_and_private_library_access() {
    let t = T::start().await;
    let id = Id::new();
    let created = t.asha().call(board(id, vec![])).await.unwrap();
    assert_eq!(created.board.kind, "private");
    assert_eq!(created.members.len(), 1);
    let again = t.asha().call(board(id, vec![])).await.unwrap();
    assert_eq!(again.board.id, id);
    assert!(t.bob().call(Start {}).await.unwrap().boards.is_empty());
    refused(
        t.bob()
            .call(AddPin {
                board: id,
                id: Id::new(),
                url: "https://example.com".into(),
                title: "x".into(),
                note: String::new(),
                section: None,
                tags: vec![],
            })
            .await,
        "keeper.not_found",
    );

    t.asha().call(ChangeBoardMembers { board: id, add: vec![user("bob")], remove: vec![] }).await.unwrap();
    assert_eq!(t.bob().call(Start {}).await.unwrap().boards.len(), 1);
    refused(t.asha().call(ChangeBoardMembers { board: id, add: vec![], remove: vec![user("asha")] }).await, "keeper.owner_required");
    let transferred =
        t.asha().call(TransferBoard { board: id, expected_owner: user("asha"), to: user("bob"), remove_old_owner: true }).await.unwrap();
    assert_eq!(transferred.board.owner_id, user("bob"));
    assert!(t.asha().call(Start {}).await.unwrap().boards.is_empty());
    refused(t.bob().call(SetBoardPrivate { board: id, confirm_members: vec![user("asha")] }).await, "keeper.conflict");
    let private = t.bob().call(SetBoardPrivate { board: id, confirm_members: vec![] }).await.unwrap();
    assert_eq!(private.board.kind, "private");

    let own = t.asha().call(bookmark(Id::new())).await.unwrap();
    assert_eq!(
        t.bob()
            .call(ListBookmarks {
                folder: None,
                recursive: false,
                tags: vec![],
                archived: false,
                sort: "created".into(),
                after: None,
                count: 50
            })
            .await
            .unwrap()
            .bookmarks
            .len(),
        0
    );
    refused(t.bob().call(RefreshLink { target: LinkTarget::Bookmark { id: own.id } }).await, "keeper.not_found");
    let mine = t
        .asha()
        .call(ListBookmarks {
            folder: None,
            recursive: false,
            tags: vec![],
            archived: false,
            sort: "created".into(),
            after: None,
            count: 50,
        })
        .await
        .unwrap();
    assert_eq!(mine.bookmarks.len(), 1);
}

#[tokio::test]
async fn board_description_survives_create_replay_save_and_data_snapshot() {
    let t = T::start().await;
    let caller = t.asha();
    let id = Id::new();
    let request = CreateBoard {
        id,
        name: "Reading".into(),
        description: "  A shared place for product research.  ".into(),
        icon: "📚".into(),
        kind: "private".into(),
        members: vec![],
    };
    let created = caller.call(request.clone()).await.unwrap();
    assert_eq!(created.board.description, "A shared place for product research.");
    assert_eq!(created.board.icon, "📚");
    let replay = caller.call(request.clone()).await.unwrap();
    assert_eq!(replay.board, created.board, "replaying a create cannot change or clear its description");
    let mut conflict = request;
    conflict.description.clear();
    refused(caller.call(conflict).await, "keeper.id_conflict");

    caller
        .call(SaveBoard {
            id,
            values: BoardValues {
                name: "Reading later".into(),
                description: created.board.description.clone(),
                icon: created.board.icon.clone(),
                color: created.board.color.clone(),
                place: created.board.place.clone(),
                archived: created.board.archived,
            },
        })
        .await
        .unwrap();
    let saved = caller.call(Start {}).await.unwrap().boards.into_iter().find(|summary| summary.board.id == id).unwrap();
    assert_eq!(saved.board.name, "Reading later");
    assert_eq!(saved.board.description, created.board.description);

    caller
        .call(SaveBoard {
            id,
            values: BoardValues {
                name: saved.board.name,
                description: "  Updated purpose.  ".into(),
                icon: saved.board.icon,
                color: saved.board.color,
                place: saved.board.place,
                archived: false,
            },
        })
        .await
        .unwrap();
    let snapshot = caller.call(Data {}).await.unwrap();
    assert_eq!(snapshot.boards[0].summary.board.description, "Updated purpose.");
}

#[tokio::test]
async fn imports_exports_and_idempotency_are_owner_scoped() {
    let t = T::start().await;
    let html = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Dev</H3><DL><p><DT><A HREF="https://example.com" TAGS="rust">One</A><DT><A HREF="https://example.com">One again</A></DL><p></DL><p>"#;
    let id = Id::new();
    let started = t
        .asha()
        .call(Import { id, format: "html".into(), name: "test".into(), content: html.into(), folder: None, duplicates: "preserve".into() })
        .await
        .unwrap();
    assert_eq!(started.state, "pending");
    let jobs = t.k.run_jobs().await;
    assert!(jobs.iter().all(|(_, e)| e.is_none()), "{jobs:?}");
    let done = t.asha().call(GetImport { id }).await.unwrap();
    assert_eq!(done.summary.created, 2, "{done:?}");
    let list = t
        .asha()
        .call(ListBookmarks {
            folder: None,
            recursive: true,
            tags: vec![],
            archived: false,
            sort: "created".into(),
            after: None,
            count: 100,
        })
        .await
        .unwrap();
    assert_eq!(list.bookmarks.len(), 2);
    let export = Id::new();
    t.asha().call(Export { id: export, format: "json_v1".into(), folder: None, include_archived: false }).await.unwrap();
    let jobs = t.k.run_jobs().await;
    assert!(jobs.iter().all(|(_, e)| e.is_none()), "{jobs:?}");
    assert_eq!(t.asha().call(GetImport { id: export }).await.unwrap().state, "ready");
    let link = t.asha().call(DownloadExport { id: export }).await.unwrap();
    let bytes = t.k.files().download(&link.url);
    let text = String::from_utf8(bytes).unwrap();
    assert!(text.contains("https://example.com"));
    refused(t.bob().call(GetImport { id: export }).await, "keeper.not_found");
    refused(t.bob().call(DownloadExport { id: export }).await, "keeper.not_found");
}

#[tokio::test]
async fn chrome_full_snapshot_batch_replay_and_subtree_manifest() {
    let t = T::start().await;
    let caller = t.asha();
    let p = caller.call(profile("Work")).await.unwrap();
    let roots = caller
        .call(SaveRoots { profile: p.id, roots: vec![RootChoice { chrome_id: "1".into(), path: "Bookmarks bar".into(), enabled: true }] })
        .await
        .unwrap();
    assert!(roots.reconcile_required);
    let nodes = vec![
        node("1", None, "Bookmarks bar", None, 0),
        node("2", Some("1"), "Dev", None, 0),
        node("3", Some("2"), "Example", Some("https://example.com"), 0),
    ];
    let changes = nodes
        .into_iter()
        .enumerate()
        .map(|(index, node)| BrowserLocalChange {
            operation_id: format!("chunk-{index}"),
            operation: "snapshot".into(),
            node: None,
            chrome_id: Some("1".into()),
            parent_chrome_id: None,
            position: None,
            base_hash: None,
            descendants: vec![],
            removal_manifest: None,
            chunk: Some(BrowserSnapshotChunk {
                root_chrome_id: "1".into(),
                index: index as u32,
                count: 1,
                total: 3,
                nodes: vec![node],
                r#final: index == 2,
                request_hash: format!("chunk-hash-{index}"),
            }),
        })
        .collect::<Vec<_>>();
    let mut request = batch(p.id, "full-1", Some(roots.generation.clone()), changes);
    request.request_hash = Some(
        keeper_core::browser::request_hash(
            &request.batch_id,
            request.after_revision,
            request.generation.as_deref(),
            request.activation,
            &request.changes,
        )
        .unwrap(),
    );
    let uploaded = caller.call(request.clone()).await.unwrap();
    assert_eq!(uploaded.accepted.len(), 3, "{uploaded:?}");
    let replay = caller.call(request.clone()).await.unwrap();
    assert_eq!(replay, uploaded, "the exact durable request must replay its stored reply");
    let mut different = request.clone();
    different.after_revision = 1;
    different.request_hash = Some(
        keeper_core::browser::request_hash(
            &different.batch_id,
            different.after_revision,
            different.generation.as_deref(),
            different.activation,
            &different.changes,
        )
        .unwrap(),
    );
    refused(caller.call(different).await, "keeper.batch_conflict");
    let mut activate = batch(p.id, "activate-1", Some(roots.generation.clone()), vec![]);
    activate.activation = true;
    activate.request_hash = Some(
        keeper_core::browser::request_hash(
            &activate.batch_id,
            activate.after_revision,
            activate.generation.as_deref(),
            activate.activation,
            &activate.changes,
        )
        .unwrap(),
    );
    let first = caller.call(activate.clone()).await.unwrap();
    assert!(!first.reconcile_required, "{first:?}");
    let activation_replay = caller.call(activate.clone()).await.unwrap();
    assert_eq!(activation_replay, first, "activation replay returns the committed reply after the reconcile session is gone");
    let mut changed_activation = activate;
    changed_activation.activation = false;
    changed_activation.request_hash = Some(
        keeper_core::browser::request_hash(
            &changed_activation.batch_id,
            changed_activation.after_revision,
            changed_activation.generation.as_deref(),
            changed_activation.activation,
            &changed_activation.changes,
        )
        .unwrap(),
    );
    refused(caller.call(changed_activation).await, "keeper.batch_conflict");
    assert_eq!(
        caller
            .call(ListBookmarks {
                folder: None,
                recursive: true,
                tags: vec![],
                archived: false,
                sort: "created".into(),
                after: None,
                count: 100
            })
            .await
            .unwrap()
            .bookmarks
            .len(),
        1
    );
    let data = caller.call(Data {}).await.unwrap();
    assert_eq!(data.nodes.len(), 3, "the web snapshot includes durable Chrome mappings");
    assert!(data.nodes.iter().all(|node| node.profile_id == p.id));

    let remove = BrowserLocalChange {
        operation_id: "remove-folder".into(),
        operation: "remove".into(),
        node: None,
        chrome_id: Some("2".into()),
        parent_chrome_id: None,
        position: None,
        base_hash: None,
        descendants: vec![],
        removal_manifest: None,
        chunk: None,
    };
    refused(caller.call(batch(p.id, "bad-remove", None, vec![remove])).await, "keeper.cursor_reset");
    let remove = BrowserLocalChange {
        operation_id: "remove-folder".into(),
        operation: "remove".into(),
        node: None,
        chrome_id: Some("2".into()),
        parent_chrome_id: None,
        position: None,
        base_hash: None,
        descendants: vec!["3".into()],
        removal_manifest: None,
        chunk: None,
    };
    let done = caller.call(batch(p.id, "good-remove", None, vec![remove])).await.unwrap();
    assert_eq!(done.accepted[0].state, "applied");
    assert!(
        caller
            .call(ListBookmarks {
                folder: None,
                recursive: true,
                tags: vec![],
                archived: true,
                sort: "created".into(),
                after: None,
                count: 100
            })
            .await
            .unwrap()
            .bookmarks[0]
            .archived
    );
}

#[tokio::test]
async fn offline_first_board_private_rows_and_projection_checks() {
    let t = T::start().await;
    let mut asha = t.k.device::<Contract>("asha").await;
    let mut bob = t.k.device::<Contract>("bob").await;
    asha.sync().await;
    bob.sync().await;
    let id = Id::new();
    let time = at();
    let board = BoardRow {
        id,
        description: String::new(),
        owner_id: user("asha"),
        kind: "private".into(),
        name: "Offline".into(),
        icon: String::new(),
        color: String::new(),
        place: "a0".into(),
        archived: false,
        created_by: user("asha"),
        created_at: time,
    };
    asha.insert(&board, &[]);
    asha.insert(&BoardMemberRow { board_id: id, user_id: user("asha"), added_by: user("asha"), added_at: time }, &[]);
    let report = asha.sync().await;
    assert!(report.refused.is_empty(), "{report:?}");
    assert_eq!(t.asha().call(Start {}).await.unwrap().boards.len(), 1);
    bob.sync().await;
    assert!(bob.all::<BoardRow>().is_empty(), "a private board leaked to another user");

    let own = offline_bookmark(Id::new(), user("asha"));
    asha.insert(&own, &[]);
    assert!(asha.sync().await.refused.is_empty());
    bob.sync().await;
    assert!(bob.all::<BookmarkRow>().is_empty(), "a private bookmark leaked to another user");

    let mut forged = offline_bookmark(Id::new(), user("asha"));
    forged.fetch_state = "ready".into();
    forged.resolved_title = "forged".into();
    asha.insert(&forged, &[]);
    let report = asha.sync().await;
    assert!(report.refused.iter().any(|r| r.code == "keeper.server_only"), "{report:?}");
    asha.sync().await;

    let mut stolen = offline_bookmark(Id::new(), user("bob"));
    stolen.title = "not mine".into();
    asha.insert(&stolen, &[]);
    let report = asha.sync().await;
    assert!(!report.refused.is_empty(), "another user's private owner row was accepted: {report:?}");
}

#[tokio::test]
async fn browser_profile_is_bound_to_exact_api_key_and_owner() {
    let t = T::start().await;
    let request = RegisterProfile {
        installation_id: "install".into(),
        name: "Work".into(),
        credential_id: twodb_sdk::ApiKeyId::derived("test.key", &format!("{}/chrome", user("asha"))).to_string(),
    };
    let chrome = t.asha().api_key_named("chrome");
    let p = chrome.call(request).await.unwrap();
    refused(t.asha().api_key_named("other").call(SaveRoots { profile: p.id, roots: vec![] }).await, "keeper.profile_revoked");
    refused(t.bob().api_key_named("chrome").call(SaveRoots { profile: p.id, roots: vec![] }).await, "keeper.not_found");
    let reply = chrome
        .call(SaveRoots { profile: p.id, roots: vec![RootChoice { chrome_id: "1".into(), path: "Bar".into(), enabled: true }] })
        .await
        .unwrap();
    assert!(reply.reconcile_required);
}

#[tokio::test]
async fn web_edit_enforces_sync_rules_and_private_data_isolation() {
    let t = T::start().await;
    let asha = t.asha();
    t.k.workspace().add_member(user("the owner"), user("bob")).await.unwrap();
    let bob = t.bob();
    let board_id = Id::new();
    let made = asha.call(board(board_id, vec![user("bob")])).await.unwrap();
    let section = Id::new();
    asha.call(Edit {
        operation: EditOperation::SaveSection {
            row: BoardSectionRow { board_id, id: section, name: "Read later".into(), place: "a0".into(), archived: false },
        },
    })
    .await
    .unwrap();
    let pin = asha
        .call(AddPin {
            board: board_id,
            id: Id::new(),
            url: "https://example.com/a".into(),
            title: "A".into(),
            note: String::new(),
            section: None,
            tags: vec!["one".into(), "ONE".into()],
        })
        .await
        .unwrap();
    let snapshot = asha.call(Data {}).await.unwrap();
    let details = snapshot.boards.iter().find(|b| b.summary.board.id == board_id).unwrap();
    assert_eq!(details.pin_tags.len(), 1);
    assert!(!bob.call(Data {}).await.unwrap().bookmarks.iter().any(|_| true));

    let other = bob.call(board(Id::new(), vec![])).await.unwrap();
    let foreign_section = Id::new();
    bob.call(Edit {
        operation: EditOperation::SaveSection {
            row: BoardSectionRow {
                board_id: other.board.id,
                id: foreign_section,
                name: "Bob only".into(),
                place: "a0".into(),
                archived: false,
            },
        },
    })
    .await
    .unwrap();
    refused(
        asha.call(Edit {
            operation: EditOperation::SavePin {
                pin: PinRow { section_id: Some(foreign_section), ..pin.clone() },
                tags: vec!["private".into()],
            },
        })
        .await,
        "keeper.not_found",
    );
    let own_section = Id::new();
    asha.call(Edit {
        operation: EditOperation::SaveSection {
            row: BoardSectionRow { board_id, id: own_section, name: "References".into(), place: "a0".into(), archived: false },
        },
    })
    .await
    .unwrap();
    asha.call(Edit {
        operation: EditOperation::SavePin { pin: PinRow { section_id: Some(own_section), ..pin.clone() }, tags: vec!["private".into()] },
    })
    .await
    .unwrap();
    let moved = asha
        .call(Data {})
        .await
        .unwrap()
        .boards
        .into_iter()
        .find(|b| b.summary.board.id == board_id)
        .unwrap()
        .items
        .into_iter()
        .find(|p| p.id == pin.id)
        .unwrap();
    assert_eq!(moved.section_id, Some(own_section));
    assert_eq!(moved.created_at, pin.created_at, "section edits do not reorder a pin");

    let mut forged = pin.clone();
    forged.pinned_by = user("bob");
    refused(asha.call(Edit { operation: EditOperation::SavePin { pin: forged, tags: vec![] } }).await, "keeper.invalid");
    let mut forged = pin.clone();
    forged.resolved_title = "forged private metadata".into();
    refused(asha.call(Edit { operation: EditOperation::SavePin { pin: forged, tags: vec![] } }).await, "keeper.server_only");

    asha.call(SaveBoard {
        id: board_id,
        values: BoardValues {
            description: made.board.description.clone(),
            name: made.board.name.clone(),
            icon: String::new(),
            color: String::new(),
            place: made.board.place.clone(),
            archived: true,
        },
    })
    .await
    .unwrap();
    let archived = asha.call(Data {}).await.unwrap();
    assert!(archived.boards[0].items.iter().all(|p| p.archived));
    refused(
        asha.call(Edit {
            operation: EditOperation::SaveSection {
                row: BoardSectionRow { board_id, id: Id::new(), name: "No".into(), place: "a0".into(), archived: false },
            },
        })
        .await,
        "keeper.board_archived",
    );
    refused(asha.call(ChangeBoardMembers { board: board_id, add: vec![], remove: vec![user("bob")] }).await, "keeper.board_archived");
    refused(
        asha.call(Edit { operation: EditOperation::ArchivePin { board: board_id, pin: pin.id, archived: false } }).await,
        "keeper.board_archived",
    );
}

#[tokio::test]
async fn pin_attachments_are_multiple_checked_and_board_private() {
    let t = T::start().await;
    let asha = t.asha();
    t.k.device::<Contract>("bob").await;
    let board = asha.call(board(Id::new(), vec![user("bob")])).await.unwrap();
    let pin = asha
        .call(AddPin {
            board: board.board.id,
            id: Id::new(),
            url: "https://example.com".into(),
            title: "Pin".into(),
            note: String::new(),
            section: None,
            tags: vec![],
        })
        .await
        .unwrap();
    let make = |name: &str, place: &str| PinAttachmentRow {
        board_id: board.board.id,
        pin_id: pin.id,
        id: Id::new(),
        file: twodb_sdk::FileId::new(),
        name: name.into(),
        kind: "text/plain".into(),
        size: 5,
        added_by: user("asha"),
        created_at: at(),
        place: place.into(),
    };
    for name in ["one.txt", "two.txt"] {
        asha.call(AttachPinFile { attachment: make(name, "a0") }).await.unwrap();
    }
    assert_eq!(t.bob().call(Data {}).await.unwrap().boards[0].attachments.len(), 2);
    let carol = t.who("carol");
    assert!(carol.call(Data {}).await.unwrap().boards.is_empty());
    let row = make("other.txt", "a1");
    refused(carol.call(AttachPinFile { attachment: row.clone() }).await, "keeper.not_found");
    refused(
        asha.call(AttachPinFile { attachment: PinAttachmentRow { name: "../unsafe".into(), ..make("bad.txt", "a1") } }).await,
        "keeper.invalid",
    );
    refused(asha.call(AttachPinFile { attachment: PinAttachmentRow { size: 0, ..make("empty.txt", "a1") } }).await, "keeper.invalid");
    refused(
        asha.call(AttachPinFile { attachment: PinAttachmentRow { kind: "not-a-mime".into(), ..make("mime.txt", "a1") } }).await,
        "keeper.invalid",
    );
    refused(
        asha.call(AttachPinFile { attachment: PinAttachmentRow { size: 25 * 1024 * 1024 + 1, ..make("large.txt", "a1") } }).await,
        "keeper.invalid",
    );
    refused(
        asha.call(AttachPinFile { attachment: PinAttachmentRow { added_by: user("bob"), ..make("spoof.txt", "a1") } }).await,
        "keeper.invalid",
    );
    for index in 0..18 {
        match asha.call(AttachPinFile { attachment: make(&format!("{index}.txt"), "b0") }).await {
            Ok(_) => {}
            Err(error) => panic!(
                "valid attachment {index} after {} existing: {error:?}",
                asha.call(Data {}).await.unwrap().boards[0].attachments.len()
            ),
        }
    }
    refused(asha.call(AttachPinFile { attachment: make("twenty-one.txt", "b1") }).await, "keeper.invalid");
    asha.call(RemovePinAttachment { board: board.board.id, pin: pin.id, attachment: row.id }).await.unwrap();
    assert_eq!(asha.call(Data {}).await.unwrap().boards[0].attachments.len(), 20);
}

#[tokio::test]
async fn web_edit_folder_cycles_cascades_and_restore_destinations() {
    let t = T::start().await;
    let me = t.asha();
    let folder = |id: Id<BookmarkFolderRow>, parent: Option<Id<BookmarkFolderRow>>, name: &str| EditOperation::SaveFolder {
        row: BookmarkFolderRow {
            id,
            owner_id: user("asha"),
            parent_id: parent,
            name: name.into(),
            place: "a0".into(),
            source: "manual".into(),
            created_at: 1,
            archived: false,
            previous_parent_id: None,
            deletion_origin: "normal".into(),
        },
    };
    let root = Id::new();
    let child = Id::new();
    me.call(Edit { operation: folder(root, None, "Root") }).await.unwrap();
    me.call(Edit { operation: folder(child, Some(root), "Child") }).await.unwrap();
    refused(me.call(Edit { operation: folder(root, Some(child), "Root") }).await, "keeper.folder_cycle");
    let bookmark = me.call(bookmark(Id::new())).await.unwrap();
    me.call(Edit { operation: EditOperation::OrderBookmark { id: bookmark.id, folder: Some(child), place: "b0".into() } }).await.unwrap();
    me.call(Edit { operation: EditOperation::ArchiveFolder { id: root, archived: true, restore_parent: None } }).await.unwrap();
    let all = me.call(Data {}).await.unwrap();
    assert!(all.folders.iter().all(|f| f.archived));
    assert!(all.bookmarks.iter().find(|b| b.id == bookmark.id).unwrap().archived);
    refused(
        me.call(Edit { operation: EditOperation::ArchiveBookmark { id: bookmark.id, archived: false, restore_folder: Some(child) } }).await,
        "keeper.invalid",
    );
    me.call(Edit { operation: EditOperation::ArchiveFolder { id: root, archived: false, restore_parent: None } }).await.unwrap();
    let all = me.call(Data {}).await.unwrap();
    assert!(all.folders.iter().all(|f| !f.archived));
    assert!(!all.bookmarks.iter().find(|b| b.id == bookmark.id).unwrap().archived);
}
