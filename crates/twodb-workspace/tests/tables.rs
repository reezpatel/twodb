//! What devices get and may change, and how tables grow.
use db_sync::{Device, Hub, Outcome, Report, Schema, Table};
use rusqlite::Connection;
use std::path::Path;
use twodb_contract::{Error, Id, Row, TableInfo, UserId};
use twodb_workspace::{Keys, Tables, Workspaces, app_schema, testing};

mod notes_api {
    use twodb_contract::prelude::*;
    contract!("my-notes", tables = [PageRow, DiaryRow, ChatRow, ChatMemberRow]);
    // The child first: the order must not matter.
    #[table(sync, visible = "parent(DiaryRow, diary_id)")]
    pub struct PageRow {
        #[id]
        pub diary_id: Id<DiaryRow>,
        #[id]
        pub name: String,
    }
    #[table(sync, spaces, visible = "owner", owner = "user_id")]
    pub struct DiaryRow {
        pub id: Id<DiaryRow>,
        pub user_id: UserId,
        pub photo: Option<FileId>,
        #[merge(sum)]
        pub views: i64,
        pub color: Option<String>,
    }
    #[table(sync, visible = "members(ChatMemberRow, chat_id)")]
    pub struct ChatRow {
        pub id: Id<ChatRow>,
        pub title: String,
    }
    #[table(sync, visible = "members(ChatMemberRow, chat_id)", owner = "user_id")]
    pub struct ChatMemberRow {
        #[id]
        pub chat_id: Id<ChatRow>,
        #[id]
        pub user_id: UserId,
    }
}

fn user(name: &str) -> UserId {
    Id::derived("test.user", name)
}
fn synced() -> Tables {
    use notes_api::*;
    Tables { tables: Contract::TABLES.iter().map(|t| t()).collect(), ..Default::default() }
}
use twodb_contract::ContractInfo;

struct Phone(UserId, Device);
impl Phone {
    fn new(name: &str) -> Self {
        let schema = Schema::new()
            .table(Table::new("kernel__space", &["id"]).text("name"))
            .table(Table::new("my_notes__diary", &["id"]).text("user_id").nullable("photo", db_sync::Type::Text).sum("views").nullable("color", db_sync::Type::Text).scope("user", "user_id"))
            .table(Table::new("my_notes__diary__space", &["item", "space"]).parent("my_notes__diary", "item"))
            .table(Table::new("my_notes__page", &["diary_id", "name"]).parent("my_notes__diary", "diary_id"))
            .table(Table::new("my_notes__chat", &["id"]).text("title").scope("my_notes__chat_member__chat_id", "id"))
            .table(Table::new("my_notes__chat_member", &["chat_id", "user_id"]).scope("my_notes__chat_member__chat_id", "chat_id"))
            .grant(&["my_notes__chat_member"], "SELECT 'my_notes__chat_member__chat_id', chat_id FROM my_notes__chat_member WHERE user_id = ?1");
        Phone(user(name), Device::open(Connection::open_in_memory().unwrap(), schema).unwrap())
    }
    fn sync(&mut self, hub: &mut Hub) -> Report {
        loop {
            let reply = hub.handle(&self.0.to_string(), &self.1.request().unwrap()).unwrap();
            if let Outcome::Done(report) = self.1.receive(&reply).unwrap() {
                assert!(report.waiting.is_empty(), "the tables on both sides are the same");
                return report;
            }
        }
    }
    fn run(&self, sql: &str) {
        self.1.conn().execute_batch(sql).unwrap();
    }
    fn count(&self, table: &str) -> i64 {
        self.1.conn().query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap()
    }
}

async fn hub(folder: &Path) -> Hub {
    let all = Workspaces::open(folder, synced(), Keys::default()).unwrap();
    let id = all.create("Test", user("asha")).await.unwrap().id();
    drop(all);
    testing::hub(&folder.join(id.to_string()).join("db.sqlite"), &synced())
}

