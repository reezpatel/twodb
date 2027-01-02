mod common;
mod files;
use common::*;
use keeper_api::*;
use keeper_client::{SharedFile, SharedPin};
use twodb_contract::{ContractInfo, Id, Row, UserId};

#[tokio::test]
async fn native_local_writes_search_and_real_sync() {
    let running = start().await;
    let device = Device::new(&running, &running.asha).await;
    let board_id = Id::new();
    let created = device
        .create_board(CreateBoard {
            id: board_id,
            description: String::new(),
            icon: String::new(),
            name: "Offline board".into(),
            kind: "private".into(),
            members: vec![],
        })
        .await
        .unwrap();
    assert_eq!(created.members.len(), 1);
    assert!(device.workspace().read(|r| r.all(BoardRow::query())).unwrap().iter().any(|b| b.id == board_id));

    let bookmark = device
        .add_bookmark(AddBookmark {
            id: Id::new(),
            folder: None,
            url: "https://example.com/docs".into(),
            title: "Offline docs".into(),
            note: "local note".into(),
            tags: vec!["dev".into()],
        })
        .await
        .unwrap();
    let found = device.search(Search { text: "offline".into(), scope: "all".into(), board: None, after: None, count: 50 }).await.unwrap();
    assert_eq!(found.results.len(), 1);
    let pin = device
        .add_pin(AddPin {
            board: board_id,
            id: Id::new(),
            url: "https://example.com/pin".into(),
            title: "A pin".into(),
            note: String::new(),
            section: None,
            tags: vec!["web".into()],
        })
        .await
        .unwrap();
    assert_eq!(pin.board_id, board_id);
    device.sync().await;
    let online = running.web::<Start>(&running.asha, &[], Start {}).await.unwrap();
    assert!(online.boards.iter().any(|b| b.board.id == board_id));
    assert!(online.recent_bookmarks.iter().any(|b| b.id == bookmark.id));

    let data: KeeperData = running.web(&running.asha, &[], Data {}).await.unwrap();
    running
        .web(
            &running.asha,
            &[],
            Edit {
                operation: EditOperation::SavePin {
                    pin: PinRow { title: "Edited on web".into(), ..pin.clone() },
                    tags: vec!["web".into(), "edited".into()],
                },
            },
        )
        .await
        .unwrap();
    device.sync().await;
    assert!(device.rows::<PinRow>().iter().any(|p| p.id == pin.id && p.title == "Edited on web"));
    assert!(data.bookmarks.iter().any(|b| b.id == bookmark.id));
    drop(device);
}

#[tokio::test(flavor = "multi_thread")]
async fn multiple_pin_attachments_survive_restart_and_sync_to_a_board_member() {
    let Some((_storage, running)) = files::storage().await else { return };
    let bob = running.member("Bob").await;
    let phone = Phone::new();
    let first = Device::on(&phone, &running, &running.asha).await;
    let second = Device::new(&running, &bob).await;
    let board = first
        .create_board(CreateBoard {
            id: Id::new(),
            name: "Files".into(),
            description: String::new(),
            icon: String::new(),
            kind: "shared".into(),
            members: vec![bob.id],
        })
        .await
        .unwrap();
    let pin = first
        .add_pin(AddPin {
            board: board.board.id,
            id: Id::new(),
            url: "https://example.com".into(),
            title: "Evidence".into(),
            note: String::new(),
            section: None,
            tags: vec![],
        })
        .await
        .unwrap();
    first.sync().await;
    second.sync().await;
    running.net.set(Mode::Off);
    let mut rows = vec![];
    for (name, kind, bytes) in [("one.txt", "text/plain", &b"first file"[..]), ("two.pdf", "application/pdf", &b"second file"[..])] {
        let row = first
            .attach_pin_file(
                AttachPinFile {
                    attachment: PinAttachmentRow {
                        board_id: board.board.id,
                        pin_id: pin.id,
                        id: Id::new(),
                        file: twodb_contract::FileId::new(),
                        name: name.into(),
                        kind: kind.into(),
                        size: bytes.len() as i64,
                        added_by: running.asha.id,
                        created_at: now(),
                        place: format!("a{}", rows.len()),
                    },
                },
                bytes,
            )
            .unwrap();
        assert_eq!(first.read_pin_attachment(row.clone()).await.unwrap(), bytes);
        rows.push(row);
    }
    assert!(first.workspace().state().files_waiting >= 2);
    drop(first);
    let first = phone.reopen().await;
    for row in &rows {
        assert_eq!(
            first.read_pin_attachment(row.clone()).await.unwrap(),
            if row.name == "one.txt" { &b"first file"[..] } else { &b"second file"[..] }
        );
    }
    running.net.set(Mode::Works);
    first.t.sync_and_upload().await.unwrap();
    second.sync().await;
    let received = second.data().await.unwrap().boards.into_iter().find(|row| row.summary.board.id == board.board.id).unwrap().attachments;
    assert_eq!(received.len(), 2);
    for row in received {
        assert_eq!(
            second.read_pin_attachment(row.clone()).await.unwrap(),
            if row.name == "one.txt" { &b"first file"[..] } else { &b"second file"[..] }
        );
    }
    assert!(first.workspace().uploads().unwrap().is_empty());
    first.remove_pin_attachment(RemovePinAttachment { board: board.board.id, pin: pin.id, attachment: rows[0].id }).unwrap();
    first.t.sync_and_upload().await.unwrap();
    second.sync().await;
    let remaining = second.data().await.unwrap().boards.into_iter().find(|row| row.summary.board.id == board.board.id).unwrap().attachments;
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].name, "two.pdf");
}

