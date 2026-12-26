use crate::*;

#[tokio::test]
async fn groups_do_not_wait_for_each_other() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let (a, b) = (block("text", "a0", line("one")), block("text", "a1", line("two")));
    let w = t.asha().call(WriteBlocks { page: p, groups: vec![vec![add(&a)], vec![add(&b)]] }).await.unwrap();
    let (va, vb) = (versions(&w[0])[&a.id], versions(&w[1])[&b.id]);
    t.bob().call(WriteBlocks { page: p, groups: vec![vec![edit(a.id, va, "bob")]] }).await.unwrap();
    // The first group splits a block that bob has changed, the second is fine, the third is nonsense.
    let half = block("text", "a0V", line("half"));
    let mut wrong = block("text", "a2", json!({ "html": "<b>" }));
    wrong.id = Id::new();
    let w = t.asha().call(WriteBlocks { page: p, groups: vec![vec![edit(a.id, va, "asha"), add(&half)], vec![edit(b.id, vb, "2")], vec![add(&wrong)]] }).await.unwrap();
    match &w[..] {
        [Written::Conflict { now }, Written::Saved { .. }, Written::Refused { code, .. }] => {
            assert_eq!((now.len(), &now[0].content, now[0].edited_by, &**code), (1, &line("bob"), user("bob"), "folio.block"));
        }
        w => panic!("{w:?}"),
    }
    let text = t.get(p).await;
    assert_eq!(shown(&text), ["bob", "2"]);
    assert_eq!(text.page.edited_by, user("asha"));
    assert!(text.row.unwrap().text);
    t.fits().await;
}

#[tokio::test]
async fn sent_again() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let a = block("text", "a0", line("one"));
    let first = WriteBlocks { page: p, groups: vec![vec![add(&a)]] };
    let v = versions(&t.asha().call(first.clone()).await.unwrap()[0]);
    let change = WriteBlocks { page: p, groups: vec![vec![edit(a.id, v[&a.id], "two")]] };
    let w = versions(&t.asha().call(change.clone()).await.unwrap()[0]);
    let before = t.everything().await;
    assert_eq!(versions(&t.asha().call(change).await.unwrap()[0]), w);
    // The first one says something else by now, so it is a conflict and no second block.
    assert!(matches!(&t.asha().call(first).await.unwrap()[0], Written::Conflict { now } if now[0].version == w[&a.id]));
    assert_eq!(t.everything().await, before);
}

#[tokio::test]
async fn where_nobody_may_write() {
    let t = T::start().await;
    let (top, p) = (t.page("top", None).await, Id::new());
    t.asha().call(CreatePage { id: p, parent: Some(top), title: "p".into(), icon: "".into(), place: "a0".into() }).await.unwrap();
    let id = t.say(p, "x").await;
    t.asha().call(TrashPages { ids: vec![top] }).await.unwrap();
    let before = t.everything().await;
    refused(t.asha().call(WriteBlocks { page: p, groups: vec![vec![edit(id, 1, "y")]] }).await, "folio.not_found");
    refused(t.asha().call(ChangePage { id: p, title: Some("y".into()), icon: None, template: None }).await, "folio.not_found");
    refused(t.asha().call(ListVersions { page: p }).await, "folio.not_found");
    assert_eq!(t.everything().await, before);
    // A block of another page is not touched either.
    let q = t.page("q", None).await;
    assert!(matches!(t.write(q, vec![edit(id, 1, "y")]).await, Written::Conflict { now } if now.is_empty()));
    let mut b = block("text", "a0", line("y"));
    b.id = id;
    assert!(matches!(t.write(q, vec![add(&b)]).await, Written::Refused { code, .. } if code == "folio.not_found"));
    // Too much at once.
    refused(t.asha().call(WriteBlocks { page: q, groups: vec![vec![]; 10_001] }).await, "folio.limit");
    t.fits().await;
}

