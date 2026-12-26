use crate::*;

fn mv(id: P, parent: Option<P>, place: &str) -> MovePage {
    MovePage { id, parent, place: place.into(), agreed: 0 }
}

#[tokio::test]
async fn a_tree() {
    let t = T::start().await;
    let first = t.asha().call(Start {}).await.unwrap();
    assert!(first.pages.is_empty() && first.favorites.is_empty());
    assert_eq!(t.bob().call(Start {}).await.unwrap().home, first.home, "made once");
    let req = CreatePage { id: Id::new(), parent: None, title: "Plans\n2027".into(), icon: "🌍".into(), place: "a0".into() };
    let a = t.asha().call(req.clone()).await.unwrap();
    assert_eq!((&*a.title, &*a.icon, &*a.kind, a.database, a.edited_by), ("Plans 2027", "🌍", "page", Some(first.home), user("asha")));
    // The reply was lost.
    assert_eq!(serde_json::to_value(t.asha().call(req).await.unwrap()).unwrap(), serde_json::to_value(&a).unwrap());
    let b = t.page("B", Some(a.id)).await;
    let c = t.page("C", Some(b)).await;
    let text = t.get(c).await;
    assert_eq!(text.path.iter().map(|p| &*p.title).collect::<Vec<_>>(), ["Plans 2027", "B"]);
    assert!(text.row.is_some_and(|r| r.id == c && !r.text) && text.columns.len() == 1);
    for (id, parent) in [(a.id, a.id), (a.id, b), (a.id, c), (b, c)] {
        refused(t.asha().call(mv(id, Some(parent), "a0")).await, "folio.into_itself");
        refused(t.asha().call(PreviewMove { id, parent: Some(parent) }).await, "folio.into_itself");
    }
    assert!(t.asha().call(PreviewMove { id: c, parent: None }).await.unwrap().lost.is_empty());
    t.asha().call(mv(c, None, "a1")).await.unwrap();
    t.asha().call(mv(a.id, Some(c), "a5")).await.unwrap();
    assert_eq!(t.get(b).await.path.iter().map(|p| p.id).collect::<Vec<_>>(), [c, a.id]);
    let new = t.bob().call(ChangePage { id: b, title: Some("New".into()), icon: None, template: Some(true) }).await.unwrap();
    assert_eq!((&*new.title, new.template, new.edited_by), ("New", true, user("bob")));
    refused(t.asha().call(CreatePage { id: Id::new(), parent: None, title: "x".repeat(1001), icon: "".into(), place: "a0".into() }).await, "folio.limit");
    refused(t.asha().call(CreatePage { id: Id::new(), parent: None, title: "x".into(), icon: "".into(), place: "?".into() }).await, "folio.value");
    refused(t.asha().call(CreatePage { id: Id::new(), parent: Some(Id::new()), title: "x".into(), icon: "".into(), place: "a0".into() }).await, "folio.not_found");
    refused(t.asha().call(GetPage { id: Id::new(), today: None }).await, "folio.not_found");
    t.fits().await;
}

/// "All pages" is there, but nobody can change it.
#[tokio::test]
async fn all_pages_stays() {
    let t = T::start().await;
    t.page("x", None).await;
    let home: P = t.rows("SELECT id FROM folio__page WHERE kind = 'home'").await[0].parse().unwrap();
    assert_eq!(t.rows("SELECT id FROM folio__database WHERE sql_name = 'all_pages'").await[0].parse(), Ok(t.asha().call(Start {}).await.unwrap().home));
    let before = t.everything().await;
    refused(t.asha().call(ChangePage { id: home, title: Some("x".into()), icon: None, template: None }).await, "folio.fixed");
    refused(t.asha().call(mv(home, None, "a1")).await, "folio.fixed");
    refused(t.asha().call(TrashPages { ids: vec![home] }).await, "folio.fixed");
    refused(t.asha().call(WriteBlocks { page: home, groups: vec![] }).await, "folio.fixed");
    refused(t.asha().call(CreatePage { id: Id::new(), parent: Some(home), title: "x".into(), icon: "".into(), place: "a0".into() }).await, "folio.fixed");
    refused(t.asha().call(CopyPage { from: home, id: Id::new(), parent: None, place: "a0".into(), rows: false, today: None }).await, "folio.fixed");
    assert_eq!(t.everything().await, before);
    let shown = t.get(home).await;
    assert_eq!((&*shown.page.kind, shown.page.database, shown.row.is_none()), ("home", None, true));
}