#[tokio::test(flavor = "multi_thread")]
async fn pin_attachments_move_with_the_pin_and_copy_independently() {
    let Some((_storage, running)) = files::storage().await else { return };
    let bob = running.member("Bob").await;
    let phone = Phone::new();
    let first = Device::on(&phone, &running, &running.asha).await;
    let second = Device::new(&running, &bob).await;
    let from = first
        .create_board(CreateBoard {
            id: Id::new(),
            name: "Source".into(),
            description: String::new(),
            icon: String::new(),
            kind: "shared".into(),
            members: vec![bob.id],
        })
        .await
        .unwrap();
    let to = first
        .create_board(CreateBoard {
            id: Id::new(),
            name: "Destination".into(),
            description: String::new(),
            icon: String::new(),
            kind: "shared".into(),
            members: vec![bob.id],
        })
        .await
        .unwrap();
    let pin = first
        .add_pin(AddPin {
            board: from.board.id,
            id: Id::new(),
            url: "https://example.com".into(),
            title: "Original".into(),
            note: String::new(),
            section: None,
            tags: vec![],
        })
        .await
        .unwrap();
    first.sync().await;
    second.sync().await;
    running.net.set(Mode::Off);
    let attached = first
        .attach_pin_file(
            AttachPinFile {
                attachment: PinAttachmentRow {
                    id: Id::new(),
                    board_id: from.board.id,
                    pin_id: pin.id,
                    file: twodb_contract::FileId::new(),
                    name: "source.txt".into(),
                    kind: "text/plain".into(),
                    size: 6,
                    added_by: running.asha.id,
                    created_at: now(),
                    place: "a0".into(),
                },
            },
            &b"source"[..],
        )
        .unwrap();
    let copied = first
        .move_pin(MovePin {
            source_board: from.board.id,
            source_pin: pin.id,
            destination_board: to.board.id,
            destination_pin: Id::new(),
            section: None,
            r#move: false,
        })
        .await
        .unwrap();
    let copies = first.data().await.unwrap().boards.into_iter().find(|row| row.summary.board.id == to.board.id).unwrap().attachments;
    assert_eq!(copies.len(), 1, "copies: {copies:?}; source: {attached:?}");
    assert_ne!(copies[0].id, attached.id);
    assert_ne!(copies[0].file, attached.file);
    assert_eq!(first.read_pin_attachment(copies[0].clone()).await.unwrap(), b"source");
    let moved = first
        .move_pin(MovePin {
            source_board: from.board.id,
            source_pin: pin.id,
            destination_board: to.board.id,
            destination_pin: Id::new(),
            section: None,
            r#move: true,
        })
        .await
        .unwrap();
    let moved_attachment = first
        .data()
        .await
        .unwrap()
        .boards
        .into_iter()
        .find(|row| row.summary.board.id == to.board.id)
        .unwrap()
        .attachments
        .into_iter()
        .find(|row| row.id == attached.id)
        .unwrap();
    assert_eq!((moved_attachment.board_id, moved_attachment.pin_id, moved_attachment.file), (to.board.id, moved.id, attached.file));
    assert_eq!(first.read_pin_attachment(moved_attachment.clone()).await.unwrap(), b"source");
    running.net.set(Mode::Works);
    assert!(first.t.sync_and_upload().await.unwrap(), "all three files were uploaded");
    running.work().await;
    second.sync().await;
    let received = second.data().await.unwrap().boards.into_iter().find(|row| row.summary.board.id == to.board.id).unwrap();
    assert_eq!(received.items.iter().filter(|row| !row.archived).count(), 2);
    assert_eq!(received.attachments.len(), 2);
    for row in received.attachments {
        assert_eq!(second.read_pin_attachment(row).await.unwrap(), b"source");
    }
    first.remove_pin_attachment(RemovePinAttachment { board: to.board.id, pin: copied.id, attachment: copies[0].id }).unwrap();
    first.t.sync_and_upload().await.unwrap();
    second.sync().await;
    let remaining = second.data().await.unwrap().boards.into_iter().find(|row| row.summary.board.id == to.board.id).unwrap().attachments;
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].id, attached.id);
    assert_eq!(second.read_pin_attachment(remaining[0].clone()).await.unwrap(), b"source");
    assert!(first.workspace().uploads().unwrap().is_empty());
}

