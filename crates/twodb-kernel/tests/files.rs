//! Files of rows, their limits and clean-up, and deleting a space.
use std::{future::Future, pin::Pin, sync::Mutex};
use twodb_kernel::{FileLimits, FileOf, Kernel};
use twodb_sdk::prelude::*;
use twodb_sdk_test::{MemoryFiles, TestKernel, user};
use twodb_workspace::upkeep::now;

mod shop_api {
    use twodb_contract::prelude::*;
    contract!("shop", methods = [Run], tables = [BoardRow, CardRow, ReceiptRow]);
    #[method("shop.run", allow_system)]
    pub struct Run(pub u64);
    impl Returns for Run {
        type Output = ();
        type Error = Error;
    }
    #[table(sync, spaces, visible = "workspace")]
    pub struct BoardRow {
        pub id: Id<BoardRow>,
        pub picture: Option<FileId>,
    }
    #[table(sync, visible = "parent(BoardRow, board_id)")]
    pub struct CardRow {
        #[id]
        pub board_id: Id<BoardRow>,
        #[id]
        pub name: String,
        pub file: Option<FileId>,
        pub second: Option<FileId>,
    }
    #[table(sync, visible = "owner", owner = "user_id")]
    pub struct ReceiptRow {
        pub id: Id<ReceiptRow>,
        pub user_id: UserId,
        pub scan: FileId,
    }
}
use shop_api::*;

#[table(spaces, visible = "server")]
struct LogRow {
    id: Id<LogRow>,
    file: Option<FileId>,
}

twodb_sdk::plugin!(Shop, inline = "id = 'shop'\nversion = '0.1.0'\ncapabilities = ['db', 'blob']\nscope.spaces = 'multi'");
impl Plugin for Shop {
    fn register(r: &mut Registrar<Self>) {
        r.method(run);
        r.table::<LogRow>();
        r.check(|_: &Tx<Shop>, c: &Change<CardRow>| match &c.old {
            Some(old) if old.name == "locked" => Err(Error::new("shop.locked", "Locked.")),
            _ => Ok(()),
        });
    }
}

type Step = Box<dyn FnOnce(Cx<Shop>) -> Pin<Box<dyn Future<Output = ()> + Send>> + Send>;
static STEPS: Mutex<Vec<Option<Step>>> = Mutex::new(vec![]);
async fn run(cx: Cx<Shop>, r: Run) -> Result<()> {
    let step = STEPS.lock().unwrap()[r.0 as usize].take().unwrap();
    step(cx).await;
    Ok(())
}
async fn within<F: Future<Output = ()> + Send + 'static>(t: &TestKernel, who: &str, space: &str, f: impl FnOnce(Cx<Shop>) -> F + Send + 'static) {
    let n = {
        let mut steps = STEPS.lock().unwrap();
        steps.push(Some(Box::new(move |cx| Box::pin(f(cx)))));
        steps.len() as u64 - 1
    };
    t.as_user(who).inside().in_space(space).call(Run(n)).await.unwrap()
}
async fn start() -> (TestKernel, MemoryFiles) {
    let t = TestKernel::start(|k| k.plugin::<Shop>().file_limits(FileLimits { one_file: 100, workspace: Some(250) })).await;
    let files = t.files().clone();
    (t, files)
}
#[track_caller]
fn refused<T: std::fmt::Debug>(r: Result<T>, code: &str) {
    assert_eq!(r.unwrap_err().code, code);
}
fn receipt(who: &str) -> ReceiptRow {
    ReceiptRow { id: Id::new(), user_id: user(who), scan: FileId::new() }
}
fn board() -> BoardRow {
    BoardRow { id: Id::new(), picture: Some(FileId::new()) }
}
fn card(b: &BoardRow, name: &str) -> CardRow {
    CardRow { board_id: b.id, name: name.into(), file: Some(FileId::new()), second: None }
}
const DAY: i64 = 86_400;

