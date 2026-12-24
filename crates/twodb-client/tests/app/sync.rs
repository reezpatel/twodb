use crate::common::{shop_api::*, *};
use serde_json::json;
use std::{collections::BTreeSet, sync::atomic::Ordering::SeqCst, time::Duration};
use tokio::time::timeout;
use twodb_client::{Download, RowAt, Waits};
use twodb_contract::{Error, Row};

#[tokio::test(flavor = "multi_thread")]
async fn two_devices_offline() {
    let s = start().await;
    let (a, b) = (Phone::new(), Phone::new());
    let (_ca, wa) = a.connected(&s, &s.key).await;
    let (cb, wb) = b.connected(&s, &s.key).await;
    let mut seen = wb.watch(&["shop__item"]).unwrap();
    let row = add(&wa, "Screws");
    until(&wa, "sent", |s| !s.unsent && !s.running).await;
    wb.sync_now().await.unwrap();
    assert_eq!(wb.read(|r| r.get::<ItemRow>(&row.id)).unwrap(), Some(row.clone()));
    assert_eq!(timeout(Duration::from_secs(5), seen.next()).await.unwrap(), Some(BTreeSet::from(["shop__item".to_string()])));

    // Both without a network. Everything is kept: additions, and different columns.
    s.net.set(Mode::Off);
    wa.edit(|tx| tx.edit::<ItemRow>(&row.id, |i| (i.title, i.quantity, i.seen) = ("Nails".into(), 10, 3))).unwrap();
    wa.edit(|tx| tx.add(&row.id, ItemRow::QUANTITY, 5)).unwrap();
    wb.edit(|tx| tx.edit::<ItemRow>(&row.id, |i| (i.color, i.quantity, i.seen) = (Some("red".into()), i.quantity - 2, 2))).unwrap();
    let e = wb.sync_now().await.unwrap_err();
    assert_eq!(e.code, "server.unreachable");
    let state = wb.state();
    assert!(state.unsent && state.problem == Some(e) && state.last_sync.is_some() && !state.running);

    // The app ends and starts without a network.
    cb.close();
    assert_eq!(wb.read(|r| r.count(ItemRow::query())).unwrap_err().code, "workspace.closed");
    drop((cb, wb));
    let (_cb, wb) = b.reopen().await;
    assert!(wb.state().unsent && wb.state().last_sync.is_some());
    assert_eq!(wb.read(|r| r.get::<ItemRow>(&row.id)).unwrap().unwrap().quantity, -2);
    s.net.set(Mode::Works);
    for w in [&wa, &wb, &wa] {
        w.sync_now().await.unwrap();
    }
    for w in [&wa, &wb] {
        let i = w.read(|r| r.get::<ItemRow>(&row.id)).unwrap().unwrap();
        assert_eq!((&*i.title, i.quantity, i.seen, i.color.as_deref()), ("Nails", 13, 3, Some("red")));
        assert!(!w.state().unsent && w.state().problem.is_none());
    }
    wa.edit(|tx| tx.delete::<ItemRow>(&row.id)).unwrap();
    wa.sync_now().await.unwrap();
    wb.sync_now().await.unwrap();
    assert!(titles(&wb).is_empty());
}

/// One `sync_now` sends what is there, also if the last reply was lost and older edits have to go first.
#[tokio::test(flavor = "multi_thread")]
async fn lost_replies() {
    let s = start().await;
    let mut a = Phone::new();
    a.waits.after_edit = Duration::from_secs(3600);
    let (_c, w) = a.connected(&s, &s.key).await;
    let phone1 = Phone::new();
    let (_cb, other) = phone1.connected(&s, &s.key).await;
    let row = add(&w, "one");
    s.net.set(Mode::NoReply);
    for n in 0..3 {
        w.edit(|tx| tx.add(&row.id, ItemRow::QUANTITY, 1)).unwrap();
        assert_eq!(w.sync_now().await.unwrap_err().code, "server.unreachable", "{n}");
    }
    add(&w, "two");
    s.net.set(Mode::Works);
    w.sync_now().await.unwrap();
    assert!(!w.state().unsent);
    other.sync_now().await.unwrap();
    assert_eq!(titles(&other), ["one", "two"]);
    assert_eq!(other.read(|r| r.get::<ItemRow>(&row.id)).unwrap().unwrap().quantity, 3);
}