#[tokio::test]
async fn devices_follow_the_same_rules() {
    let folder = tempfile::tempdir().unwrap();
    let mut hub = hub(folder.path()).await;
    let (mut asha, mut ben, mut cleo) = (Phone::new("asha"), Phone::new("ben"), Phone::new("cleo"));
    asha.sync(&mut hub);
    let space: String = asha.1.conn().query_row("SELECT id FROM kernel__space", [], |r| r.get(0)).unwrap();

    // Private, in a space, with a page: all of it reaches only its owner.
    asha.run(&format!(
        "INSERT INTO my_notes__diary(id, user_id) VALUES('d', '{}');
         INSERT INTO my_notes__diary__space VALUES('d', '{space}', NULL);
         INSERT INTO my_notes__page(diary_id, name) VALUES('d', 'p');",
        user("asha")
    ));
    assert!(asha.sync(&mut hub).refused.is_empty());
    let mut tablet = Phone::new("asha");
    tablet.sync(&mut hub);
    ben.sync(&mut hub);
    for table in ["my_notes__diary", "my_notes__diary__space", "my_notes__page"] {
        assert_eq!((tablet.count(table), ben.count(table)), (1, 0), "{table}");
    }
    asha.run("INSERT INTO my_notes__diary__space(item, space) VALUES('d', 'made up')");
    assert_eq!(asha.sync(&mut hub).refused.len(), 1);
    ben.run(&format!("INSERT INTO my_notes__diary(id, user_id) VALUES('e', '{}')", user("asha")));
    assert_eq!(ben.sync(&mut hub).refused.len(), 1);

    // A chat: started by its first member, who lets others in.
    let member = |who| format!("INSERT INTO my_notes__chat_member(chat_id, user_id) VALUES('c', '{}');", user(who));
    asha.run(&format!("INSERT INTO my_notes__chat(id, title) VALUES('c', 'lunch'); {}{}", member("asha"), member("ben")));
    assert!(asha.sync(&mut hub).refused.is_empty());
    ben.sync(&mut hub);
    cleo.run(&member("cleo"));
    assert_eq!(cleo.sync(&mut hub).refused.len(), 1);
    assert_eq!((ben.count("my_notes__chat"), cleo.count("my_notes__chat")), (1, 0));
    ben.run(&format!("DELETE FROM my_notes__chat_member WHERE user_id = '{}'", user("ben")));
    assert!(ben.sync(&mut hub).refused.is_empty());
    assert_eq!(ben.count("my_notes__chat"), 0);
}

#[tokio::test]
async fn devices_cannot_take_files_of_others() {
    let folder = tempfile::tempdir().unwrap();
    let mut hub = hub(folder.path()).await;
    let (mut asha, mut ben) = (Phone::new("asha"), Phone::new("ben"));
    let file = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    let add = |id: &str, who, file: &str| format!("INSERT INTO my_notes__diary(id, user_id, photo) VALUES('{id}', '{}', '{file}')", user(who));
    asha.run(&add("a", "asha", file));
    assert!(asha.sync(&mut hub).refused.is_empty());
    asha.run("UPDATE my_notes__diary SET color = 'red'");
    assert!(asha.sync(&mut hub).refused.is_empty());
    ben.run(&add("b", "ben", file));
    ben.run(&add("c", "ben", "../../secret"));
    ben.run(&add("d", "ben", &file.to_lowercase()));
    ben.run(&format!("{}; {}", add("e", "ben", "01ARZ3NDEKTSV4RRFFQ69G5FAW"), add("f", "ben", "")));
    assert_eq!(ben.sync(&mut hub).refused.len(), 3);
    ben.run(&format!("UPDATE my_notes__diary SET photo = '{file}' WHERE id = 'e'"));
    assert_eq!(ben.sync(&mut hub).refused.len(), 1);
    let files = || {
        let mut q = hub.conn().prepare("SELECT id || ' ' || replace(place, char(31), ' ') || ' ' || (deleted IS NULL) FROM _kernel_file ORDER BY id").unwrap();
        q.query_map([], |r| r.get::<_, String>(0)).unwrap().collect::<Result<Vec<_>, _>>().unwrap()
    };
    assert_eq!(files(), [format!("{file} my_notes__diary.photo a 1"), "01ARZ3NDEKTSV4RRFFQ69G5FAW my_notes__diary.photo e 1".into()]);
}