#[tokio::test]
async fn from_upload_to_download() {
    let (t, s3) = start().await;
    let mine = receipt("asha");
    let (r, s) = (mine.clone(), s3.clone());
    within(&t, "asha", "work", move |cx| async move {
        let files = cx.files();
        refused(files.upload_link(&r, r.scan, 5, "image/png").await, "not_found"); // the row comes first
        cx.db().insert(&r).await.unwrap();
        let link = files.upload_link(&r, r.scan, 5, "image/png").await.unwrap();
        refused(files.finish(&r, r.scan).await, "file.not_uploaded");
        refused(files.download_link(&r, r.scan, "a.png").await, "file.not_uploaded");
        s.upload(&link, "hello").unwrap();
        files.finish(&r, r.scan).await.unwrap();
        let link = files.download_link(&r, r.scan, "a.png").await.unwrap();
        assert!(link.ends_with("a.png&image/png"));
        assert_eq!(s.download(&link), b"hello");
        assert_eq!(files.read(&r, r.scan).await.unwrap(), b"hello");
        refused(files.upload_link(&r, r.scan, 5, "image/png").await, "file.already_uploaded");
        refused(files.save(&r, r.scan, "image/png", vec![1]).await, "file.already_uploaded");
        refused(files.finish(&r, FileId::new()).await, "not_found");
        let other = receipt("asha");
        cx.db().insert(&other).await.unwrap();
        for kind in ["", "png", "a/b\r\nx: y", "a/ü"] {
            refused(files.upload_link(&other, other.scan, 5, kind).await, "file.kind_invalid");
        }
        // The size changed between two links, and the first one was used.
        let first = files.upload_link(&other, other.scan, 3, "a/b").await.unwrap();
        files.upload_link(&other, other.scan, 4, "a/b").await.unwrap();
        s.upload(&first, "abc").unwrap();
        refused(files.finish(&other, other.scan).await, "file.not_uploaded");
        assert_eq!(s.keys().len(), 1);
        files.save(&other, other.scan, "a/b", b"mail".to_vec()).await.unwrap();
        assert_eq!(files.read(&other, other.scan).await.unwrap(), b"mail");
    })
    .await;
    // Whoever may not see the row gets nothing, also not by putting the file in a row of their own.
    within(&t, "ben", "work", move |cx| async move {
        refused(cx.files().download_link(&mine, mine.scan, "a").await, "not_found");
        refused(cx.files().read(&mine, mine.scan).await, "not_found");
        refused(cx.db().insert(&ReceiptRow { scan: mine.scan, ..receipt("ben") }).await, "file.not_yours");
        let own = receipt("ben");
        cx.db().insert(&own).await.unwrap();
        refused(cx.db().edit(own.id, move |r: &mut ReceiptRow| r.scan = mine.scan).await, "file.not_yours");
        refused(cx.db().unfiltered("test").insert(&BoardRow { id: Id::new(), picture: Some(mine.scan) }).await, "file.not_yours");
        refused(cx.db().unfiltered("test").insert(&ReceiptRow { scan: mine.scan, ..receipt("ben") }).await, "file.not_yours");
        refused(cx.files().finish(&own, mine.scan).await, "not_found");
        assert_eq!(cx.files().unfiltered("test").read(&mine, mine.scan).await.unwrap(), b"hello");
    })
    .await;
}

