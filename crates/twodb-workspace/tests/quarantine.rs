//! An incompatible synced table is quarantined without harming other plugins or workspaces.
use twodb_contract::prelude::*;
use twodb_workspace::{Tables, Workspaces};

mod old_api {
    use twodb_contract::prelude::*;
    contract!("cord", tables = [MessageRow, MyThreadRow]);
    #[table(sync, visible = "workspace")]
    pub struct MessageRow {
        pub id: Id<MessageRow>,
        pub thread_id: Option<Id<MessageRow>>,
        pub text: String,
    }
    #[table(sync, visible = "workspace")]
    pub struct MyThreadRow {
        pub id: Id<MyThreadRow>,
        pub message_id: String,
    }
    #[table(visible = "server")]
    pub struct PrivateRow {
        pub id: Id<PrivateRow>,
    }
}
mod broken_api {
    use twodb_contract::prelude::*;
    contract!("cord", tables = [MessageRow]);
    #[table(sync, visible = "workspace")]
    pub struct MessageRow {
        pub id: Id<MessageRow>,
        pub text: String,
    }
    #[table(visible = "server")]
    pub struct PrivateRow {
        pub id: Id<PrivateRow>,
    }
}
mod fixed_api {
    use twodb_contract::prelude::*;
    contract!("cord", tables = [MessageRow]);
    #[table(sync, visible = "workspace")]
    pub struct MessageRow {
        pub id: Id<MessageRow>,
        #[storage]
        pub thread_id: Option<Id<MessageRow>>,
        pub text: String,
    }
    #[table(visible = "server")]
    pub struct PrivateRow {
        pub id: Id<PrivateRow>,
    }
}
mod healthy_api {
    use twodb_contract::prelude::*;
    contract!("healthy", tables = [NoteRow]);
    #[table(sync, visible = "workspace")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub text: String,
    }
}

#[derive(Clone, Copy)]
enum Version { Old, Unexpected, Fixed }
fn tables(version: Version) -> Tables {
    Tables {
        tables: match version {
            Version::Old => vec![old_api::MessageRow::info(), old_api::MyThreadRow::info(), old_api::PrivateRow::info()],
            Version::Unexpected => vec![broken_api::MessageRow::info(), broken_api::PrivateRow::info()],
            Version::Fixed => vec![fixed_api::MessageRow::info(), fixed_api::PrivateRow::info()],
        }
        .into_iter()
        .chain([healthy_api::NoteRow::info()])
        .collect(),
        migrations: if matches!(version, Version::Fixed) {
            vec![("cord", vec!["DROP TABLE cord__my_thread"]), ("healthy", vec![])]
        } else {
            vec![("cord", vec![]), ("healthy", vec![])]
        },
        retired: if matches!(version, Version::Fixed) { vec!["cord__my_thread"] } else { vec![] },
        schema: vec![("cord", "CREATE INDEX IF NOT EXISTS cord_retired_private ON cord__private(id)"), ("healthy", "CREATE INDEX IF NOT EXISTS healthy_note_text ON healthy__note(text)")],
        ..Default::default()
    }
}

#[tokio::test]
async fn quarantine_is_per_workspace_and_a_fixed_schema_recovers() {
    let folder = tempfile::tempdir().unwrap();
    let all = Workspaces::open(folder.path(), tables(Version::Old), Default::default()).unwrap();
    let owner = Id::new();
    let bad = all.create("Old", owner).await.unwrap().id();
    let good = all.create("Current", owner).await.unwrap().id();
    drop(all);

    // A plugin that unexpectedly forgot storage-only columns and an explicit retirement is
    // quarantined in the old workspace only. Its private invariant must not run there.
    let all = Workspaces::open(folder.path(), tables(Version::Unexpected), Default::default()).unwrap();
    all.get(bad).unwrap().info().await.unwrap();
    assert!(all.broken_plugin(bad, "cord").is_some());
    assert!(all.broken_plugin(good, "cord").is_none());
    assert!(all.broken_plugin(bad, "healthy").is_none());
    all.get(good)
        .unwrap()
        .transaction(|c| c.execute("INSERT INTO healthy__note(id, text) VALUES('n', 'healthy')", []).map_err(twodb_contract::Error::internal).map(drop))
        .await
        .unwrap();
    drop(all);

    // The corrected contract keeps the retired column for additive sync and explicitly retires
    // the dropped table. It opens both workspaces and clears stale persisted quarantine.
    let all = Workspaces::open(folder.path(), tables(Version::Fixed), Default::default()).unwrap();
    all.get(bad).unwrap().info().await.unwrap();
    assert!(all.broken_plugin(bad, "cord").is_none(), "{:?}", all.broken_plugin(bad, "cord"));
    assert!(all.broken_plugin(good, "cord").is_none());
    drop(all);
    let all = Workspaces::open(folder.path(), tables(Version::Fixed), Default::default()).unwrap();
    all.get(bad).unwrap().info().await.unwrap();
    assert!(all.broken_plugin(bad, "cord").is_none());
    assert!(all.broken_plugin(good, "cord").is_none());
    let db = rusqlite::Connection::open(folder.path().join(bad.to_string()).join("db.sqlite")).unwrap();
    assert_eq!(db.query_row("SELECT count(*) FROM _kernel_broken_plugin", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    assert_eq!(db.query_row("SELECT done FROM _kernel_migration WHERE plugin = 'cord'", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(db.query_row("SELECT count(*) FROM _sync_schema WHERE c = 0 AND name = 'cord__my_thread'", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
}