#[tokio::test]
async fn native_share_and_screenshot_commit_pin_and_encrypted_files_offline() {
    let Some((_storage, running)) = files::storage().await else { return };
    let phone = Phone::new();
    let first = Device::on(&phone, &running, &running.asha).await;
    let board = first.native_destination(None).await.unwrap();
    assert_eq!(first.native_destination(None).await.unwrap(), board);
    assert_eq!(first.native_destination_with_name(None).await.unwrap(), (board, "Private".into()));
    running.net.set(Mode::Off);
    let share = SharedPin {
        id: "android-share-1".into(),
        title: "Screen capture".into(),
        url: String::new(),
        note: "Saved after Android's consent".into(),
        board: Some(board.to_string()),
        section: None,
        files: vec![
            SharedFile { name: "screenshot.png".into(), kind: "image/png".into(), bytes: b"png-encrypted-frame".to_vec() },
            SharedFile { name: "page.txt".into(), kind: "text/plain".into(), bytes: b"shared text".to_vec() },
        ],
    };
    let saved = first.save_shared_pin(share.clone()).unwrap();
    assert_eq!(saved.attachments, 2);
    assert_eq!(first.save_shared_pin(share.clone()).unwrap(), saved);
    let pin = Id::derived("keeper.native_share", "android-share-1");
    let files = first
        .workspace()
        .read(|rows| {
            rows.all(PinAttachmentRow::query().filter(PinAttachmentRow::BOARD_ID.eq(board)).filter(PinAttachmentRow::PIN_ID.eq(pin)))
        })
        .unwrap();
    assert_eq!(files.len(), 2);
    for (file, expected) in files.iter().zip([b"png-encrypted-frame".as_slice(), b"shared text".as_slice()]) {
        assert_eq!(first.read_pin_attachment(file.clone()).await.unwrap(), expected);
    }
    refused(first.save_shared_pin(SharedPin { title: "Changed".into(), ..share }), "keeper.id_conflict");
    drop(first);
    let reopened = phone.reopen().await;
    let files = reopened
        .workspace()
        .read(|rows| {
            rows.all(PinAttachmentRow::query().filter(PinAttachmentRow::BOARD_ID.eq(board)).filter(PinAttachmentRow::PIN_ID.eq(pin)))
        })
        .unwrap();
    assert_eq!(reopened.read_pin_attachment(files[0].clone()).await.unwrap(), b"png-encrypted-frame");
    running.net.set(Mode::Works);
    reopened.sync().await;
    assert!(reopened.t.sync_and_upload().await.unwrap());
    let second = Device::new(&running, &running.asha).await;
    assert_eq!(second.read_pin_attachment(files[0].clone()).await.unwrap(), b"png-encrypted-frame");
}

#[tokio::test]
async fn native_share_rejects_bad_files_without_leaving_a_pin() {
    let running = start().await;
    let device = Device::new(&running, &running.asha).await;
    let board = device.native_destination(None).await.unwrap();
    let share = SharedPin {
        id: "bad-share".into(),
        title: "Bad".into(),
        url: String::new(),
        note: String::new(),
        board: Some(board.to_string()),
        section: None,
        files: vec![SharedFile { name: "../bad".into(), kind: "*/*".into(), bytes: vec![] }],
    };
    refused(device.save_shared_pin(share.clone()), "keeper.limit");
    let pin = Id::derived("keeper.native_share", "bad-share");
    assert!(device.workspace().read(|rows| rows.get::<PinRow>(&(board, pin))).unwrap().is_none());
    refused(
        device.save_shared_pin(SharedPin {
            files: vec![
                SharedFile { name: "good.png".into(), kind: "image/png".into(), bytes: b"one".to_vec() },
                SharedFile { name: String::new(), kind: "image/png".into(), bytes: b"two".to_vec() },
            ],
            ..share
        }),
        "keeper.invalid",
    );
    assert!(device.workspace().read(|rows| rows.get::<PinRow>(&(board, pin))).unwrap().is_none());
    assert!(device.workspace().uploads().unwrap().is_empty());
}