#[tokio::test]
async fn favorites_are_private() {
    let t = T::start().await;
    let (a, b) = (t.page("a", None).await, t.page("b", None).await);
    let set = |page, place: Option<&str>| SetFavorite { page, place: place.map(Into::into) };
    for (p, place) in [(a, "a5"), (b, "a1"), (b, "a1")] { t.asha().call(set(p, Some(place))).await.unwrap(); }
    let list = async |who: Caller<'_>| who.call(Start {}).await.unwrap().favorites.into_iter().map(|f| f.page).collect::<Vec<_>>();
    assert_eq!((list(t.asha()).await, list(t.bob()).await), (vec![b, a], vec![]));
    t.asha().call(set(b, Some("a9"))).await.unwrap();
    assert_eq!(list(t.asha()).await, [a, b]);
    // Not shown while it is in the trash.
    t.asha().call(TrashPages { ids: vec![a] }).await.unwrap();
    assert_eq!(list(t.asha()).await, [b]);
    t.asha().call(RestorePages { ids: vec![a] }).await.unwrap();
    for _ in 0..2 { t.asha().call(set(b, None)).await.unwrap(); }
    assert_eq!(list(t.asha()).await, [a]);
    refused(t.asha().call(set(a, Some("-"))).await, "folio.value");
}

#[tokio::test]
async fn linked_from() {
    let t = T::start().await;
    let (a, b, c) = (t.page("Garden plan", None).await, t.page("b", None).await, t.page("c", None).await);
    let link = |to: P| json!({ "text": [{ "text": "look at " }, { "page": to }, { "text": " please" }] });
    t.say(b, "nothing").await;
    let one = t.put(b, "text", link(a)).await;
    t.put(b, "page", json!({ "page": a })).await;
    // In the same millisecond the ids would decide.
    tokio::time::sleep(Duration::from_millis(3)).await;
    t.put(c, "todo", { let mut l = link(a); l["done"] = json!(false); l }).await;
    t.put(a, "text", link(a)).await;
    let list = async || t.asha().call(Backlinks { id: a }).await.unwrap().into_iter().map(|b| (b.page.title, b.part)).collect::<Vec<_>>();
    assert_eq!(list().await, [("c".to_string(), "look at Garden plan please".to_string()), ("b".into(), "look at Garden plan please".into())]);
    assert_eq!(shown(&t.get(b).await), ["nothing", "look at [Garden plan] please", "[Garden plan]"]);
    // The new name is in every link.
    t.asha().call(ChangePage { id: a, title: Some("Trees".into()), icon: None, template: None }).await.unwrap();
    assert_eq!(list().await[1].1, "look at Trees please");
    // The first is edited away, the second stays.
    tokio::time::sleep(Duration::from_millis(3)).await;
    t.write(b, vec![edit(one, 2, "no link")]).await;
    assert_eq!(list().await[0], ("b".to_string(), "Trees".to_string()), "written last, so it is the first");
    t.asha().call(TrashPages { ids: vec![c] }).await.unwrap();
    assert_eq!(list().await.len(), 1);
    t.asha().call(TrashPages { ids: vec![a] }).await.unwrap();
    assert!(t.get(b).await.titles.is_empty());
    refused(t.asha().call(Backlinks { id: a }).await, "folio.not_found");
    t.asha().call(RestorePages { ids: vec![a, c] }).await.unwrap();
    assert_eq!(list().await.len(), 2);
    t.fits().await;
}

#[tokio::test]
async fn searching() {
    let t = T::start().await;
    let top = t.page("Kitchen", None).await;
    let a = t.page("Crème brûlée", Some(top)).await;
    let b = t.page("Shopping", Some(a)).await;
    t.say(b, "eggs and\u{a0}Creme").await;
    t.say(b, "for the brulee").await;
    t.pass(1000).await;
    assert_eq!(t.found("creme brulee").await, ["Crème brûlée", "Shopping"], "the title first");
    assert_eq!(t.found("CRE").await.len(), 2, "still typing");
    assert_eq!(t.found("cre ").await.len(), 0);
    let f = t.asha().call(Search { typed: "eggs".into(), count: 1 }).await.unwrap().remove(0);
    assert_eq!((f.id, f.path, &*f.part), (b, vec!["Kitchen".to_string(), "Crème brûlée".into()], "eggs and\u{a0}Creme"));
    for nothing in ["", " ", "\"", "' OR 1=1", "*", "((("] { t.found(nothing).await; }
    // Text that is gone, and names that changed.
    let blocks = t.get(b).await.blocks;
    t.write(b, vec![BlockChange::Delete { id: blocks[0].id, version: blocks[0].version }]).await;
    assert_eq!(t.found("eggs").await, Vec::<String>::new());
    t.asha().call(ChangePage { id: top, title: Some("Pantry".into()), icon: None, template: None }).await.unwrap();
    assert_eq!((t.found("kitchen").await.len(), t.found("pantry").await.len()), (0, 1));
    t.asha().call(TrashPages { ids: vec![a] }).await.unwrap();
    assert_eq!(t.found("br").await, Vec::<String>::new());
    t.asha().call(RestorePages { ids: vec![a] }).await.unwrap();
    assert_eq!(t.found("br").await.len(), 2);
    // The newest first, and only as many as wanted.
    for n in 0..30 { t.page(&format!("note {n}"), None).await; }
    let some = t.asha().call(Search { typed: "note".into(), count: 3 }).await.unwrap();
    assert_eq!(some.iter().map(|f| &*f.title).collect::<Vec<_>>(), ["note 29", "note 28", "note 27"]);
    assert_eq!(t.asha().call(Search { typed: "note".into(), count: 0 }).await.unwrap().len(), 1);
    t.fits().await;
}