#[tokio::test]
async fn limits() {
    let (t, _) = start().await;
    let (a, b, c) = (receipt("asha"), receipt("asha"), receipt("asha"));
    let w = t.workspace().clone();
    let locked = {
        let b = board();
        (b.clone(), card(&b, "locked"))
    };
    let first = a.clone();
    within(&t, "asha", "work", move |cx| async move {
        let files = cx.files();
        for r in [&a, &b, &c] {
            cx.db().insert(r).await.unwrap();
        }
        refused(files.upload_link(&a, a.scan, 101, "a/b").await, "file.too_large");
        files.upload_link(&a, a.scan, 100, "a/b").await.unwrap();
        files.save(&b, b.scan, "a/b", vec![0; 100]).await.unwrap();
        refused(files.upload_link(&c, c.scan, 51, "a/b").await, "storage_full"); // links count too
        for _ in 0..2 {
            files.upload_link(&c, c.scan, 50, "a/b").await.unwrap(); // full now, but the same file counts once
        }
        assert_eq!(w.file_usage().await.unwrap(), [("shop".to_string(), 250)]);
        // Deleting makes room at once.
        cx.db().delete::<ReceiptRow>(b.id).await.unwrap();
        assert_eq!(w.file_usage().await.unwrap(), [("shop".to_string(), 150)]);
        files.upload_link(&c, c.scan, 100, "a/b").await.unwrap();
        w.set_file_limit(Some(100)).await.unwrap();
        refused(files.upload_link(&c, c.scan, 1, "a/b").await, "storage_full");
        w.set_file_limit(None).await.unwrap();
        files.upload_link(&c, c.scan, 1, "a/b").await.unwrap();

        cx.db().insert(&locked.0).await.unwrap();
        cx.db().insert(&locked.1).await.unwrap();
        refused(files.upload_link(&locked.1, locked.1.file.unwrap(), 1, "a/b").await, "shop.locked");
    })
    .await;
    // An upload that never arrives stops counting after a day, and can be tried again.
    assert_eq!(t.workspace().file_usage().await.unwrap(), [("shop".to_string(), 101)]);
    t.kernel().clean_up_at(now() + DAY / 2).await;
    assert_eq!(t.workspace().file_usage().await.unwrap(), [("shop".to_string(), 101)]);
    t.kernel().clean_up_at(now() + DAY + 3600).await;
    assert_eq!(t.workspace().file_usage().await.unwrap(), [("shop".to_string(), 0)]);
    within(&t, "asha", "work", move |cx| async move {
        cx.files().save(&first, first.scan, "a/b", vec![1; 9]).await.unwrap();
    })
    .await;
}

#[tokio::test]
async fn an_upload_nobody_finished() {
    let (t, s3) = start().await;
    let r = receipt("asha");
    let (row, s) = (r.clone(), s3.clone());
    within(&t, "asha", "work", move |cx| async move {
        cx.db().insert(&row).await.unwrap();
        s.upload(&cx.files().upload_link(&row, row.scan, 5, "a/b").await.unwrap(), "hello").unwrap();
    })
    .await;
    t.kernel().clean_up_at(now() + 2 * DAY).await;
    assert_eq!(s3.keys().len(), 1, "it did arrive");
    assert_eq!(t.workspace().file_usage().await.unwrap(), [("shop".to_string(), 5)]);
}

#[tokio::test]
async fn files_go_with_their_row() {
    let (t, s3) = start().await;
    let b = board();
    let (c1, c2) = (card(&b, "1"), card(&b, "2"));
    let log = LogRow { id: Id::new(), file: Some(FileId::new()) };
    let (space, l, log_id) = (t.space("work").await, log.clone(), log.id);
    let (b1, c) = (b.clone(), (c1.clone(), c2.clone()));
    within(&t, "asha", "work", move |cx| async move {
        let (db, files) = (cx.db(), cx.files());
        db.insert(&b1).await.unwrap();
        files.save(&b1, b1.picture.unwrap(), "a/b", vec![1]).await.unwrap();
        for c in [&c.0, &c.1] {
            db.insert(c).await.unwrap();
            files.save(c, c.file.unwrap(), "a/b", vec![2]).await.unwrap();
        }
        cx.db().unfiltered("test").tx(move |tx| tx.insert_in(&log, &[space])).await.unwrap();
        cx.files().unfiltered("test").save(&l, l.file.unwrap(), "a/b", vec![3]).await.unwrap();
        // Replaced, and removed by mistake but brought back.
        let old = c.0.file;
        db.edit((b1.id, "1".into()), |c: &mut CardRow| c.file = Some(FileId::new())).await.unwrap();
        refused(files.read(&c.0, old.unwrap()).await, "not_found");
        db.edit((b1.id, "2".into()), |c: &mut CardRow| c.file = None).await.unwrap();
        db.edit((b1.id, "2".into()), move |r: &mut CardRow| r.file = c.1.file).await.unwrap();
        assert_eq!(files.read(&c.1, c.1.file.unwrap()).await.unwrap(), [2]);
        // Not in another column of the same row.
        refused(db.edit((b1.id, "2".into()), move |r: &mut CardRow| r.second = c.1.file).await, "file.not_yours");
    })
    .await;
    assert_eq!(s3.keys().len(), 4);
    t.kernel().clean_up_at(now() + 29 * DAY).await;
    assert_eq!(s3.keys().len(), 4);
    t.kernel().clean_up_at(now() + 31 * DAY).await;
    assert_eq!(s3.keys().len(), 3, "the replaced one");
    let (b2, c3) = (b.clone(), c2.clone());
    within(&t, "asha", "work", move |cx| async move {
        assert_eq!(cx.files().read(&c3, c3.file.unwrap()).await.unwrap(), [2]);
        cx.db().delete::<BoardRow>(b2.id).await.unwrap(); // and its cards
        cx.db().unfiltered("test").delete::<LogRow>(log_id).await.unwrap();
        // The same id again, before the file is gone: it is somebody else's now.
        refused(cx.db().insert(&b2).await, "file.not_yours");
    })
    .await;
    t.kernel().clean_up_at(now() + 31 * DAY).await;
    assert_eq!(s3.keys(), [""; 0]);
}

