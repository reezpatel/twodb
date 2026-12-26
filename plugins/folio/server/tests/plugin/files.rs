use crate::*;

fn image(file: Id<Attached>) -> Value {
    json!({ "file": file, "name": "a.txt" })
}

#[tokio::test]
async fn a_file() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let id = Id::new();
    let req = |size| AddFile { id, page: p, cell: None, name: "../a.txt".into(), size, kind: "text/plain".into() };
    let link = t.asha().call(req(3)).await.unwrap();
    refused(t.asha().call(FinishFile { id }).await, "file.not_uploaded");
    // The link was lost.
    assert_eq!(t.asha().call(req(3)).await.unwrap(), link);
    refused(t.asha().call(req(4)).await, "folio.value");
    t.k.files().upload(&link, *b"abc").unwrap();
    for _ in 0..2 { t.bob().call(FinishFile { id }).await.unwrap(); }
    assert!(t.bob().call(FileLink { id, image: None }).await.unwrap().contains(".._a.txt"));
    assert_eq!(t.open(id).await, b"abc");
    refused(t.asha().call(FileLink { id, image: Some("huge".into()) }).await, "folio.value");
    refused(t.asha().call(FileLink { id, image: Some("small".into()) }).await, "file.not_an_image");
    refused(t.asha().call(AddFile { cell: Some((Id::new(), p)), id: Id::new(), ..req(3) }).await, "folio.not_found");
    // What the storage refuses leaves no row.
    let n = t.count("file").await;
    refused(t.asha().call(AddFile { id: Id::new(), size: u64::MAX / 4, ..req(3) }).await, "file.too_large");
    refused(t.asha().call(AddFile { id: Id::new(), size: 9_000_000_000_000, ..req(3) }).await, "file.too_large");
    refused(t.asha().call(AddFile { id: Id::new(), kind: "x".into(), ..req(3) }).await, "file.kind_invalid");
    assert_eq!(t.count("file").await, n);
    t.put(p, "image", image(id)).await;
    t.asha().call(TrashPages { ids: vec![p] }).await.unwrap();
    refused(t.asha().call(FileLink { id, image: None }).await, "folio.not_found");
}

/// It stays as long as a block or a version has it, and a week more.
#[tokio::test]
async fn how_long_it_stays() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let (used, lost, new) = (t.file(p, "a", b"used").await, t.file(p, "b", b"lost").await, Id::<Attached>::new());
    let b = t.put(p, "file", image(used)).await;
    t.pass(8 * DAY).await;
    t.asha().call(AddFile { id: new, page: p, cell: None, name: "c".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
    let v = t.get(p).await.blocks[0].version;
    t.write(p, vec![BlockChange::Delete { id: b, version: v }]).await;
    t.night().await;
    assert_eq!(t.count("file").await, 2, "the lost one is gone, that on its way is not");
    refused(t.asha().call(FileLink { id: lost, image: None }).await, "folio.not_found");
    // Only the version has it.
    let old = t.asha().call(ListVersions { page: p }).await.unwrap()[0].id;
    assert_eq!(t.open(used).await, b"used");
    t.asha().call(RestoreVersion { id: old }).await.unwrap();
    assert_eq!(t.open(used).await, b"used");
    t.fits().await;
    let v = t.get(p).await.blocks[0].version;
    t.write(p, vec![BlockChange::Delete { id: b, version: v }]).await;
    t.pass(31 * DAY).await;
    t.night().await;
    assert_eq!((t.count("file").await, t.count("file_use").await, t.count("version").await, t.count("version_text").await), (0, 0, 0, 0));
    assert_eq!(t.rows("SELECT CAST(count(*) AS TEXT) FROM _kernel_file WHERE deleted IS NULL").await, ["0"]);
}

/// A block with a picture was pasted into another page. The first page goes, the picture stays.
#[tokio::test]
async fn on_two_pages() {
    let t = T::start().await;
    let (p, q) = (t.page("p", None).await, t.page("q", None).await);
    let f = t.file(p, "a", b"abc").await;
    t.put(p, "file", image(f)).await;
    t.put(q, "file", image(f)).await;
    t.asha().call(TrashPages { ids: vec![p] }).await.unwrap();
    assert_eq!(t.open(f).await, b"abc", "while the first is in the trash");
    t.asha().call(DeletePage { id: p }).await.unwrap();
    t.work().await;
    assert_eq!((t.open(f).await, t.count("page").await), (b"abc".to_vec(), 2));
    t.fits().await;
    t.asha().call(TrashPages { ids: vec![q] }).await.unwrap();
    t.asha().call(DeletePage { id: q }).await.unwrap();
    t.work().await;
    assert_eq!(t.count("file").await, 0);
}
