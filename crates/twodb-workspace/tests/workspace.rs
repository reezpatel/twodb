use db_sync::{Device, Outcome, Schema, Table};
use rusqlite::Connection;
use std::{fs, path::Path};
use twodb_contract::{Error, Id, Result, Row, UserId};
use twodb_workspace::{Keys, Tables, Workspace, Workspaces};

mod example_api {
    use twodb_contract::prelude::*;
    contract!("example", tables = [ItemRow]);
    #[table(sync, visible = "workspace")]
    pub struct ItemRow {
        pub id: Id<ItemRow>,
        pub title: String,
    }
}

fn tables() -> Tables {
    Tables { tables: vec![example_api::ItemRow::info()], ..Default::default() }
}
fn user(name: &str) -> UserId {
    Id::derived("test.user", name)
}
fn open(folder: &Path) -> Workspaces {
    Workspaces::open(folder, tables(), Keys::default()).unwrap()
}
async fn made() -> (tempfile::TempDir, Workspaces, Workspace) {
    let folder = tempfile::tempdir().unwrap();
    let all = open(folder.path());
    let w = all.create(" Home ", user("asha")).await.unwrap();
    (folder, all, w)
}
#[track_caller]
fn refused<T: std::fmt::Debug>(result: Result<T>, code: &str) {
    assert_eq!(result.unwrap_err().code, code);
}
async fn names(w: &Workspace) -> Vec<String> {
    w.spaces().await.unwrap().into_iter().map(|s| s.name).collect()
}

#[tokio::test]
async fn a_new_workspace() {
    let (_folder, all, w) = made().await;
    let info = w.info().await.unwrap();
    assert_eq!((info.id, &*info.name, info.owner), (w.id(), "Home", user("asha")));
    assert_eq!(w.members().await.unwrap().iter().map(|m| m.user).collect::<Vec<_>>(), [user("asha")]);
    assert_eq!(names(&w).await, ["General"]);
    assert_eq!(all.list(), [w.id()]);
    refused(all.get(Id::new()).map(|w| w.id()), "workspace.not_found");
    for bad in ["", "  ", "a\nb", &"x".repeat(101)] {
        refused(all.create(bad, user("asha")).await.map(|w| w.id()), "name_invalid");
    }
    assert_eq!(all.list().len(), 1);
}

#[tokio::test]
async fn everything_is_there_after_a_restart() {
    let (folder, all, w) = made().await;
    let id = w.id();
    let work = w.create_space(user("asha"), "Work").await.unwrap();
    w.add_member(user("asha"), user("ben")).await.unwrap();
    assert!(Workspaces::open(folder.path(), tables(), Keys::default()).is_err(), "two servers must not share a folder");
    drop((all, w));
    // Half-made or half-deleted folders are cleaned up.
    let leftover = folder.path().join(".tmp-x");
    fs::create_dir(&leftover).unwrap();
    fs::write(leftover.join("db.sqlite"), "x").unwrap();
    let w = open(folder.path()).get(id).unwrap();
    assert!(!leftover.exists());
    assert_eq!(w.members().await.unwrap().len(), 2);
    assert_eq!(w.spaces().await.unwrap()[1].id, work);
}

#[tokio::test]
async fn only_the_owner_manages() {
    let (_folder, _all, w) = made().await;
    let (asha, ben, cleo) = (user("asha"), user("ben"), user("cleo"));
    refused(w.add_member(ben, ben).await, "member.not_found");
    w.add_member(asha, ben).await.unwrap();
    w.add_member(ben, cleo).await.unwrap();
    w.add_member(ben, cleo).await.unwrap(); // no harm
    let general = w.spaces().await.unwrap()[0].id;
    for by in [ben, user("stranger")] {
        refused(w.create_space(by, "x").await, "forbidden");
        refused(w.rename_space(by, general, "x").await, "forbidden");
        refused(w.rename(by, "x").await, "forbidden");
        refused(w.hand_over(by, by).await, "forbidden");
        refused(w.remove_member(by, cleo).await, "forbidden");
        refused(w.remove_member(by, asha).await, "forbidden");
    }
    refused(w.remove_member(asha, asha).await, "owner_must_stay");
    refused(w.hand_over(asha, user("stranger")).await, "member.not_found");
    refused(w.remove_member(asha, user("stranger")).await, "member.not_found");

    w.hand_over(asha, ben).await.unwrap();
    refused(w.rename(asha, "x").await, "forbidden");
    w.rename(ben, "Office").await.unwrap();
    assert_eq!(w.info().await.unwrap().name, "Office");
    w.remove_member(asha, asha).await.unwrap(); // leaves
    w.remove_member(ben, cleo).await.unwrap();
    assert_eq!(w.members().await.unwrap().len(), 1);
    w.add_member(ben, asha).await.unwrap(); // and comes back
}