#[tokio::test]
async fn a_pending_file_can_become_current_only_in_its_own_row() {
    let (t, _) = start().await;
    let b = board();
    let pending = FileId::new();
    let row = CardRow { board_id: b.id, name: "replacement".into(), file: Some(FileId::new()), second: Some(pending) };
    let (original, storage) = (row.file.unwrap(), t.files().clone());
    within(&t, "asha", "work", move |cx| async move {
        let (db, files) = (cx.db(), cx.files());
        db.insert(&b).await.unwrap();
        db.insert(&row).await.unwrap();
        files.save(&row, original, "text/plain", b"old".to_vec()).await.unwrap();
        let link = files.upload_link(&row, pending, 3, "text/plain").await.unwrap();
        storage.upload(&link, b"new").unwrap();
        db.edit((b.id, row.name.clone()), move |r: &mut CardRow| {
            r.file = Some(pending);
            r.second = None;
        }).await.unwrap();
        assert_eq!(files.read(&row, pending).await.unwrap(), b"new");
        // Copying another column's id cannot take that column's ownership.
        refused(db.edit((b.id, row.name.clone()), move |r: &mut CardRow| r.second = Some(original)).await, "file.not_yours");
    }).await;
}


#[tokio::test]
async fn a_deleted_space_takes_its_rows_along() {
    let (t, s3) = start().await;
    let (work, home) = (t.space("work").await, t.space("home").await);
    let (only, both) = (board(), board());
    let (b1, b2) = (only.clone(), both.clone());
    within(&t, "asha", "work", move |cx| async move {
        let (db, files) = (cx.db(), cx.files());
        db.insert(&b1).await.unwrap();
        db.insert(&card(&b1, "locked")).await.unwrap(); // a check does not stop it
        files.save(&b1, b1.picture.unwrap(), "a/b", vec![1]).await.unwrap();
        let b = b2.clone();
        db.tx(move |tx| tx.insert_in(&b, &[work, home])).await.unwrap();
        files.save(&b2, b2.picture.unwrap(), "a/b", vec![2]).await.unwrap();
        db.insert(&receipt("asha")).await.unwrap();
        // More than one batch, and tables of the server.
        db.unfiltered("test")
            .tx(move |tx| (0..450).try_for_each(|_| tx.insert_in(&LogRow { id: Id::new(), file: None }, &[work])))
            .await
            .unwrap();
    })
    .await;
    let w = t.workspace();
    let owner = w.info().await.unwrap().owner;
    refused(w.delete_space(user("asha"), work).await, "forbidden");
    refused(w.delete_space_preview(user("asha"), work).await, "forbidden");
    refused(w.delete_space(owner, Id::new()).await, "scope.space_not_found");
    let lost: Vec<_> = w.delete_space_preview(owner, work).await.unwrap().iter().map(|l| (l.table, l.rows)).collect();
    assert_eq!(lost, [("board", 1), ("log", 450)]);
    w.delete_space(owner, work).await.unwrap();
    assert!(!w.spaces().await.unwrap().iter().any(|s| s.id == work));
    refused(w.delete_space(owner, work).await, "scope.space_not_found");
    within(&t, "asha", "home", move |cx| async move {
        let db = cx.db();
        assert_eq!(db.all(BoardRow::query().all_spaces()).await.unwrap(), [both.clone()]);
        assert_eq!(db.count(CardRow::query().all_spaces()).await, Ok(0));
        assert_eq!(db.count(ReceiptRow::query()).await, Ok(1));
        assert_eq!(cx.db().unfiltered("test").count(LogRow::query()).await, Ok(0));
        assert_eq!(db.tx(move |tx| tx.spaces_of::<BoardRow>(&both.id)).await, Ok(vec![home]));
    })
    .await;
    t.kernel().clean_up_at(now() + 31 * DAY).await;
    assert_eq!(s3.keys().len(), 1);
    // The last one stays.
    let spaces = w.spaces().await.unwrap();
    for s in &spaces[1..] {
        w.delete_space(owner, s.id).await.unwrap();
    }
    refused(w.delete_space(owner, spaces[0].id).await, "space.last");
}