/// A synced table without and with indexes over several columns.
mod growing {
    pub mod first {
        use twodb_contract::prelude::*;
        contract!("example", tables = [MailRow]);
        #[table(sync, visible = "owner", owner = "owner_id")]
        pub struct MailRow {
            pub id: Id<MailRow>,
            pub owner_id: UserId,
            #[index]
            pub place: String,
            pub at: i64,
        }
    }
    /// `place` keeps its own mark, which is not needed any more.
    pub mod second {
        use twodb_contract::prelude::*;
        contract!("example", tables = [MailRow]);
        #[table(sync, visible = "owner", owner = "owner_id", index = "owner_id, place, at", index = "place,at")]
        pub struct MailRow {
            pub id: Id<MailRow>,
            pub owner_id: UserId,
            #[index]
            pub place: String,
            pub at: i64,
        }
    }
}

#[tokio::test]
async fn an_index_does_not_disturb_apps() {
    use growing::*;
    let folder = tempfile::tempdir().unwrap();
    let tables = |t: TableInfo| Tables { tables: vec![t], ..Default::default() };
    let all = Workspaces::open(folder.path(), tables(first::MailRow::info()), Keys::default()).unwrap();
    let id = all.create("Test", user("asha")).await.unwrap().id();
    drop(all);
    let indexes = |c: &Connection| {
        let mut q = c.prepare("SELECT name FROM sqlite_schema WHERE type = 'index' AND name GLOB '_kernel_example*' ORDER BY name").unwrap();
        q.query_map([], |r| r.get::<_, String>(0)).unwrap().collect::<Result<Vec<_>, _>>().unwrap()
    };
    let file = folder.path().join(id.to_string()).join("db.sqlite");
    // An app of each version, made before the server was updated.
    let app = |t: fn() -> TableInfo| Phone(user("asha"), Device::open(Connection::open_in_memory().unwrap(), app_schema(&[("0.1.0", &[t])])).unwrap());
    let (mut old, mut new) = (app(first::MailRow::info), app(second::MailRow::info));
    let mail = |id: &str| format!("INSERT INTO example__mail(id, owner_id, place, at) VALUES('{id}', '{}', 'inbox', 5)", user("asha"));
    {
        let mut hub = testing::hub(&file, &tables(first::MailRow::info()));
        old.run(&mail("a"));
        old.sync(&mut hub);
        new.sync(&mut hub);
        assert_eq!(indexes(hub.conn()), ["_kernel_example__mail_by_owner_id", "_kernel_example__mail_by_place"]);
    }
    // Twice, as it runs at each start.
    for _ in 0..2 {
        let all = Workspaces::open(folder.path(), tables(second::MailRow::info()), Keys::default()).unwrap();
        let w = all.get(id).unwrap();
        assert_eq!(w.transaction(move |c| Ok::<_, Error>(indexes(c))).await.unwrap(), ["_kernel_example__mail_by_owner_id", "_kernel_example__mail_by_owner_id$place$at", "_kernel_example__mail_by_place$at"]);
        let plan = w.transaction(|c| {
            let q = "EXPLAIN QUERY PLAN SELECT * FROM example__mail r WHERE r.owner_id = 'x' AND r.place = 'inbox' ORDER BY r.at DESC LIMIT 5";
            c.query_row(q, [], |r| r.get::<_, String>(3)).map_err(Error::internal)
        });
        assert_eq!(plan.await.unwrap(), "SEARCH r USING INDEX _kernel_example__mail_by_owner_id$place$at (owner_id=? AND place=?)");
        // How db-sync reads a page for a new device. Sorting all rows for each page would be slow.
        let page = w.transaction(|c| {
            let mut q = c.prepare("EXPLAIN QUERY PLAN SELECT _id, id FROM example__mail WHERE owner_id = 'x' AND _id > 5 ORDER BY _id").unwrap();
            Ok::<_, Error>(q.query_map([], |r| r.get::<_, String>(3)).unwrap().collect::<Result<Vec<_>, _>>().unwrap())
        });
        assert_eq!(page.await.unwrap(), ["SEARCH example__mail USING INDEX _kernel_example__mail_by_owner_id (owner_id=? AND rowid>?)"]);
    }
    {
        let mut hub = testing::hub(&file, &tables(second::MailRow::info()));
        for phone in [&mut old, &mut new] {
            assert!(phone.sync(&mut hub).changed.is_empty(), "nothing is sent again");
        }
        new.run(&mail("b"));
        new.sync(&mut hub);
        old.sync(&mut hub);
        assert_eq!((old.count("example__mail"), new.count("example__mail")), (2, 2));
    }
    // Back to the version without them.
    let all = Workspaces::open(folder.path(), tables(first::MailRow::info()), Keys::default()).unwrap();
    assert_eq!(all.get(id).unwrap().transaction(move |c| Ok::<_, Error>(indexes(c))).await.unwrap(), ["_kernel_example__mail_by_owner_id", "_kernel_example__mail_by_place"]);
}