fn list(page: P) -> ListVersions {
    ListVersions { page }
}
#[tokio::test]
async fn history() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let id = t.say(p, "0").await;
    let first = t.asha().call(list(p)).await.unwrap();
    assert_eq!((first.len(), first[0].by.len()), (1, 0), "the empty page");
    // Typing for a long time gives few versions.
    let mut v = t.get(p).await.blocks[0].version;
    for n in 1..=60 {
        let who = if n > 30 && n <= 40 { t.bob() } else { t.asha() };
        let w = who.call(WriteBlocks { page: p, groups: vec![vec![edit(id, v, &n.to_string())]] }).await.unwrap();
        v = versions(&w[0])[&id];
        t.pass(MINUTE).await;
    }
    let all = t.asha().call(list(p)).await.unwrap();
    assert!((6..=7).contains(&all.len()), "{}", all.len());
    assert!(all.is_sorted_by_key(|v| -v.at));
    assert_eq!(all.iter().filter(|v| v.by.contains(&user("bob"))).count(), 1, "only where bob wrote");
    // It is the text before the change.
    let old = t.asha().call(GetVersion { id: all[1].id }).await.unwrap();
    let was: i64 = old.blocks[0].content["text"][0]["text"].as_str().unwrap().parse().unwrap();
    assert!((40..=50).contains(&was), "{was}");
    // Bringing it back can be undone.
    let now = t.asha().call(RestoreVersion { id: all[1].id }).await.unwrap();
    assert_eq!((shown(&now), now.blocks[0].id), (vec![was.to_string()], id));
    let more = t.asha().call(list(p)).await.unwrap();
    assert_eq!(more.len(), all.len() + 1);
    let before = t.everything().await;
    t.asha().call(RestoreVersion { id: all[1].id }).await.unwrap();
    assert_eq!(t.everything().await, before, "sent again");
    assert_eq!(shown(&t.asha().call(RestoreVersion { id: more[0].id }).await.unwrap()), ["60"]);
    // An edit from before does not fit any more.
    assert!(matches!(t.write(p, vec![edit(id, v, "x")]).await, Written::Conflict { .. }));
    t.fits().await;
}

/// What only failed is no change, so it makes no version.
#[tokio::test]
async fn no_version_for_nothing() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let id = t.say(p, "x").await;
    t.pass(20 * MINUTE).await;
    let before = t.everything().await;
    t.write(p, vec![edit(id, 99, "y")]).await;
    t.write(p, vec![edit(id, 1, "x")]).await;
    t.write(p, vec![]).await;
    assert_eq!(t.everything().await, before);
}

#[tokio::test]
async fn a_block_that_went_elsewhere() {
    let t = T::start().await;
    let (p, q) = (t.page("p", None).await, t.page("q", None).await);
    let b = block("text", "a0", line("x"));
    let v = versions(&t.write(p, vec![add(&b)]).await)[&b.id];
    t.pass(20 * MINUTE).await;
    t.write(p, vec![BlockChange::Delete { id: b.id, version: v }]).await;
    t.write(q, vec![add(&b)]).await;
    let old = t.asha().call(list(p)).await.unwrap()[0].id;
    let now = t.asha().call(RestoreVersion { id: old }).await.unwrap();
    assert_eq!(shown(&now), ["x"]);
    assert!(now.blocks[0].id != b.id && t.get(q).await.blocks[0].id == b.id);
    t.fits().await;
}

/// Also if the newest version is only a moment old.
#[tokio::test]
async fn restoring_always_keeps_the_present() {
    let t = T::start().await;
    let p = t.page("p", None).await;
    let id = t.say(p, "old").await;
    t.pass(20 * MINUTE).await;
    let v = t.get(p).await.blocks[0].version;
    t.write(p, vec![edit(id, v, "new")]).await;
    let all = t.asha().call(list(p)).await.unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(shown(&t.asha().call(RestoreVersion { id: all[0].id }).await.unwrap()), ["old"]);
    let now = t.asha().call(list(p)).await.unwrap();
    let kept = t.asha().call(GetVersion { id: now[0].id }).await.unwrap();
    assert_eq!((now.len(), &kept.blocks[0].content), (3, &line("new")));
    // Not while the page is in the trash.
    t.asha().call(TrashPages { ids: vec![p] }).await.unwrap();
    refused(t.asha().call(GetVersion { id: all[0].id }).await, "folio.not_found");
    refused(t.asha().call(RestoreVersion { id: all[0].id }).await, "folio.not_found");
}

#[tokio::test]
async fn a_view_that_does_not_exist() {
    let t = T::start().await;
    let (p, home) = (t.page("p", None).await, t.asha().call(Start {}).await.unwrap().home);
    let b = |content| add(&block("database", "a0", content));
    assert!(matches!(t.write(p, vec![b(json!({ "database": home, "view": P::new() }))]).await, Written::Refused { code, .. } if code == "folio.not_found"));
    versions(&t.write(p, vec![b(json!({ "database": home }))]).await);
}