#[tokio::test]
async fn deleting_goes_on_after_a_restart() {
    let (t, _) = start().await;
    let (work, w) = (t.space("work").await, t.workspace().clone());
    within(&t, "asha", "work", move |cx| async move { cx.db().insert(&board()).await.unwrap() }).await;
    // As the server left it when it stopped right after the first step.
    w.transaction(move |c| {
        c.execute("INSERT INTO _kernel_deleting VALUES(?1)", [work.to_string()]).map_err(Error::internal)?;
        c.execute("DELETE FROM kernel__space WHERE id = ?1", [work.to_string()]).map_err(Error::internal)
    })
    .await
    .unwrap();
    t.kernel().clean_up().await;
    let count = |c: &twodb_sdk::runtime::Connection| {
        c.query_row("SELECT (SELECT count(*) FROM shop__board) + (SELECT count(*) FROM _kernel_deleting)", [], |r| r.get::<_, i64>(0)).map_err(Error::internal)
    };
    assert_eq!(w.transaction(count).await, Ok(0));
}

#[tokio::test]
async fn files_of_a_deleted_workspace() {
    let (t, s3) = start().await;
    let r = receipt("asha");
    within(&t, "asha", "work", move |cx| async move {
        cx.db().insert(&r).await.unwrap();
        cx.files().save(&r, r.scan, "a/b", vec![1]).await.unwrap();
    })
    .await;
    twodb_kernel::Storage::put(&s3, "other/shop/x", vec![]).await.unwrap();
    t.kernel().workspaces().delete(t.workspace().id()).await.unwrap();
    t.kernel().clean_up_at(now() + 29 * DAY).await;
    assert_eq!(s3.keys().len(), 2);
    t.kernel().clean_up_at(now() + 31 * DAY).await;
    assert_eq!(s3.keys(), ["other/shop/x"]);
    assert_eq!(t.kernel().workspaces().gone(i64::MAX).unwrap(), []);
}

#[test]
fn a_storage_is_needed() {
    let e = Kernel::server().plugin::<Shop>().start(tempfile::tempdir().unwrap().path()).err().unwrap();
    assert_eq!(e.0, ["shop uses blob, which needs a file storage"]);
    let (k, less) = Kernel::server().plugin::<Shop>().leave_out_without_files("shop");
    assert!(less && k.start(tempfile::tempdir().unwrap().path()).unwrap().plugins().is_empty());
    let without = tempfile::tempdir().unwrap();
    assert_eq!(Kernel::server().plugin::<Shop>().files_are_optional("shop").start(without.path()).unwrap().plugins().len(), 1);
    assert!(Kernel::server().plugin::<Shop>().files_are_optional("other").start(tempfile::tempdir().unwrap().path()).is_err());
    // Only the one that is named, and only without a storage.
    let (k, less) = Kernel::server().plugin::<Shop>().leave_out_without_files("other");
    assert!(!less && k.start(tempfile::tempdir().unwrap().path()).is_err());
    let (k, less) = Kernel::server().files(MemoryFiles::default()).plugin::<Shop>().leave_out_without_files("shop");
    assert!(!less && k.contracts().len() == 1);
}

