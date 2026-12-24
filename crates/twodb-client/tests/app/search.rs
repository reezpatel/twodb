//! Searching on the device, the names of members, notes of the app, and other spaces for one call.
use crate::common::{shop_api::*, *};
use twodb_client::{Client, ScreenQuery, Search, Settings, Workspace};
use twodb_contract::{Id, Row};

fn searched(s: Settings) -> Settings {
    s.search(Search::<ItemRow>::new().text(ItemRow::TITLE).text(ItemRow::TAGS))
}
async fn connected(p: &Phone, s: &Running) -> (Client, Workspace) {
    let c = Client::open(searched(p.settings())).await.unwrap();
    let w = c.workspace(s.pair(&c, &s.key).await).await.unwrap();
    w.sync_now().await.unwrap();
    (c, w)
}
fn found(w: &Workspace, text: &str) -> Vec<String> {
    let mut all: Vec<_> = w.read(|r| r.all(ItemRow::query().search(text))).unwrap().into_iter().map(|i| i.title).collect();
    all.sort();
    assert_eq!(w.read(|r| r.count(ItemRow::query().search(text))).unwrap() as usize, all.len());
    let q = ScreenQuery { table: "shop__item".into(), search: Some(text.into()), ..Default::default() };
    assert_eq!(w.screen_rows(&q).unwrap().len(), all.len());
    all
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_follows_every_change() {
    let s = start().await;
    let (one, two) = (Phone::new(), Phone::new());
    let ((c, w), (_c2, other)) = (connected(&one, &s).await, connected(&two, &s).await);
    s.net.set(Mode::Off);
    let cafe = add(&w, "Café am Größenweg");
    let tags = add(&w, "tagged");
    w.edit(|tx| tx.edit::<ItemRow>(&tags.id, |i| i.tags = twodb_contract::Json(vec!["red \"wine\"".into(), "cheese".into()]))).unwrap();
    for (text, titles) in [
        ("cafe", vec!["Café am Größenweg"]),
        ("GRÖSSEN*", vec![]),
        ("größen*", vec!["Café am Größenweg"]),
        ("größen", vec![]),
        ("am cafe", vec!["Café am Größenweg"]),
        ("\"am cafe\"", vec![]),
        ("wine cheese", vec!["tagged"]),
        ("cafe cheese", vec![]),
        ("x", vec!["Café am Größenweg"]),
        ("  ", vec![]),
        ("\"", vec![]),
        ("a' OR 1=1 --", vec![]),
    ] {
        assert_eq!(found(&w, text), titles, "{text}");
    }
    // With other conditions and spaces.
    let elsewhere = [Id::new()];
    assert_eq!(w.read(|r| r.count(ItemRow::query().search("cafe").filter(ItemRow::QUANTITY.gt(0)))).unwrap(), 0);
    assert_eq!(w.read(|r| r.in_spaces(&elsewhere).count(ItemRow::query().search("cafe"))).unwrap(), 0);
    assert_eq!(w.read(|r| r.all(PartRow::query().search("cafe"))).unwrap_err().code, "search.not_here");
    // What was undone is not found.
    let undone: Result<(), twodb_contract::Error> = w.edit(|tx| {
        tx.edit::<ItemRow>(&cafe.id, |i| i.title = "zebra".into())?;
        assert_eq!(tx.count(ItemRow::query().search("zebra"))?, 1);
        Err(twodb_contract::Error::new("no", "no"))
    });
    assert!(undone.is_err());
    assert_eq!((found(&w, "zebra").len(), found(&w, "cafe").len()), (0, 1));

    // From another device, changed and deleted, and what the server refuses.
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    other.sync_now().await.unwrap();
    assert_eq!(found(&other, "cheese"), ["tagged"]);
    other.edit(|tx| tx.edit::<ItemRow>(&tags.id, |i| i.title = "changed".into()).and_then(|_| tx.delete::<ItemRow>(&cafe.id))).unwrap();
    other.sync_now().await.unwrap();
    w.edit(|tx| tx.edit::<ItemRow>(&tags.id, |i| i.title = "bad".into())).unwrap();
    assert_eq!(found(&w, "bad"), ["bad"]);
    w.sync_now().await.unwrap();
    assert_eq!((found(&w, "cafe").len(), found(&w, "tagged").len(), found(&w, "bad").len(), found(&w, "changed").len()), (0, 0, 0, 1));

    // Without the search, and with another one. Both start with what is there.
    c.close();
    drop((c, w));
    let (c, w) = one.reopen().await;
    assert_eq!(w.read(|r| r.all(ItemRow::query().search("changed"))).unwrap_err().code, "search.not_here");
    add(&w, "late");
    c.close();
    drop((c, w));
    for (settings, words) in [(searched(one.settings()), [1, 1, 1]), (one.settings().search(Search::<ItemRow>::new().text(ItemRow::TITLE)), [1, 1, 0])] {
        let c = Client::open(settings).await.unwrap();
        let w = c.workspace(c.homes()[0].id).await.unwrap();
        assert_eq!(["changed", "late", "cheese"].map(|t| found(&w, t).len()), words);
        c.close();
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_search_needs_its_contract() {
    let p = Phone::new();
    let without = |s: Settings| Client::open(s);
    assert!(without(p.settings().search(Search::<ItemRow>::new())).await.is_err(), "no columns");
    let bare = Settings::new(p.folder.path(), std::sync::Arc::new(twodb_client::MemorySecrets::default()), "twodb://signed-in");
    assert!(without(searched(bare)).await.is_err(), "no contract");
}

#[tokio::test(flavor = "multi_thread")]
async fn names_of_members_without_a_network() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let names = |w: &Workspace| w.read(|r| r.members()).unwrap().into_iter().map(|m| (m.name, m.is_owner, m.disabled)).collect::<Vec<_>>();
    assert_eq!(names(&w), [("root".to_string(), true, false)]);
    let ben = s.member("Ben").await.0;
    let mut watch = w.watch(&["kernel__member"]).unwrap();
    w.sync_now().await.unwrap();
    assert_eq!(names(&w)[1], ("Ben".to_string(), false, false), "somebody new is asked for at once");
    assert!(watch.next().await.is_some());
    assert!(w.read(|r| r.is_member(ben)).unwrap() && !w.read(|r| r.is_member(Id::new())).unwrap());
    // Asked again after an hour, not with every sync.
    let account = s.server.identity().sign_in(login("Ben"), twodb_identity::Ticket::None).await.unwrap().account;
    s.server.identity().rename_user(&account, "Benjamin").await.unwrap();
    w.sync_now().await.unwrap();
    assert_eq!(names(&w)[1].0, "Ben");
    p.ahead.store(2 * 3600 * 1000, std::sync::atomic::Ordering::SeqCst);
    w.sync_now().await.unwrap();
    assert_eq!(names(&w)[1].0, "Benjamin");
    c.close();
    drop((c, w));
    s.net.set(Mode::Off);
    let (_c, w) = p.reopen().await;
    assert_eq!(names(&w).len(), 2);
    assert_eq!(names(&w)[1].0, "Benjamin");
    // Somebody who left is no member, although the name is known.
    s.net.set(Mode::Works);
    let i = s.server.identity();
    i.remove_member(&i.check_key(&s.key).await.unwrap(), ben).await.unwrap();
    w.sync_now().await.unwrap();
    assert_eq!(names(&w).len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn notes_and_what_was_sent() {
    let s = start().await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    s.net.set(Mode::Off);
    w.edit(|tx| {
        assert!(tx.all_sent());
        tx.set_note("a", Some("1"))?;
        tx.set_note("b", Some("2"))?;
        tx.insert_in(&item("x"), &[general(&w)])?;
        assert!(tx.all_sent(), "what this one does does not count");
        tx.set_note("b", None)
    })
    .unwrap();
    let undone: Result<(), twodb_contract::Error> = w.edit(|tx| {
        assert!(!tx.all_sent());
        tx.set_note("a", Some("9"))?;
        Err(twodb_contract::Error::new("no", "no"))
    });
    assert!(undone.is_err());
    c.close();
    drop((c, w));
    let (_c, w) = p.reopen().await;
    assert_eq!(w.read(|r| Ok::<_, twodb_contract::Error>((r.note("a")?, r.note("b")?, r.note("complete")?))).unwrap(), (Some("1".into()), None, None), "those of the client have other names");
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    w.edit(|tx| { assert!(tx.all_sent()); Ok::<_, twodb_contract::Error>(()) }).unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn other_spaces_for_one_time() {
    let s = start().await;
    let work = s.server.kernel().workspaces().get(s.workspace()).unwrap().create_space(s.user(), "Work").await.unwrap();
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    let general = general(&w);
    w.select_spaces(&[general]).unwrap();
    let (a, b) = (item("a"), item("b"));
    let only = [work];
    w.edit(|tx| {
        tx.insert(&a)?;
        let there = tx.in_spaces(&only);
        there.insert(&b)?;
        assert_eq!((tx.count(ItemRow::query())?, there.count(ItemRow::query())?, tx.in_spaces(&[]).count(ItemRow::query())?), (1, 1, 2));
        Ok::<_, twodb_contract::Error>(())
    })
    .unwrap();
    assert_eq!(w.read(|r| r.spaces_of::<ItemRow>(&b.key())).unwrap(), [work]);
    assert_eq!((w.call(Where).await.unwrap(), w.call_in(Where, &[work]).await.unwrap()), (vec![general], vec![work]));
    assert_eq!(w.call_json_in("shop.where", serde_json::Value::Null, &[work]).await.unwrap(), serde_json::json!([work]));
}