#[tokio::test(flavor = "multi_thread")]
async fn refused_edits() {
    let s = start().await;
    let phone2 = Phone::new();
    let (_c, w) = phone2.connected(&s, &s.key).await;
    let good = add(&w, "good");
    let bad = add(&w, "bad");
    let bad_row = w.screen_row(&twodb_client::RowAt::of(&bad)).unwrap().unwrap();
    w.edit(|tx| tx.edit::<ItemRow>(&good.id, |i| i.title = "bad".into())).unwrap();
    until(&w, "refused", |s| s.refused > 0 && !s.unsent).await;
    // The first edit may have been sent alone.
    w.sync_now().await.unwrap();
    let refused = w.refused().unwrap();
    assert!(refused.iter().any(|r| r.at.key == [bad.id.to_string()]));
    for r in &refused {
        assert_eq!((&*r.at.table, &*r.code, &*r.message), ("shop__item", "shop.bad_word", "This word is not allowed."));
        assert_eq!(r.row.as_ref().unwrap()["title"], "bad", "what the user wrote is still there");
    }
    assert!(refused.iter().any(|r| r.row.as_ref() == Some(&bad_row)));
    assert!(!titles(&w).contains(&"bad".to_string()), "it is undone");
    w.dismiss_refused(refused[0].id).unwrap();
    assert_eq!(w.state().refused as usize, refused.len() - 1);
    w.dismiss_refused(refused.last().unwrap().id).unwrap();
    assert!(w.refused().unwrap().is_empty() && w.state().refused == 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn only_columns_that_changed_are_sent_and_the_kernel_is_read_only() {
    let s = start().await;
    let phone3 = Phone::new();
    let (_c, w) = phone3.connected(&s, &s.key).await;
    let row = add(&w, "a");
    w.sync_now().await.unwrap();
    // The same values: nothing to send.
    w.edit(|tx| tx.edit::<ItemRow>(&row.id, |i| i.title = "a".into())).unwrap();
    assert!(!w.state().unsent);
    // An error undoes everything.
    let r: Result<(), Error> = w.edit(|tx| {
        tx.edit::<ItemRow>(&row.id, |i| i.title = "b".into())?;
        tx.insert_in(&row, &[general_in(tx)])
    });
    assert_eq!(r.unwrap_err().code, "already_exists");
    assert!(!w.state().unsent && titles(&w) == ["a"]);
    let e = w.edit(|tx| tx.edit::<ItemRow>(&row.id, |i| i.id = Id::new())).unwrap_err();
    assert_eq!(e.code, "invalid_id");
    // One failure does not undo what was done before it, if the app goes on.
    w.edit(|tx| {
        tx.edit::<ItemRow>(&row.id, |i| i.title = "c".into())?;
        assert_eq!(tx.insert_in(&item("no space"), &[Id::new()]).unwrap_err().code, "scope.space_not_found");
        assert_eq!(tx.insert(&item("no space")).unwrap_err().code, "scope.space_required");
        Ok::<_, Error>(())
    })
    .unwrap();
    assert_eq!(titles(&w), ["c"]);
    let (name, owner) = w.read(|r| r.workspace()).unwrap().unwrap();
    assert!(!name.is_empty() && owner == s.user());
}
use twodb_client::Tx;
use twodb_contract::{Id, SpaceId};
fn general_in(tx: &Tx) -> SpaceId {
    tx.spaces().unwrap()[0].0
}

#[tokio::test(flavor = "multi_thread")]
async fn spaces_filter_what_is_shown() {
    let s = start().await;
    let a = Phone::new();
    let (c, w) = a.connected(&s, &s.key).await;
    let home: SpaceId = serde_json::from_value(w.call_json("kernel.space.create", json!({ "name": "Home" })).await.unwrap()).unwrap();
    let mut spaces = w.watch(&["kernel__space", "shop__part"]).unwrap();
    w.sync_now().await.unwrap();
    assert!(spaces.next().await.unwrap().contains("kernel__space"));
    let (work, private) = (add(&w, "work"), item("home"));
    w.select_spaces(&[home]).unwrap();
    w.edit(|tx| {
        tx.insert(&private)?;
        tx.insert(&PartRow { item_id: private.id, name: "p".into(), text: "of home".into() })?;
        tx.insert(&PartRow { item_id: work.id, name: "p".into(), text: "of work".into() })
    })
    .unwrap();
    let parts = |q| w.read(|r| r.all::<PartRow>(q)).unwrap().into_iter().map(|p| p.text).collect::<Vec<_>>();
    assert_eq!((titles(&w), parts(PartRow::query())), (vec!["home".to_string()], vec!["of home".to_string()]), "a child is in the spaces of its parent");
    assert_eq!(parts(PartRow::query().all_spaces()).len(), 2);
    assert_eq!(parts(PartRow::query().in_spaces(&[general(&w)])), ["of work"]);
    assert!(parts(PartRow::query().in_spaces(&[])).is_empty());
    assert!(w.read(|r| r.get::<ItemRow>(&work.id)).unwrap().is_some(), "by id in any space");

    // Moving a row changes what the lists show, also those of the children.
    assert_eq!(spaces.next().await.unwrap(), BTreeSet::from(["shop__part".to_string()]));
    let mut parts_only = w.watch(&["shop__part"]).unwrap();
    w.edit(|tx| tx.set_spaces::<ItemRow>(&work.id, &[home])).unwrap();
    assert!(timeout(Duration::from_secs(1), parts_only.next()).await.is_ok());
    assert_eq!(titles(&w), ["home", "work"]);
    assert_eq!(w.read(|r| r.spaces_of::<ItemRow>(&work.id)).unwrap(), [home]);
    w.sync_now().await.unwrap();

    // It is remembered, and a space that is gone is no longer selected.
    c.close();
    let (_c, w) = a.reopen().await;
    assert_eq!(w.selected_spaces(), [home]);
    assert_eq!(w.call(Where).await.unwrap(), [home], "methods get them too");
    w.call_json("kernel.space.delete", json!({ "space": home })).await.unwrap();
    eventually("deselected", || {
        w.selected_spaces().is_empty() || {
            let w = w.clone();
            tokio::spawn(async move { w.sync_now().await });
            false
        }
    })
    .await;
    // Without a selection, a new row has no place to go.
    assert_eq!(w.edit(|tx| tx.insert(&item("lost"))).unwrap_err().code, "scope.space_required");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_large_first_download() {
    let s = start().await;
    let phone4 = Phone::new();
    let (_c, w) = phone4.connected(&s, &s.key).await;
    // Random, so that it cannot be packed much: more than one page of 4 MB.
    let mut text = String::new();
    while text.len() < 20_000 {
        text += &Id::<()>::new().to_string();
    }
    let space = general(&w);
    w.edit(|tx| (0..600).try_for_each(|n| tx.insert_in(&ItemRow { title: format!("{n} {}{text}", Id::<()>::new()), ..item("") }, &[space]))).unwrap();
    w.sync_now().await.unwrap();

    let b = Phone::new();
    let c = b.open().await;
    let id = s.pair(&c, &s.key).await;
    let new = c.workspace(id).await.unwrap();
    let part = until(&new, "downloading", |s| s.download.is_some_and(|d| d.rows > 0)).await;
    let Download { first, bytes, rows } = part.download.unwrap();
    assert!(first && bytes > 0 && rows < 601 && part.last_sync.is_none(), "{part:?}");
    // The app ends in between, and goes on.
    c.close();
    let (_c, new) = b.reopen().await;
    let some = new.read(|r| r.count(ItemRow::query())).unwrap();
    assert!(some > 0, "what has arrived is kept");
    let end = until(&new, "complete", |s| s.last_sync.is_some()).await;
    assert_eq!((end.download, new.read(|r| r.count(ItemRow::query())).unwrap()), (None, 600));
}

#[tokio::test(flavor = "multi_thread")]
async fn when_it_syncs_by_itself() {
    let s = start().await;
    let mut a = Phone::new();
    a.waits = Waits { after_edit: Duration::from_millis(300), in_front: Duration::from_millis(400), behind: None, after_failure: Duration::from_millis(400) };
    let (c, w) = a.connected(&s, &s.key).await;
    let phone5 = Phone::new();
    let (_cb, other) = phone5.connected(&s, &s.key).await;
    // Something from elsewhere arrives without asking.
    add(&other, "from elsewhere");
    eventually("there", || titles(&w).len() == 1).await;

    // Not in front: only edits are sent, several at once.
    c.set_in_front(false);
    tokio::time::sleep(Duration::from_millis(600)).await;
    let count = || s.net.connections.load(SeqCst);
    s.net.set(Mode::Works); // new connections, which can be counted
    let before = count();
    tokio::time::sleep(Duration::from_millis(1000)).await;
    assert_eq!(count(), before);
    for n in 0..5 {
        add(&w, &format!("{n}"));
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(w.state().unsent && count() == before, "it waits a moment for more");
    until(&w, "sent", |s| !s.unsent).await;

    // After failures it waits longer and longer, but the network coming back starts it at once.
    s.net.set(Mode::Off);
    let before = count();
    add(&w, "later");
    tokio::time::sleep(Duration::from_millis(3000)).await;
    let tries = count() - before;
    assert!((2..=6).contains(&tries), "{tries}");
    assert!(w.state().problem.is_some());
    s.net.set(Mode::Works);
    c.network_changed();
    timeout(Duration::from_millis(1500), until(&w, "sent", |s| !s.unsent && s.problem.is_none())).await.unwrap();

    // Coming to the front looks at once.
    add(&other, "while away");
    other.sync_now().await.unwrap();
    c.set_in_front(true);
    timeout(Duration::from_millis(1500), eventually("there", || titles(&w).contains(&"while away".into()))).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_connection_that_hangs() {
    let s = start().await;
    let phone6 = Phone::new();
    let (c, w) = phone6.connected(&s, &s.key).await;
    s.net.set(Mode::StopAfter(100));
    add(&w, "x");
    let me = w.clone();
    let waiting = tokio::spawn(async move { me.sync_now().await });
    until(&w, "running", |s| s.running).await;
    // Work with a time limit ends in time and says that there is more.
    assert_eq!(w.sync_for(Duration::from_millis(300)).await, Ok(false));
    assert!(!waiting.is_finished());
    s.net.set_for_new(Mode::Works);
    c.network_changed();
    timeout(Duration::from_secs(3), waiting).await.unwrap().unwrap().unwrap();
    assert!(!w.state().unsent);
    assert_eq!(w.sync_for(Duration::from_secs(10)).await, Ok(true));
}

#[tokio::test(flavor = "multi_thread")]
async fn calls_and_streams() {
    let s = start().await;
    let phone7 = Phone::new();
    let (_c, w) = phone7.connected(&s, &s.key).await;
    assert_eq!(w.call(Add { a: 1, b: 2 }).await, Ok(3));
    let e = w.call(Add { a: 100, b: 2 }).await.unwrap_err();
    assert_eq!((&*e.code, &*e.message, e.data), ("shop.too_much", "This is too much.", Some(json!({ "most": 100 }))));
    assert_eq!(w.call(Where).await.unwrap_err().code, "scope.space_required");
    assert_eq!(w.call_json("shop.nothing", json!({})).await.unwrap_err().code, "method_not_found");
    assert_eq!(w.call(OnlyAdmins).await.unwrap_err().code, "session.ended", "nobody has just signed in");
    assert_eq!(w.call_json("shop.only_admins", json!({})).await.unwrap_err().code, "session.ended");

    let mut n = w.stream(Numbers { to: 1000, fail: true }).await.unwrap();
    for i in 1..=1000 {
        assert_eq!(n.next().await, Some(Ok(i)));
    }
    assert_eq!(n.next().await.unwrap().unwrap_err().code, "shop.bad_word");
    assert_eq!(n.next().await, None);
    let mut n = w.stream_json("shop.numbers", json!({ "to": 1, "fail": false })).await.unwrap();
    assert_eq!((n.next().await, n.next().await), (Some(Ok(json!(1))), None));
    assert_eq!(w.stream_json("shop.nothing", json!({})).await.err().unwrap().code, "method_not_found");
    s.net.set(Mode::Off);
    assert_eq!(w.call(Add { a: 1, b: 2 }).await.unwrap_err().code, "server.unreachable");
    s.net.says("200 OK", "<html>Welcome to the hotel</html>");
    assert_eq!(w.call(Add { a: 1, b: 2 }).await.unwrap_err().code, "server.failed");
}

/// Refused by the rules of a table rather than by the plugin: nobody can write for somebody else.
#[tokio::test(flavor = "multi_thread")]
async fn refused_by_the_rules() {
    let s = start().await;
    let (ben, _) = s.member("ben").await;
    let p = Phone::new();
    let (c, w) = p.connected(&s, &s.key).await;
    let (theirs, new) = (note(ben, "for ben"), item("bad"));
    w.edit(|tx| tx.insert(&theirs).and_then(|_| tx.insert_in(&new, &[general_in(tx)]))).unwrap();
    w.sync_now().await.unwrap();
    let mut all: Vec<_> = w.refused().unwrap().into_iter().map(|r| (r.at, r.code)).collect();
    all.sort_by_key(|r| r.0.table.clone());
    assert_eq!(all, [(RowAt::of(&new), "shop.bad_word".to_string()), (RowAt::of(&theirs), "forbidden".to_string())], "one for each row");
    c.close();
    let (_c, w) = p.reopen().await;
    assert_eq!((w.state().refused, w.refused().unwrap().len()), (2, 2), "it is remembered");
}

/// Without a search for the table, it must not look as if there were no results.
#[tokio::test(flavor = "multi_thread")]
async fn a_search_says_that_it_is_missing() {
    let s = start().await;
    let phone8 = Phone::new();
    let (_c, w) = phone8.connected(&s, &s.key).await;
    assert_eq!(w.read(|r| r.all(ItemRow::query().search("x"))).unwrap_err().code, "search.not_here");
}

/// A stream that just stops must not look complete.
#[tokio::test(flavor = "multi_thread")]
async fn a_stream_that_ends_too_early() {
    let s = start().await;
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    let piece = "data: {\"method\":\"kernel.piece\",\"params\":{\"id\":1,\"piece\":1}}\n\n";
    s.net.set(Mode::Says(format!("HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n{piece}")));
    let mut n = w.stream(Numbers { to: 5, fail: false }).await.unwrap();
    assert_eq!(n.next().await, Some(Ok(1)));
    assert_eq!(n.next().await.unwrap().unwrap_err().code, "server.failed");
    assert_eq!(n.next().await, None);
}

/// Nobody can send the edits, the calls and the key somewhere else.
#[tokio::test(flavor = "multi_thread")]
async fn redirects_are_not_followed() {
    let s = start().await;
    let p = Phone::new();
    let (_c, w) = p.connected(&s, &s.key).await;
    let other = Net::new(s.net.port).await;
    s.net.set(Mode::Says(format!("HTTP/1.1 307 Temporary Redirect\r\nlocation: http://localhost:{}/api/rpc\r\ncontent-length: 0\r\nconnection: close\r\n\r\n", other.port)));
    assert_eq!(w.call(Add { a: 1, b: 2 }).await.unwrap_err().code, "server.failed");
    assert_eq!(w.sync_now().await.unwrap_err().code, "server.failed");
    assert_eq!(other.connections.load(SeqCst), 0);
}

/// Coming to the front looks at once for something new; that it is there already does not count.
#[tokio::test(flavor = "multi_thread")]
async fn coming_to_the_front() {
    let s = start().await;
    let (p, q) = (Phone::new(), Phone::new());
    let (c, w) = p.connected(&s, &s.key).await;
    let (_c, other) = q.connected(&s, &s.key).await;
    add(&other, "new");
    other.sync_now().await.unwrap();
    c.set_in_front(true);
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(titles(&w).is_empty());
    c.set_in_front(false);
    c.set_in_front(true);
    eventually("there", || titles(&w) == ["new"]).await;
}
