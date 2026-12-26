use crate::*;

fn told(all: &[(&str, &str)]) -> Vec<(String, String)> {
    all.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn new_mail() {
    let hub = Hub::start(&[]).await;
    let bea = || person("Bea", "bea@else.example");
    let [work, quiet, few] = [("work", "all"), ("quiet", "none"), ("few", "important")].map(|(n, notify)| account(hub.user(), &format!("{n}@me.example"), notify));
    for a in [&work, &quiet, &few] {
        hub.put(a).await;
    }
    hub.arrives(&mail(&work, bea(), "There already", 1)).await;
    let mac = Mac::start(&hub).await;
    eventually("the number", || mac.seen.badge() == 1).await;
    // Everything that was there at the first sync is no news.
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(mac.seen.take_notes(), []);

    let m = mail(&work, bea(), " Garden\nplan ", 0);
    hub.arrives(&m).await;
    mac.sync().await;
    eventually("a note", || !mac.seen.notes.lock().unwrap().is_empty()).await;
    assert_eq!(mac.seen.take_notes(), told(&[("Bea", "Garden plan\nHello")]));
    assert_eq!(mac.seen.badge(), 2);

    // What nobody needs to be told.
    let one = |f: &dyn Fn(&mut ThreadRow, &mut MessageRow)| {
        let mut m = mail(&work, bea(), "Not this one", 0);
        f(&mut m.0, &mut m.1);
        m
    };
    for m in [
        one(&|t, _| t.place = "spam".into()), one(&|t, _| t.muted = true), one(&|t, _| t.seen_at = t.last_at), one(&|_, m| m.direction = "out".into()), one(&|_, m| m.trashed = true), one(&|_, m| m.at = work.created_at - 1),
        mail(&quiet, bea(), "Quiet", 0), mail(&few, person("Stranger", "s@else.example"), "Never written to", 0),
    ] {
        hub.arrives(&m).await;
    }
    // The user has written to Bea, with another account and in other letters.
    let mut sent = mail(&work, person("", "work@me.example"), "Hi", 30);
    (sent.0.place, sent.1.direction, sent.1.cc) = ("archive".into(), "out".into(), Json(vec![person("", "BEA@else.example")]));
    hub.arrives(&sent).await;
    let mut odd = mail(&few, person("Bea", "Bea@else.example"), "", 0);
    odd.1.verified = "fail".into();
    hub.arrives(&odd).await;
    mac.sync().await;
    eventually("a note", || !mac.seen.notes.lock().unwrap().is_empty()).await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(mac.seen.take_notes(), told(&[("Bea@else.example", "Without a subject\nHello")]), "not the name, as it is probably somebody else");

    // Many are told in one.
    for (n, name) in ["Bea", "Bea", "Carl", "Dana"].into_iter().enumerate() {
        hub.arrives(&mail(&work, person(name, &format!("{name}@else.example")), &format!("Mail {n}"), 0)).await;
    }
    mac.sync().await;
    eventually("a note", || !mac.seen.notes.lock().unwrap().is_empty()).await;
    let all = mac.seen.take_notes();
    assert_eq!((all.len(), &*all[0].0), (1, "4 new mails"), "{all:?}");
    assert!(["Bea", "Carl", "Dana"].iter().all(|n| all[0].1.matches(n).count() == 1), "{all:?}");

    // On the screen, the screens show it.
    mac.app.set_in_front(true);
    let before = mac.seen.badge();
    hub.arrives(&mail(&work, bea(), "While looking", 0)).await;
    mac.sync().await;
    eventually("the number", || mac.seen.badge() == before + 1).await;
    assert_eq!(mac.seen.take_notes(), []);
}

/// Without a network, the app looks at an empty copy first. What then arrives is not new.
#[tokio::test(flavor = "multi_thread")]
async fn the_first_download_is_no_news() {
    let hub = Hub::start(&[]).await;
    let a = account(hub.user(), "a@me.example", "all");
    hub.put(&a).await;
    hub.arrives(&mail(&a, person("Bea", "bea@else.example"), "There already", 1)).await;
    let mac = Mac::start(&hub).await;
    hub.net.set(false);
    let mac = mac.without_its_copy().await;
    tokio::time::sleep(Duration::from_secs(3)).await;
    hub.net.set(true);
    mac.sync().await;
    eventually("the number", || mac.seen.badge() == 1).await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    assert_eq!(mac.seen.take_notes(), []);
}

/// As the inbox of the screens counts it.
#[tokio::test(flavor = "multi_thread")]
async fn the_number_at_the_icon() {
    let hub = Hub::start(&[]).await;
    let a = account(hub.user(), "a@me.example", "all");
    hub.put(&a).await;
    let some = |place: &str, snoozed: Option<i64>| {
        let mut m = mail(&a, person("Bea", "bea@else.example"), "x", 1);
        (m.0.place, m.0.snoozed_until) = (place.into(), snoozed);
        m
    };
    for m in [some("inbox", None), some("archive", None), some("spam", None), some("inbox", Some(now() + 60 * MINUTE))] {
        hub.arrives(&m).await;
    }
    let mac = Mac::start(&hub).await;
    eventually("one", || mac.seen.badge() == 1).await;
    // These come back in a moment, also without the server. Spam does not.
    let soon = now() + 6_000;
    hub.arrives(&some("archive", Some(soon))).await;
    hub.arrives(&some("spam", Some(soon))).await;
    mac.sync().await;
    // Otherwise the server says it first.
    hub.net.set(false);
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert_eq!(mac.seen.badge(), 1);
    eventually("more", || mac.seen.badge() != 1).await;
    assert_eq!(mac.seen.badge(), 2);
    hub.net.set(true);
    // Read on another device.
    hub.sql("UPDATE engage__thread SET seen_at = last_at".into(), vec![]).await;
    mac.sync().await;
    eventually("none", || mac.seen.badge() == 0).await;
}

#[tokio::test(flavor = "multi_thread")]
async fn events_that_begin_soon() {
    let hub = Hub::start(&[]).await;
    let mac = Mac::start(&hub).await;
    // The first look, which tells nothing.
    tokio::time::sleep(Duration::from_secs(3)).await;
    let calendar = Id::<CalendarRow>::new();
    hub.put(&serde_json::from_value::<CalendarRow>(serde_json::json!({
        "id": calendar, "owner_id": hub.user(), "account_id": null, "name": "Mine", "color": "#4f63ad", "time_zone": "UTC", "for_everybody": false, "read_only": false, "from_link": false, "checked_at": null, "problem": null
    })).unwrap()).await;
    hub.put(&serde_json::from_value::<CalendarMemberRow>(serde_json::json!({ "calendar_id": calendar, "user_id": hub.user(), "color": null, "shown": true, "reminders": [10] })).unwrap()).await;
    let starts_at = now() + 10 * MINUTE + 4_000;
    hub.put(&serde_json::from_value::<EventRow>(serde_json::json!({
        "id": Id::<EventRow>::new(), "calendar_id": calendar, "uid": "x", "title": "Stand-up", "description": "", "location": "Room 5", "link": null, "all_day": false, "starts_at": starts_at, "ends_at": starts_at + 30 * MINUTE,
        "time_zone": "UTC", "repeats": null, "skipped": [], "over_at": starts_at + 30 * MINUTE, "series_id": null, "instead_of": null, "state": "confirmed", "busy": true, "organizer": null, "guests": [], "reminders": null, "edited_at": 0
    })).unwrap()).await;
    mac.sync().await;
    eventually("the reminder", || !mac.seen.notes.lock().unwrap().is_empty()).await;
    // Only once.
    tokio::time::sleep(Duration::from_secs(25)).await;
    let all = mac.seen.take_notes();
    assert!(all.len() == 1 && all[0].0 == "Stand-up" && all[0].1.ends_with("\nRoom 5"), "{all:?}");
}