fn picture(width: u32, height: u32, alpha: u8, format: image::ImageFormat) -> Vec<u8> {
    let mut out = std::io::Cursor::new(vec![]);
    // The left half is red, the right half blue.
    let pixels = image::RgbaImage::from_fn(width, height, |x, _| image::Rgba(if x < width / 2 { [255, 0, 0, alpha] } else { [0, 0, 255, alpha] }));
    let picture = image::DynamicImage::ImageRgba8(pixels);
    if format == image::ImageFormat::Jpeg { picture.to_rgb8().write_to(&mut out, format) } else { picture.write_to(&mut out, format) }.unwrap();
    out.into_inner()
}

/// Apps know only the name of the table.
#[tokio::test]
async fn files_without_a_method_of_the_plugin() {
    let (t, s3) = start().await;
    let (r, b) = (receipt("asha"), board());
    let (locked, open) = (card(&b, "locked"), card(&b, "open"));
    let (r1, l1, o1) = (r.clone(), locked.clone(), open.clone());
    let log = LogRow { id: Id::new(), file: Some(FileId::new()) };
    let log1 = log.clone();
    within(&t, "asha", "work", move |cx| async move {
        cx.db().insert(&r1).await.unwrap();
        cx.db().insert(&b).await.unwrap();
        cx.db().insert(&l1).await.unwrap();
        cx.db().insert(&o1).await.unwrap();
        cx.db().insert(&log1).await.unwrap();
    })
    .await;
    t.as_user("ben").call(Run(u64::MAX)).await.unwrap_err(); // makes ben a member
    let k = t.kernel();
    let of = |who: &str, table: &str, key: &[&dyn ToString], file: FileId| FileOf {
        user: user(who), workspace: t.workspace().id(), table: table.into(), key: key.iter().map(|k| k.to_string()).collect(), file,
    };
    let mine = |who| of(who, "shop__receipt", &[&r.id], r.scan);
    refused(k.upload_link(mine("ben"), 5, "a/b").await, "not_found");
    refused(k.upload_link(mine("asha"), 101, "a/b").await, "file.too_large");
    let link = k.upload_link(mine("asha"), 5, "a/b").await.unwrap();
    refused(k.upload_finished(mine("asha")).await, "file.not_uploaded");
    s3.upload(&link, "hello").unwrap();
    k.upload_finished(mine("asha")).await.unwrap();
    assert_eq!(s3.download(&k.download_link(mine("asha"), "a", None).await.unwrap()), b"hello");
    refused(k.download_link(mine("ben"), "a", None).await, "not_found");
    refused(k.download_link(mine("asha"), "a", Some(ImageSize::Small)).await, "file.not_an_image");

    // Ids of several columns, and the plugin's checks.
    let card = |c: &CardRow| of("ben", "shop__card", &[&c.board_id, &c.name], c.file.unwrap());
    k.upload_link(card(&open), 5, "a/b").await.unwrap();
    refused(k.upload_link(card(&locked), 5, "a/b").await, "shop.locked");

    // A table of the server alone, although the row and its file are there.
    refused(k.upload_link(of("asha", "shop__log", &[&log.id], log.file.unwrap()), 5, "a/b").await, "not_found");
    for (table, key) in [ ("kernel__member", vec!["x".into()]), ("shop__receipt", vec![]), ("shop__receipt; --", vec!["x".into()])] {
        let f = FileOf { table: table.into(), key, ..mine("asha") };
        refused(k.upload_link(f.clone(), 5, "a/b").await, "not_found");
        refused(k.download_link(f, "a", None).await, "not_found");
    }
    k.set_plugin_enabled("shop", false).await.unwrap();
    refused(k.download_link(mine("asha"), "a", None).await, "plugin_disabled");
}

