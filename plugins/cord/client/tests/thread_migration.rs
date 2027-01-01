//! An encrypted app database from before message threads were removed can reopen after an upgrade.
#![allow(dead_code)]
#[path = "app/common.rs"]
mod common;
use common::*;
use cord_api::*;
use std::sync::Arc;
use twodb_client::{Client, MemorySecrets, Settings};
use twodb_contract::prelude::*;

mod old_cord {
    use twodb_contract::prelude::*;
    contract!("cord",
        methods = [],
        tables = [PersonRow, ChatRow, MemberRow, MessageRow, ReactionRow, AttachmentRow, PinRow,
                  ReceiptRow, MyChatRow, MyThreadRow, StarRow, PreferenceRow, CallRow]);
    include!("../../tests/fixtures/old_tables.rs");
}

fn old_settings(folder: &std::path::Path, secrets: Arc<MemorySecrets>) -> Settings {
    let mut settings = Settings::new(folder, secrets, "twodb-cord://signed-in").contract::<old_cord::Contract>();
    settings.timing.waits = never();
    settings
}

#[tokio::test]
async fn old_encrypted_workspace_reopens_without_losing_messages() {
    let server = start().await;
    let phone = Phone::new();
    let secrets = Arc::new(MemorySecrets::default());
    let client = Client::open(old_settings(phone.folder.path(), secrets.clone())).await.unwrap();
    let workspace = pair(&server, &client, &server.asha).await;
    let home = workspace.home().id;
    let chat = Id::<old_cord::ChatRow>::new();
    let message = Id::<old_cord::MessageRow>::new();
    let thread = old_cord::MyThreadRow { user_id: server.asha.id, message_id: message, chat_id: chat, follows: true, read: 1 };
    let old_message = old_cord::MessageRow {
        id: message, chat_id: chat, number: Some(1), thread_id: None, also_in_chat: true, quote_id: None, sender_id: server.asha.id,
        kind: "text".into(), text: "keep me".into(), call_id: None, notice: Json(None), forwarded: false, via: None,
        sent_at: 1, edited_at: None, deleted_at: None,
    };
    workspace.edit(|tx| {
        tx.insert(&thread)?;
        tx.insert(&old_message)?;
        Ok::<(), Error>(())
    }).unwrap();
    client.close();

    let client = Client::open(settings(phone.folder.path(), secrets.clone(), never())).await.unwrap();
    let workspace = client.workspace(home).await.unwrap();
    let message: Id<MessageRow> = message.to_string().parse().unwrap();
    let found = workspace.read(|rows| rows.get::<MessageRow>(&message)).unwrap().unwrap();
    assert_eq!(found.text, "keep me");
    // The current schema does not expose MyThreadRow any more, and the message edit remains
    // available for sync after the migration.
    let pending = workspace.edit(|tx| Ok::<_, Error>(!tx.all_sent())).unwrap();
    assert!(pending);
    client.close();
}