#[derive(Clone)]
struct LegacyPin {
    pin: PinRow,
    place: &'static str,
}
const fn legacy_column<T: twodb_contract::ColumnValue>(name: &'static str, id: bool) -> twodb_contract::ColumnInfo {
    twodb_contract::ColumnInfo {
        name,
        kind: T::KIND,
        nullable: T::NULLABLE,
        id,
        merge: twodb_contract::Merge::Last,
        index: false,
        file: false,
    }
}
fn legacy_pin_info() -> twodb_contract::TableInfo {
    use twodb_contract::Id;
    static COLUMNS: &[twodb_contract::ColumnInfo] = &[
        legacy_column::<Id<BoardRow>>("board_id", true),
        legacy_column::<Id<PinRow>>("id", true),
        legacy_column::<String>("kind", false),
        legacy_column::<String>("url", false),
        legacy_column::<String>("title", false),
        legacy_column::<String>("note", false),
        legacy_column::<Option<Id<BoardSectionRow>>>("section_id", false),
        legacy_column::<String>("place", false),
        legacy_column::<UserId>("pinned_by", false),
        legacy_column::<i64>("created_at", false),
        legacy_column::<bool>("archived", false),
        legacy_column::<String>("resolved_title", false),
        legacy_column::<String>("resolved_description", false),
        legacy_column::<String>("site_name", false),
        legacy_column::<String>("fetch_state", false),
        legacy_column::<Option<i64>>("fetched_at", false),
        legacy_column::<bool>("has_favicon", false),
        legacy_column::<bool>("has_image", false),
        legacy_column::<String>("health_state", false),
        legacy_column::<Option<i64>>("health_at", false),
        legacy_column::<String>("final_url", false),
    ];
    let mut info = PinRow::info();
    info.columns = COLUMNS;
    info.storage = &[];
    info
}
impl Row for LegacyPin {
    type Contract = Contract;
    type Key = <PinRow as Row>::Key;
    fn info() -> twodb_contract::TableInfo {
        legacy_pin_info()
    }
    fn key(&self) -> Self::Key {
        self.pin.key()
    }
    fn values(&self) -> Vec<twodb_contract::Value> {
        let json = serde_json::to_value(&self.pin).unwrap();
        legacy_pin_info()
            .columns
            .iter()
            .map(|column| {
                let value = json.get(column.name).unwrap_or(&serde_json::Value::String(self.place.into())).clone();
                match (column.kind, value) {
                    (_, serde_json::Value::Null) => twodb_contract::Value::Null,
                    (twodb_contract::Kind::Integer, serde_json::Value::Bool(v)) => twodb_contract::Value::Integer(i64::from(v)),
                    (twodb_contract::Kind::Integer, serde_json::Value::Number(v)) => twodb_contract::Value::Integer(v.as_i64().unwrap()),
                    (_, serde_json::Value::String(v)) => twodb_contract::Value::Text(v),
                    other => panic!("unexpected test value: {other:?}"),
                }
            })
            .collect()
    }
    fn from_values(_: Vec<twodb_contract::Value>) -> twodb_contract::Result<Self> {
        unreachable!("only the old app's writes are needed")
    }
}