#[tokio::test]
async fn small_versions_of_images() {
    use image::ImageFormat::{Jpeg, Png};
    let t = TestKernel::start(|k| k.plugin::<Shop>()).await;
    let s3 = t.files().clone();
    let (photo, logo, text, bomb) = (receipt("asha"), receipt("asha"), receipt("asha"), receipt("asha"));
    let s = s3.clone();
    let p = photo.clone();
    within(&t, "asha", "work", move |cx| async move {
        for r in [&photo, &logo, &text, &bomb] {
            cx.db().insert(r).await.unwrap();
        }
        let files = cx.files();
        refused(files.image_link(&photo, photo.scan, ImageSize::Small).await, "file.not_uploaded");
        // A photo of a phone: stored sideways, with a note to turn it.
        let mut bytes = picture(2000, 1000, 255, Jpeg);
        let exif = b"\xff\xe1\x00\x22Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        bytes.splice(2..2, exif.iter().copied());
        files.save(&photo, photo.scan, "image/jpeg", bytes).await.unwrap();
        for (size, wanted) in [(ImageSize::Small, (160, 320)), (ImageSize::Large, (800, 1600))] {
            let link = files.image_link(&photo, photo.scan, size).await.unwrap();
            assert!(link.ends_with("image/jpeg"));
            let bytes = s.download(&link);
            assert!(!bytes.windows(4).any(|w| w == b"Exif"), "where it was taken is not in it");
            let small = image::load_from_memory(&bytes).unwrap().to_rgb8();
            assert_eq!(small.dimensions(), wanted);
            assert!(small.get_pixel(5, 5)[0] > 200 && small.get_pixel(5, wanted.1 - 5)[2] > 200, "turned the right way");
            assert_eq!(files.image_link(&photo, photo.scan, size).await.unwrap(), link);
        }
        // Transparent, and small already.
        files.save(&logo, logo.scan, "image/png", picture(50, 20, 100, Png)).await.unwrap();
        let link = files.image_link(&logo, logo.scan, ImageSize::Small).await.unwrap();
        assert!(link.ends_with("image/png"));
        assert_eq!(files.image_link(&logo, logo.scan, ImageSize::Small).await.unwrap(), link);
        let small = image::load_from_memory(&s.download(&link)).unwrap().to_rgba8();
        assert_eq!((small.dimensions(), small.get_pixel(1, 1)[3]), ((50, 20), 100));

        files.save(&text, text.scan, "image/png", b"<html>".to_vec()).await.unwrap();
        refused(files.image_link(&text, text.scan, ImageSize::Small).await, "file.not_an_image");
        // Says it is huge, to use up the memory.
        let mut huge = picture(1, 1, 255, Png);
        huge[16..24].copy_from_slice(&[0, 0, 0x40, 0, 0, 0, 0x40, 0]);
        huge[29..33].copy_from_slice(&[0xa9, 0xc8, 0x10, 0x84]); // the checksum that fits
        files.save(&bomb, bomb.scan, "image/png", huge).await.unwrap();
        let e = files.image_link(&bomb, bomb.scan, ImageSize::Small).await.unwrap_err();
        assert!(e.code == "file.not_an_image" && e.detail.as_deref().is_some_and(|d| d.contains("Memory limit exceeded")), "refused before reading it: {e:?}");
        let wide = receipt("asha");
        cx.db().insert(&wide).await.unwrap();
        files.save(&wide, wide.scan, "image/png", picture(20_001, 1, 255, Png)).await.unwrap();
        refused(files.image_link(&wide, wide.scan, ImageSize::Small).await, "file.not_an_image");
        // The second time it is not made again.
        let key = link.strip_prefix("memory:").unwrap().split('?').next().unwrap();
        twodb_kernel::Storage::put(&s, key, b"kept".to_vec()).await.unwrap();
        assert_eq!(s.download(&files.image_link(&logo, logo.scan, ImageSize::Small).await.unwrap()), b"kept");
    })
    .await;
    assert_eq!(s3.keys().len(), 8);
    let q = p.clone();
    within(&t, "ben", "work", move |cx| async move {
        refused(cx.files().image_link(&q, q.scan, ImageSize::Small).await, "not_found");
    })
    .await;
    within(&t, "asha", "work", move |cx| async move { cx.db().delete::<ReceiptRow>(p.id).await.unwrap() }).await;
    t.kernel().clean_up_at(now() + 31 * DAY).await;
    assert_eq!(s3.keys().len(), 5, "the small versions go with the file");
}
