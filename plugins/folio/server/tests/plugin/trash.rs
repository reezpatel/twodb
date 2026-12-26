use crate::*;

async fn list(t: &T) -> Vec<(String, u32)> {
    t.asha().call(ListTrash {}).await.unwrap().into_iter().map(|p| (p.page.title, p.under_it)).collect()
}
fn trash(ids: &[P]) -> TrashPages {
    TrashPages { ids: ids.to_vec() }
}
fn back(ids: &[P]) -> RestorePages {
    RestorePages { ids: ids.to_vec() }
}

#[tokio::test]
async fn there_and_back() {
    let t = T::start().await;
    let a = t.page("a", None).await;
    let b = t.page("b", Some(a)).await;
    let c = t.page("c", Some(b)).await;
    let d = t.page("d", Some(a)).await;
    t.asha().call(trash(&[c])).await.unwrap();
    for _ in 0..2 { t.asha().call(trash(&[a])).await.unwrap(); }
    assert_eq!((t.titles().await, list(&t).await.len()), (vec![], 2));
    assert!(list(&t).await.contains(&("a".into(), 2)));
    for id in [a, b, c, d] { refused(t.asha().call(GetPage { id, today: None }).await, "folio.not_found"); }
    // Only what was deleted itself comes back, not something with it.
    refused(t.asha().call(back(&[b])).await, "folio.not_found");
    refused(t.asha().call(DeletePage { id: b }).await, "folio.not_found");
    for _ in 0..2 { t.asha().call(back(&[a])).await.unwrap(); }
    assert_eq!((t.titles().await, list(&t).await), (vec!["a".to_string(), "b".into(), "d".into()], vec![("c".into(), 0)]), "deleted earlier");
    // Nothing goes under what is in the trash, or out of it.
    refused(t.asha().call(MovePage { id: d, parent: Some(c), place: "a0".into(), agreed: 0 }).await, "folio.not_found");
    refused(t.asha().call(MovePage { id: c, parent: Some(d), place: "a0".into(), agreed: 0 }).await, "folio.not_found");
    refused(t.asha().call(CreatePage { id: Id::new(), parent: Some(c), title: "".into(), icon: "".into(), place: "a0".into() }).await, "folio.not_found");
    refused(t.asha().call(CopyPage { from: d, id: Id::new(), parent: Some(c), place: "a0".into(), rows: false, today: None }).await, "folio.not_found");
    refused(t.asha().call(CopyPage { from: c, id: Id::new(), parent: None, place: "a0".into(), rows: false, today: None }).await, "folio.not_found");
    // The one above it is in the trash: it comes back at the top, after the others.
    t.asha().call(trash(&[b])).await.unwrap();
    t.asha().call(back(&[c])).await.unwrap();
    let shown = t.get(c).await;
    assert!(shown.path.is_empty() && shown.page.place > t.get(a).await.page.place);
    t.fits().await;
}

/// In any order: a page and one below it are one thing in the trash.
#[tokio::test]
async fn several_at_once() {
    let t = T::start().await;
    let a = t.page("a", None).await;
    let b = t.page("b", Some(a)).await;
    t.asha().call(trash(&[b, a])).await.unwrap();
    assert_eq!(list(&t).await, [("a".to_string(), 1)]);
    t.asha().call(back(&[a])).await.unwrap();
    assert_eq!(t.get(b).await.path.len(), 1);
    // Two that were deleted one after the other, and come back together.
    t.asha().call(trash(&[b])).await.unwrap();
    t.asha().call(trash(&[a])).await.unwrap();
    t.asha().call(back(&[b, a])).await.unwrap();
    assert_eq!(t.get(b).await.path.len(), 1);
    // All or none.
    let before = t.everything().await;
    refused(t.asha().call(trash(&[b, Id::new()])).await, "folio.not_found");
    refused(t.asha().call(trash(&vec![b; 501])).await, "folio.limit");
    assert_eq!(t.everything().await, before);
}

#[tokio::test]
async fn for_good() {
    let t = T::start().await;
    let a = t.page("a", None).await;
    let b = t.page("b", Some(a)).await;
    t.say(b, "word").await;
    refused(t.asha().call(DeletePage { id: a }).await, "folio.not_found");
    t.asha().call(trash(&[a])).await.unwrap();
    refused(t.asha().api_key().call(DeletePage { id: a }).await, "interactive_only");
    for _ in 0..2 { t.asha().call(DeletePage { id: a }).await.unwrap(); }
    // At once for everybody, although the rows are still there.
    assert_eq!((list(&t).await.len(), t.count("page").await), (0, 3));
    refused(t.asha().call(back(&[a])).await, "folio.not_found");
    refused(t.asha().call(trash(&[b])).await, "folio.not_found");
    t.work().await;
    assert_eq!((t.count("page").await, t.count("block").await, t.count("gone").await, t.count("version").await), (1, 0, 0, 0));
    t.fits().await;
}

#[tokio::test]
async fn thirty_days() {
    let t = T::start().await;
    let (a, b) = (t.page("a", None).await, t.page("b", None).await);
    t.page("c", Some(a)).await;
    t.asha().call(trash(&[a])).await.unwrap();
    let until = t.asha().call(ListTrash {}).await.unwrap()[0].until;
    assert!((until - folio_core::now() - 30 * DAY).abs() < MINUTE);
    t.pass(29 * DAY).await;
    t.asha().call(trash(&[b])).await.unwrap();
    t.night().await;
    assert_eq!(list(&t).await.len(), 2);
    t.pass(DAY + MINUTE).await;
    t.night().await;
    assert_eq!((list(&t).await, t.count("page").await), (vec![("b".into(), 0)], 2));
    t.fits().await;
}