#[tokio::test]
async fn old_pin_place_syncs_without_becoming_public_or_controlling_order() {
    let t = twodb_sdk_test::TestKernel::start(|k| k.plugin::<keeper::Keeper>()).await;
    let caller = t.as_user("asha");
    let board = Id::new();
    caller
        .call(CreateBoard { id: board, description: String::new(), icon: String::new(), name: "Chronological".into(), kind: "private".into(), members: vec![] })
        .await
        .unwrap();
    let mut tables = Contract::TABLES.to_vec();
    tables[Contract::TABLES.iter().position(|table| table().name == "pin").unwrap()] = legacy_pin_info;
    let mut old = t.device_with("asha", Contract::VERSION, &tables).await;
    old.sync().await;
    let make = |url: &str, title: &str, at| PinRow {
        board_id: board,
        id: Id::new(),
        kind: "link".into(),
        url: url.into(),
        title: title.into(),
        note: String::new(),
        section_id: None,
        pinned_by: twodb_sdk_test::user("asha"),
        created_at: at,
        archived: false,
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
    };
    let older = make("https://example.com/older", "Older", 1_000);
    let newer = make("https://example.com/newer", "Newer", 2_000);
    old.insert(&LegacyPin { pin: older.clone(), place: "zzzz" }, &[]);
    old.insert(&LegacyPin { pin: newer.clone(), place: "a0" }, &[]);
    let report = old.sync().await;
    assert!(report.refused.is_empty(), "old app must still sync: {report:?}");
    let data = caller.call(Data {}).await.unwrap();
    let rows = &data.boards.iter().find(|b| b.summary.board.id == board).unwrap().items;
    assert_eq!(rows.iter().map(|p| p.id).collect::<Vec<_>>(), vec![newer.id, older.id]);
    assert_eq!(serde_json::to_value(&older).unwrap().get("place"), None);
    assert_eq!(PinRow::info().storage.iter().map(|c| c.name).collect::<Vec<_>>(), vec!["place"]);
    assert!(PinRow::info().columns.iter().all(|c| c.name != "place"));
    let mut current = t.device::<Contract>("asha").await;
    current.sync().await;
    assert_eq!(current.all::<PinRow>().len(), 2);
    assert!(matches!(current.get("SELECT place FROM keeper__pin ORDER BY created_at DESC LIMIT 1").as_str(), "a0"));
    let found =
        caller.call(Search { text: String::new(), scope: "pins".into(), board: Some(board), after: None, count: 100 }).await.unwrap();
    assert_eq!(
        found
            .results
            .into_iter()
            .map(|r| match r {
                SearchResult::Pin(p) => p.pin.id,
                _ => unreachable!(),
            })
            .collect::<Vec<_>>(),
        vec![newer.id, older.id]
    );
}

#[tokio::test]
async fn encrypted_pin_database_reopens_with_its_retired_place_column() {
    let running = start().await;
    let phone = Phone::new();
    let device = Device::on(&phone, &running, &running.asha).await;
    let board = Id::new();
    device
        .create_board(CreateBoard { id: board, description: String::new(), icon: String::new(), name: "Reopen".into(), kind: "private".into(), members: vec![] })
        .await
        .unwrap();
    let pin = device
        .add_pin(AddPin {
            board,
            id: Id::new(),
            url: "https://example.com/older".into(),
            title: "Older".into(),
            note: String::new(),
            section: None,
            tags: vec![],
        })
        .await
        .unwrap();
    device.sync().await;
    let home = device.workspace().home().clone();
    drop(device);
    let key = phone.database_key(home.id);
    let database = rusqlite::Connection::open(phone.folder.path().join(home.id.to_string()).join("data.db")).unwrap();
    database.execute_batch(&format!("PRAGMA key = \"x'{key}'\"")).unwrap();
    // Test-only raw SQL connection: the ordinary device supplies all these functions.
    for name in ["_sync_on", "_sync_now", "_sync_sender", "_sync_author", "_sync_batch", "_sync_base"] {
        database
            .create_scalar_function(
                name,
                0,
                rusqlite::functions::FunctionFlags::SQLITE_UTF8 | rusqlite::functions::FunctionFlags::SQLITE_INNOCUOUS,
                |_| Ok(1_i64),
            )
            .unwrap();
    }
    database
        .create_scalar_function(
            "_sync_since",
            1,
            rusqlite::functions::FunctionFlags::SQLITE_UTF8 | rusqlite::functions::FunctionFlags::SQLITE_INNOCUOUS,
            |_| Ok(0_i64),
        )
        .unwrap();
    database
        .execute("UPDATE keeper__pin SET place = 'zzzz' WHERE board_id = ?1 AND id = ?2", [board.to_string(), pin.id.to_string()])
        .unwrap();
    let stored: String = database.query_row("SELECT name FROM _sync_schema WHERE name = 'place'", [], |r| r.get(0)).unwrap();
    assert_eq!(stored, "place");
    drop(database);
    let reopened = phone.reopen().await;
    let data = reopened.data().await.unwrap();
    let saved = data.boards.iter().find(|b| b.summary.board.id == board).unwrap().items.iter().find(|p| p.id == pin.id).unwrap().clone();
    assert_eq!(saved.created_at, pin.created_at);
    assert_eq!(serde_json::to_value(&saved).unwrap().get("place"), None);
    reopened
        .edit(Edit {
            operation: EditOperation::SavePin { pin: PinRow { title: "Edited without reordering".into(), ..saved }, tags: vec![] },
        })
        .await
        .unwrap();
    reopened.sync().await;
    drop(reopened);
}
