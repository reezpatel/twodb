//! An old message-thread schema must not take other plugins offline.
use healthy as healthy_api;
use twodb_sdk::prelude::*;
use twodb_sdk_test::{TestKernel, user};

mod old_cord {
    use twodb_contract::prelude::*;
    contract!("cord", tables = [MessageRow, MyThreadRow]);

    #[table(sync, visible = "workspace")]
    pub struct MessageRow {
        pub id: Id<MessageRow>,
        pub thread_id: Option<Id<MessageRow>>,
        pub also_in_chat: bool,
        pub text: String,
        /// An obsolete field that the new contract forgets to mark as storage-only.
        pub unexpected_retired: String,
    }
    #[table(sync, visible = "owner", owner = "user_id")]
    pub struct MyThreadRow {
        #[id]
        pub user_id: UserId,
        #[id]
        pub message_id: Id<MessageRow>,
        pub chat_id: String,
        pub follows: bool,
        #[merge(max)]
        pub read: i64,
    }
}

mod new_cord {
    use twodb_contract::prelude::*;
    contract!("cord", tables = [MessageRow]);
    #[table(sync, visible = "workspace")]
    pub struct MessageRow {
        pub id: Id<MessageRow>,
        pub text: String,
    }
}

mod healthy {
    use twodb_contract::prelude::*;
    contract!("healthy", methods = [Ping], tables = [NoteRow]);

    #[method("healthy.ping", public)]
    pub struct Ping;
    impl Returns for Ping {
        type Output = String;
        type Error = Error;
    }
    #[table(sync, visible = "workspace")]
    pub struct NoteRow {
        pub id: Id<NoteRow>,
        pub text: String,
    }
}

mod old_plugin {
    use super::old_cord as cord_api;
    use twodb_sdk::prelude::*;
    twodb_sdk::plugin!(OldCord, inline = "id = 'cord'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
    impl Plugin for OldCord {
        fn register(_: &mut Registrar<Self>) {}
    }
}

mod new_plugin {
    use super::new_cord as cord_api;
    use twodb_sdk::prelude::*;
    twodb_sdk::plugin!(NewCord, inline = "id = 'cord'\nversion = '0.1.1'\ncapabilities = ['db']\nscope.spaces = 'none'");
    impl Plugin for NewCord {
        fn register(_: &mut Registrar<Self>) {}
    }
}
use new_plugin::NewCord;

twodb_sdk::plugin!(Healthy, inline = "id = 'healthy'\nversion = '0.1.0'\ncapabilities = ['db']\nscope.spaces = 'none'");
impl Plugin for Healthy {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |_: Cx<Self>, _: healthy::Ping| Ok("healthy".to_string()));
    }
}

/// Simulates a server upgrade that forgot the migration. Only Cord is quarantined.
#[tokio::test]
async fn a_retired_plugin_schema_does_not_stop_the_workspace() {
    let folder = tempfile::tempdir().unwrap();
    // Create an old file and close it before the new plugin can touch its schema.
    let old = twodb_workspace::Workspaces::open(
        folder.path(),
        twodb_workspace::Tables { tables: vec![old_cord::MessageRow::info(), healthy::NoteRow::info()], ..Default::default() },
        Default::default(),
    )
    .unwrap();
    let owner = user("the owner");
    let id = old.create("Test", owner).await.unwrap().id();
    old.get(id).unwrap().transaction(|c| c.execute("INSERT INTO cord__message(id, text) VALUES('m', 'kept')", []).map_err(Error::internal).map(drop)).await.unwrap();
    drop(old);

    let t = TestKernel::start_in(folder.path(), |k| k.plugin::<NewCord>().plugin::<Healthy>()).await;
    assert_eq!(t.as_user("asha").call(healthy::Ping).await.unwrap(), "healthy");
    t.workspace()
        .transaction(|c| {
            assert_eq!(c.query_row("SELECT text FROM cord__message WHERE id = 'm'", [], |r| r.get::<_, String>(0)).unwrap(), "kept");
            assert_eq!(c.query_row("SELECT count(*) FROM sqlite_schema WHERE name = 'cord__message'", [], |r| r.get::<_, i64>(0)).unwrap(), 1, "retired Cord tables are retained, not dropped");
            c.execute("INSERT INTO healthy__note(id, text) VALUES('n', 'still works')", []).map_err(Error::internal).map(drop)
        })
        .await
        .unwrap();

    let mut device = t.device_with("asha", "0.1.0", &[new_cord::MessageRow::info, healthy::NoteRow::info]).await;
    device.run("INSERT INTO healthy__note(id, text) VALUES('offline', 'from device')");
    let report = device.sync().await;
    assert!(report.waiting.is_empty() || report.waiting.iter().any(|w| w.table == "cord__message"), "{:?}", report.waiting);
    assert!(!device.has_unsent(), "the healthy edit reached the server; Cord has no local edit in this test");
    assert_eq!(device.get("SELECT text FROM cord__message"), "null", "a new device does not download the quarantined table");
    assert_eq!(device.get("SELECT text FROM healthy__note WHERE id = 'n'"), "still works");
    assert_eq!(t.workspace().transaction(|c| c.query_row("SELECT text FROM healthy__note WHERE id = 'offline'", [], |r| r.get::<_, String>(0)).map_err(Error::internal)).await.unwrap(), "from device");
    assert_eq!(t.workspace().id(), id);
    let c = twodb_sdk::runtime::Connection::open(folder.path().join(id.to_string()).join("db.sqlite")).unwrap();
    let saved = c.query_row("SELECT plugin, why FROM _kernel_broken_plugin", [], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).unwrap();
    assert_eq!(saved.0, "cord");
    assert!(saved.1.starts_with("column cord__message.") && saved.1.ends_with(" is in the database but not in the schema"), "{saved:?}");
    drop(c);
    assert_eq!(t.kernel().workspaces().broken_plugin(t.workspace().id(), "cord").unwrap().code, "plugin.schema");
    assert_eq!(t.workspace().info().await.unwrap().owner, owner);
}