#[tokio::test]
async fn names_of_spaces() {
    let (_folder, _all, w) = made().await;
    let asha = user("asha");
    let space = w.create_space(asha, "Büro").await.unwrap();
    refused(w.create_space(asha, " BÜRO ").await, "space.name_taken");
    refused(w.rename_space(asha, space, "general").await, "space.name_taken");
    refused(w.rename_space(asha, Id::new(), "x").await, "scope.space_not_found");
    w.rename_space(asha, space, "BÜRO").await.unwrap(); // its own name in capitals
    assert_eq!(names(&w).await, ["General", "BÜRO"]);
}

#[tokio::test]
async fn calls_are_checked() {
    let (_folder, _all, w) = made().await;
    let general = w.spaces().await.unwrap()[0].id;
    w.check(Some(user("asha")), &[general], true).await.unwrap();
    w.check(None, &[], true).await.unwrap();
    refused(w.check(Some(user("ben")), &[], true).await, "workspace.not_found");
    refused(w.check(Some(user("asha")), &[general, Id::new()], true).await, "scope.space_not_found");
    assert_eq!(w.check(None, &[Id::new(), general, general], false).await, Ok(vec![general]));
    refused(w.check(None, &[Id::new()], true).await, "scope.space_not_found");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failed_or_crashed_transaction_saves_nothing() {
    let (_folder, _all, w) = made().await;
    fn add(c: &Connection) {
        c.execute("INSERT INTO example__item(id, title) VALUES('a', 'x')", []).unwrap();
    }
    let failed = w.transaction(|c| {
        add(c);
        Err::<(), Error>(Error::new("no", "no"))
    });
    refused(failed.await, "no");
    let w2 = w.clone();
    let crashed = tokio::spawn(async move { w2.transaction(|c| -> Result<()> { add(c); panic!("crash") }).await });
    assert!(crashed.await.unwrap_err().is_panic());
    let count = |c: &Connection| c.query_row("SELECT count(*) FROM example__item", [], |r| r.get::<_, i64>(0)).map_err(Error::internal);
    assert_eq!(w.transaction(count).await, Ok(0));
    // Many at once: each is on its own.
    let all: Vec<_> = (0..50)
        .map(|i| {
            let w = w.clone();
            tokio::spawn(async move {
                w.transaction(move |c| c.execute("INSERT INTO example__item(id) VALUES(?1)", [format!("i{i}")]).map_err(Error::internal)).await
            })
        })
        .collect();
    for t in all {
        assert_eq!(t.await.unwrap(), Ok(1));
    }
    assert_eq!(w.transaction(count).await, Ok(50));
}

#[tokio::test]
async fn a_deleted_workspace_is_gone() {
    let (folder, all, w) = made().await;
    let other = all.create("Other", user("asha")).await.unwrap();
    w.info().await.unwrap();
    all.delete(w.id()).await.unwrap();
    refused(w.info().await, "workspace.not_found"); // also for somebody who still holds it
    refused(all.get(w.id()).map(|w| w.id()), "workspace.not_found");
    refused(all.delete(w.id()).await, "workspace.not_found");
    assert!(!folder.path().join(w.id().to_string()).exists());
    other.info().await.unwrap();
}

/// Apps have members and spaces offline, but cannot change them.
#[tokio::test]
async fn devices_read_but_do_not_write() {
    let (folder, all, w) = made().await;
    let file = folder.path().join(w.id().to_string()).join("db.sqlite");
    drop((all, w));
    let on_the_phone = || {
        Schema::new()
            .table(Table::new("kernel__workspace", &["id"]).text("name").text("owner"))
            .table(Table::new("kernel__member", &["user"]).integer("joined"))
            .table(Table::new("kernel__space", &["id"]).text("name"))
    };
    // The server's own rules, taken from the crate through a second folder with the same tables.
    let mut hub = twodb_workspace::testing::hub(&file, &tables());
    let mut phone = Device::open(Connection::open_in_memory().unwrap(), on_the_phone()).unwrap();
    let mut sync = |phone: &mut Device| loop {
        let reply = hub.handle("anyone", &phone.request().unwrap()).unwrap();
        if let Outcome::Done(report) = phone.receive(&reply).unwrap() {
            return report;
        }
    };
    sync(&mut phone);
    let name = |d: &Device| d.conn().query_row("SELECT name FROM kernel__space", [], |r| r.get::<_, String>(0)).unwrap();
    assert_eq!(name(&phone), "General");
    for edit in [
        "UPDATE kernel__space SET name='Mine'",
        "UPDATE kernel__workspace SET owner='me'",
        "INSERT INTO kernel__member(user) VALUES('me')",
        "DELETE FROM kernel__space",
    ] {
        phone.conn().execute(edit, []).unwrap();
        assert_eq!(sync(&mut phone).refused.len(), 1, "{edit}");
        assert_eq!(name(&phone), "General");
    }
}
