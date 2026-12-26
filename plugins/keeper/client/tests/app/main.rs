mod common;
use common::*;
use keeper_api::*;
use serde_json::json;
use twodb_contract::{Id, Row};

#[tokio::test]
async fn native_local_writes_search_and_real_sync() {
    let running = start().await;
    let device = Device::new(&running, &running.asha).await;
    let board_id = Id::new();
    let created = device
        .create_board(CreateBoard { id: board_id, description: String::new(), name: "Offline board".into(), kind: "private".into(), members: vec![] })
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

#[tokio::test]
async fn encrypted_share_drafts_survive_restart_and_confirm_without_cross_workspace_flush() {
    let running = start().await;
    let phone = Phone::new();
    let first = Device::on(&phone, &running, &running.asha).await;
    let id = keeper_client::save_intake(first.workspace(), &json!({
        "stableId": "share-1", "url": "https://example.com/private?token=redacted",
        "title": "Private shared title", "note": "Keep the whole draft", "destination": "bookmark"
    })).unwrap();
    assert_eq!(id, "share-1");
    keeper_client::save_intake(first.workspace(), &json!({
        "stableId": "share-1", "url": "https://example.com/private?token=redacted",
        "title": "Private shared title", "note": "Keep the whole draft", "destination": "bookmark"
    })).unwrap();
    refused(keeper_client::save_intake(first.workspace(), &json!({
        "stableId": "share-1", "url": "https://example.com/changed", "destination": "bookmark"
    })), "keeper.id_conflict");
    assert_eq!(keeper_client::intake_drafts(first.workspace()).unwrap().len(), 1);
    let home = first.workspace().home().clone();
    let folder = phone.folder.path().join(home.id.to_string()).join("files");
    let payload = folder.join("keeper-intake-share-1-private");
    let encrypted = std::fs::read(&payload).unwrap();
    let text = String::from_utf8_lossy(&encrypted);
    assert!(!text.contains("example.com") && !text.contains("Private shared title"));
    drop(first);

    let reopened = phone.reopen().await;
    let drafts = keeper_client::intake_drafts(reopened.workspace()).unwrap();
    assert_eq!(drafts.len(), 1);
    assert_eq!(drafts[0].title, "Private shared title");
    assert_eq!(drafts[0].note, "Keep the whole draft");
    assert_eq!(drafts[0].workspace, home.workspace);
    assert_eq!(drafts[0].user, home.user);
    keeper_client::confirm_intake(reopened.workspace(), Some("share-1")).unwrap();
    assert!(keeper_client::intake_drafts(reopened.workspace()).unwrap().is_empty());
    refused(keeper_client::confirm_intake(reopened.workspace(), Some("share-1")), "keeper.intake_missing");
    drop(reopened);
}
