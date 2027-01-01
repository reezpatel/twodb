//! The production Cord schema from before message threads were removed still opens.
use cord::Cord;
use twodb_sdk::{ContractInfo, Error, Id, Result};
use twodb_sdk_test::{TestKernel, user};

/// The exact public table definitions immediately before `b287e3b0` removed message threads.
/// `include!` is intentional: this test must use that historical source, not a reduced imitation.
mod old_cord {
    use twodb_contract::prelude::*;
    contract!("cord",
        methods = [],
        tables = [PersonRow, ChatRow, MemberRow, MessageRow, ReactionRow, AttachmentRow, PinRow,
                  ReceiptRow, MyChatRow, MyThreadRow, StarRow, PreferenceRow, CallRow]);
    include!("../../tests/fixtures/old_tables.rs");
}

#[tokio::test]
async fn old_thread_schema_migrates_without_losing_messages() {
    let folder = tempfile::tempdir().unwrap();
    let tables = twodb_workspace::Tables {
        tables: old_cord::Contract::TABLES.iter().map(|t| t()).collect(),
        ..Default::default()
    };
    let all = twodb_workspace::Workspaces::open(folder.path(), tables, Default::default()).unwrap();
    let owner = user("the owner");
    let id = all.create("Cord before threads", owner).await.unwrap().id();
    let chat = Id::<cord_api::ChatRow>::new();
    let message = Id::<cord_api::MessageRow>::new();
    all.get(id)
        .unwrap()
        .transaction(move |c| {
            c.execute(
                "INSERT INTO cord__chat(id, kind, title, about, who_writes, created_by, created_at) VALUES(?1, 'group', 'Home', '', 'all', ?2, 1)",
                (&chat.to_string(), &owner.to_string()),
            ).map_err(Error::internal)?;
            c.execute(
                "INSERT INTO cord__member(chat_id, user_id, admin, added_by, joined_at) VALUES(?1, ?2, 1, ?2, 1)",
                (&chat.to_string(), &owner.to_string()),
            ).map_err(Error::internal)?;
            c.execute(
                "INSERT INTO cord__message(id, chat_id, number, thread_id, also_in_chat, sender_id, kind, text, notice, forwarded, sent_at)
                 VALUES(?1, ?2, 1, NULL, 1, ?3, 'text', 'keep this message', 'null', 0, 1)",
                (&message.to_string(), &chat.to_string(), &owner.to_string()),
            ).map_err(Error::internal)?;
            c.execute(
                "INSERT INTO cord__my_thread(user_id, message_id, chat_id, follows, read) VALUES(?1, ?2, ?3, 1, 1)",
                (&owner.to_string(), &message.to_string(), &chat.to_string()),
            ).map_err(Error::internal)?;
            Ok::<(), Error>(())
        })
        .await
        .unwrap();
    let before: Vec<(i64, String)> = {
        let db = rusqlite::Connection::open(folder.path().join(id.to_string()).join("db.sqlite")).unwrap();
        let mut q = db.prepare("SELECT t, name FROM _sync_schema WHERE c = 0 ORDER BY t").unwrap();
        let slots = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().collect::<Result<Vec<_>, _>>().unwrap();
        let old_slot = slots.iter().find(|(_, name)| name == "cord__my_thread").unwrap().0;
        let live: Vec<_> = cord_api::Contract::TABLES.iter().map(|t| t().full_name()).collect();
        // Insert another table after the retired slot to prove that later table numbers stay put.
        assert!(slots.iter().any(|(slot, name)| *slot > old_slot && live.contains(name)));
        slots
    };
    drop(all);

    let t = TestKernel::start_in(folder.path(), |k| k.plugin::<Cord>()).await;
    assert_eq!(t.workspace().id(), id);
    assert!(t.kernel().workspaces().broken_plugin(id, "cord").is_none());
    t.workspace()
        .transaction(move |c| {
            assert_eq!(c.query_row("SELECT text, also_in_chat FROM cord__message WHERE id = ?1", [&message.to_string()], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))).unwrap(), ("keep this message".into(), true));
            assert_eq!(c.query_row("SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'cord__my_thread'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
            assert_eq!(c.query_row("SELECT done FROM _kernel_migration WHERE plugin = 'cord'", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
            let mut q = c.prepare("SELECT t, name FROM _sync_schema WHERE c = 0 ORDER BY t").map_err(Error::internal)?;
            let after = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(Error::internal)?.collect::<std::result::Result<Vec<_>, _>>().map_err(Error::internal)?;
            assert_eq!(after, before, "retirement preserves the stable sync table slots");
            assert_eq!(c.query_row("SELECT count(*) FROM sqlite_schema WHERE type = 'trigger' AND name LIKE '_sync_cord__my_thread%'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
            Ok::<(), Error>(())
        })
        .await
        .unwrap();
    drop(t);

    // The migration is once-only, and a second current-plugin startup needs no quarantine either.
    let t = TestKernel::start_in(folder.path(), |k| k.plugin::<Cord>()).await;
    assert!(t.kernel().workspaces().broken_plugin(id, "cord").is_none());
    t.workspace().info().await.unwrap();
}