mod versions {
    pub mod first {
        use twodb_contract::prelude::*;
        contract!("example");
        #[table(visible = "server")]
        pub struct JobRow {
            pub id: Id<JobRow>,
            pub count: i64,
        }
    }
    pub mod second {
        use twodb_contract::prelude::*;
        contract!("example");
        #[table(visible = "server")]
        pub struct JobRow {
            pub id: Id<JobRow>,
            pub count: i64,
            #[index]
            pub note: String,
            pub until: Option<i64>,
        }
    }
    pub mod third {
        use twodb_contract::prelude::*;
        contract!("example");
        #[table(visible = "server")]
        pub struct JobRow {
            pub id: Id<JobRow>,
            pub count: String,
            pub until: Option<i64>,
        }
    }
}
const TO_TEXT: &[&str] = &["ALTER TABLE example__job RENAME COLUMN count TO old;
    ALTER TABLE example__job ADD COLUMN count TEXT NOT NULL DEFAULT '';
    UPDATE example__job SET count = 'n' || old;
    ALTER TABLE example__job DROP COLUMN old;
    ALTER TABLE example__job DROP COLUMN note;"];

#[tokio::test]
async fn tables_on_the_server_grow_and_change() {
    use versions::*;
    let folder = tempfile::tempdir().unwrap();
    let open = |t: TableInfo, steps: &[&'static str]| {
        Workspaces::open(folder.path(), Tables { tables: vec![t], migrations: vec![("example", steps.to_vec())], ..Default::default() }, Keys::default()).unwrap()
    };
    let sql = |s: &'static str| move |c: &Connection| c.query_row(s, [], |r| r.get::<_, String>(0)).map_err(Error::internal);

    let id = {
        let all = open(first::JobRow::info(), &[]);
        let w = all.create("Test", user("asha")).await.unwrap();
        w.transaction(|c| c.execute("INSERT INTO example__job VALUES('a', 5)", []).map_err(Error::internal)).await.unwrap();
        w.id()
    };
    // A new column needs nothing.
    for _ in 0..2 {
        let w = open(second::JobRow::info(), &[]).get(id).unwrap();
        assert_eq!(w.transaction(sql("SELECT count || note || (until IS NULL) FROM example__job")).await.unwrap(), "51");
        assert_eq!(w.transaction(sql("SELECT name FROM sqlite_schema WHERE name = '_kernel_example__job_by_note'")).await.unwrap(), "_kernel_example__job_by_note");
    }
    // Another type does.
    let e = open(third::JobRow::info(), &[]).get(id).unwrap().info().await.unwrap_err();
    assert!(e.detail.unwrap().contains("change it with a migration"));
    let e = open(third::JobRow::info(), &["ALTER TABLE example__job ADD COLUMN x; SELECT nonsense"]).get(id).unwrap().info().await.unwrap_err();
    assert!(e.detail.unwrap().contains("migration of example"));
    for _ in 0..2 {
        let w = open(third::JobRow::info(), TO_TEXT).get(id).unwrap();
        assert_eq!(w.transaction(sql("SELECT count FROM example__job")).await.unwrap(), "n5", "it ran once, and the failed one left nothing");
    }
    // A new workspace starts with the newest tables.
    let all = open(third::JobRow::info(), TO_TEXT);
    all.create("New", user("asha")).await.unwrap().info().await.unwrap();
    drop(all);
    // Going back is refused instead of damaging the data.
    let e = open(third::JobRow::info(), &[]).get(id).unwrap().info().await.unwrap_err();
    assert!(e.detail.unwrap().contains("newer version"));
}
