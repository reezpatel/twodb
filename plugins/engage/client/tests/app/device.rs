//! What only an app asks for: new mail for notifications, the SIMs, contacts and files, all as JSON, as Kotlin does it.
use crate::{common::*, made_up::world};
use engage_api::*;
use engage_client::FileToSend;
use engage_core::provider::Place;
use serde_json::{Value as Json, json};
use twodb_contract::prelude::*;

async fn ask(d: &Device, what: &str, params: Json) -> Json {
    d.call_json(&format!("engage.device.{what}"), params).await.unwrap_or_else(|e| panic!("{what}: {e} {:?}", e.detail))
}
fn subjects(news: &Json) -> Vec<&str> {
    news["fresh"].as_array().unwrap().iter().map(|m| m["subject"].as_str().unwrap()).collect()
}
fn ids(news: &Json) -> Json {
    json!({ "mails": news["fresh"].as_array().unwrap().iter().map(|m| m["id"].clone()).collect::<Vec<_>>() })
}

#[tokio::test(flavor = "multi_thread")]
async fn new_mail_is_told_once() {
    let s = start().await;
    let (home, work) = (s.space("Home").await, s.space("Work").await);
    let me = address("asha");
    world(&me, |w| w.put(Place::Inbox, now() - 60_000, false, mail("old", "Bob <bob@else.example>", &me, "Before the account", "", "Hi")));
    let p = Phone::new();
    let c = p.open().await;
    let d = Device { t: engage_client::Engage::new(pair(&s, &c, &s.asha).await), c, _phone: None };
    let nothing = json!({ "fresh": [], "gone": [] });
    // Nothing counts before the first download, and nothing that came with it is new.
    assert_eq!(ask(&d, "news", json!({})).await, nothing);
    let a = s.account(&s.asha, home, &me).await;
    d.sync().await;
    assert_eq!(ask(&d, "news", json!({})).await, nothing);

    let put = |id: &str, from: &str, subject: &str, more: &str| {
        world(&me, |w| w.put(Place::Inbox, now(), false, mail(id, from, &me, subject, more, "Come at noon")))
    };
    put("a", "Bob <bob@else.example>", "Lunch", "");
    put("b", "eve@else.example", "Offer", "");
    s.fetch(&s.asha, home).await;
    d.sync().await;
    // Whatever space is selected: a phone tells of everything.
    d.workspace().select_spaces(&[work]).unwrap();
    let news = ask(&d, "news", json!({})).await;
    assert_eq!(subjects(&news), ["Lunch", "Offer"]);
    assert_eq!(
        (&news["fresh"][0]["from"], &news["fresh"][0]["address"], &news["fresh"][0]["account"]),
        (&json!("Bob"), &json!("bob@else.example"), &json!(a.id))
    );
    assert_eq!(news["fresh"][1]["from"], "eve@else.example");
    assert!(news["fresh"][0]["snippet"].as_str().unwrap().contains("noon"));
    assert_eq!(ask(&d, "unread", json!({})).await, 3);
    // Until somebody was told, also if the app ends in between.
    assert_eq!(ask(&d, "news", json!({})).await, news);
    ask(&d, "told", json!({ "mails": [news["fresh"][0]["id"]] })).await;
    drop(d);
    let d = p.reopen().await;
    let left = ask(&d, "news", json!({})).await;
    assert_eq!(subjects(&left), ["Offer"]);
    ask(&d, "told", ids(&left)).await;
    let threads: Vec<_> = news["fresh"].as_array().unwrap().iter().map(|m| m["thread"].clone()).collect();
    assert_eq!(ask(&d, "news", json!({ "mail": threads })).await, nothing);

    // Read on another device: the notification can go.
    let lunch: Id<ThreadRow> = threads[0].as_str().unwrap().parse().unwrap();
    s.web(&s.asha, &[home], ChangeThreads { read: Some(true), ..change(lunch) }).await.unwrap();
    d.sync().await;
    let none: Id<ThreadRow> = Id::new();
    assert_eq!(ask(&d, "news", json!({ "mail": [threads[0], threads[1], none] })).await["gone"], json!([threads[0], none]));

    // Only from people the user wrote to.
    d.save_account(SaveAccount {
        id: a.id,
        name: None,
        color: None,
        signature: None,
        notify: Some("important".into()),
        calendars: None,
        contacts: None,
    })
    .await
    .unwrap();
    d.sync().await;
    s.sql("UPDATE engage__sender SET written = 1 WHERE address = 'bob@else.example'".into()).await;
    d.sync().await;
    put("c", "Bob <bob@else.example>", "Dinner", "");
    put("d", "eve@else.example", "Another offer", "");
    s.fetch(&s.asha, home).await;
    d.sync().await;
    let news = ask(&d, "news", json!({})).await;
    assert_eq!(subjects(&news), ["Dinner"]);
    // What was not wanted is no news either after it is switched on again.
    d.save_account(SaveAccount {
        id: a.id,
        name: None,
        color: None,
        signature: None,
        notify: Some("all".into()),
        calendars: None,
        contacts: None,
    })
    .await
    .unwrap();
    assert_eq!(subjects(&ask(&d, "news", json!({})).await), ["Dinner"]);
    // Muted meanwhile.
    let dinner: Id<ThreadRow> = news["fresh"][0]["thread"].as_str().unwrap().parse().unwrap();
    d.change_threads(ChangeThreads { muted: Some(true), ..change(dinner) }).await.unwrap();
    assert_eq!(ask(&d, "news", json!({})).await, nothing);
}

#[tokio::test(flavor = "multi_thread")]
async fn messages_as_json() {
    let s = start().await;
    let home = s.space("Home").await;
    let p = Phone::new();
    let d = Device::on(&p, &s, &s.asha).await;
    let l = line(s.asha.id, "+919800000000");
    ask(&d, "sms.line", json!({ "line": l, "space": home })).await;
    s.net.set(Mode::Off);
    let one = |at: i64, body: &str| json!({ "incoming": true, "numbers": ["+4915112345678"], "at": at, "body": body, "read": false, "failed": false });
    let at = now() - 1000;
    let taken = ask(&d, "sms.take", json!({ "line": l.id, "messages": [one(at, "Your code is 482913"), one(at + 1, "Hi")] })).await;
    assert_eq!(
        (&taken[0]["sms"]["code"], &taken[0]["place"], &taken[0]["unread"], &taken[0]["muted"]),
        (&json!("482913"), &json!("inbox"), &json!(true), &json!(false))
    );
    let thread = &taken[1]["sms"]["thread_id"];
    assert_eq!(ask(&d, "news", json!({ "sms": [thread] })).await["gone"], json!([]));
    assert_eq!(ask(&d, "sms.thread", json!({ "id": thread })).await["id"], *thread);
    assert_eq!(ask(&d, "sms.thread", json!({ "id": Id::<SmsThreadRow>::new() })).await, Json::Null);
    d.call_json("engage.sms.change", json!({ "ids": [thread], "read": true, "place": null, "starred": null, "muted": true, "add_labels": [], "remove_labels": [] }))
        .await
        .unwrap();
    assert_eq!(ask(&d, "news", json!({ "sms": [thread] })).await["gone"], json!([thread]));
    assert_eq!(ask(&d, "sms.take", json!({ "line": l.id, "messages": [one(at + 2, "Again")] })).await[0]["muted"], true);

    // Written here. The second time, it is not given again.
    let id: Id<SmsRow> = Id::new();
    let send = json!({ "id": id, "line": l.id, "numbers": ["+4915112345678"], "body": "Hello" });
    assert_eq!(ask(&d, "sms.send", send.clone()).await["state"], "sending");
    assert_eq!(ask(&d, "sms.send", send).await, Json::Null);
    // Nothing waits, so nobody asks the network.
    assert_eq!(ask(&d, "sms.waiting", json!({ "lines": [l.id] })).await, json!([]));
    drop(d);
    let d = p.reopen().await;
    assert_eq!(ask(&d, "sms.start", Json::Null).await, json!([id]));
    let state = |d: &Device| d.workspace().read(|r| r.get::<SmsRow>(&id)).unwrap().unwrap().state;
    assert_eq!(state(&d), "unsure");
    ask(&d, "sms.report", json!({ "id": id, "state": "sent" })).await;
    assert_eq!(state(&d), "sent");
    refused(d.call_json("engage.device.sms.report", json!({ "id": id, "state": "lost" })).await, "engage.invalid");
    refused(d.call_json("engage.device.sms.lost", json!({})).await, "method.not_found");

    // Written on the web. Without a network it has to wait, and that is said.
    s.net.set(Mode::Works);
    d.sync().await;
    let web: Id<SmsRow> = Id::new();
    s.web(&s.asha, &[home], SendSms { id: web, line: l.id, numbers: vec!["+4915112345678".into()], body: "From the web".into() })
        .await
        .unwrap();
    d.sync().await;
    s.net.set(Mode::Off);
    refused(d.call_json("engage.device.sms.waiting", json!({ "lines": [l.id] })).await, "server.unreachable");
    s.net.set(Mode::Works);
    assert_eq!(ask(&d, "sms.waiting", json!({ "lines": [Id::<SmsLineRow>::new()] })).await, json!([]), "a SIM of another phone");
    let got = ask(&d, "sms.waiting", json!({ "lines": [l.id] })).await;
    assert_eq!((got.as_array().unwrap().len(), &got[0]["id"], &got[0]["state"]), (1, &json!(web), &json!("sending")));
    assert_eq!(ask(&d, "sms.waiting", json!({ "lines": [l.id] })).await, json!([]), "never twice");
}

#[tokio::test(flavor = "multi_thread")]
async fn files_contacts_and_reminders_as_json() {
    let s = start().await;
    let home = s.space("Home").await;
    let me = address("asha");
    let a = s.account(&s.asha, home, &me).await;
    let d = Device::new(&s, &s.asha).await;
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("x");
    std::fs::write(&path, "content").unwrap();
    let file = || vec![FileToSend { of: String::new(), path: path.clone() }];
    let mail = d.save_draft(SaveDraft { draft: draft(s.asha.id, a.id, "bob@else.example", "x"), read_at: None }).await.unwrap();
    let row = d
        .call_json_with_files("engage.device.draft.attach", json!({ "draft": mail.id, "name": "a.txt", "kind": "text/plain" }), file())
        .await
        .unwrap();
    assert_eq!((&row["name"], &row["size"], &row["draft_id"]), (&json!("a.txt"), &json!(7), &json!(mail.id)));
    let gone = vec![FileToSend { of: String::new(), path: folder.path().join("none") }];
    refused(
        d.call_json_with_files("engage.device.draft.attach", json!({ "draft": mail.id, "name": "a.txt", "kind": "text/plain" }), gone)
            .await,
        "file.unreadable",
    );
    refused(
        d.call_json_with_files("engage.device.draft.attach", json!({ "draft": mail.id, "name": "a.txt", "kind": "text/plain" }), vec![])
            .await,
        "engage.invalid",
    );
    refused(d.call_json_with_files("engage.start", json!({}), file()).await, "engage.invalid");

    let id: Id<ContactRow> = Id::new();
    let fields = json!({ "name": "Ada", "first_name": "Ada", "last_name": "", "company": "", "job": "", "notes": "", "birthday": null, "starred": false, "values": [{ "kind": "phone", "label": "mobile", "value": "+4915112345678" }] });
    let taken = ask(&d, "contacts.take", json!({ "id": id, "fields": fields, "changed_at": 5 })).await;
    let known = json!({ "known": { id.to_string(): taken["mark"] } });
    assert_eq!(ask(&d, "contacts.changes", known.clone()).await, json!({ "changed": [], "gone": [] }));
    assert_eq!(ask(&d, "contacts.changes", json!({ "known": {} })).await["changed"][0]["fields"]["name"], "Ada");
    d.call_json_with_files("engage.device.photo", json!({ "contact": id, "kind": "image/png" }), file()).await.unwrap();
    assert_eq!(ask(&d, "contacts.changes", known.clone()).await["changed"].as_array().unwrap().len(), 1, "another picture");
    ask(&d, "contacts.deleted", json!({ "id": id })).await;
    assert_eq!(ask(&d, "contacts.changes", known).await["gone"], json!([id]));

    let c = calendar(s.asha.id, "Mine");
    d.workspace().select_spaces(&[home]).unwrap();
    d.save_calendar(SaveCalendar { calendar: c.clone() }).await.unwrap();
    d.view_calendar(ViewCalendar {
        view: CalendarMemberRow { calendar_id: c.id, user_id: s.asha.id, color: None, shown: true, reminders: Json_(vec![10]) },
    })
    .await
    .unwrap();
    d.save_event(SaveEvent { event: event(c.id, "Dentist", now() + DAY), which: Which::All, tell_guests: false }).await.unwrap();
    let next = ask(&d, "reminders", json!({ "after": now(), "count": 5, "zone": "UTC" })).await;
    assert_eq!((next.as_array().unwrap().len(), &next[0]["event"]["title"]), (1, &json!("Dentist")));
    assert_eq!(next[0]["starts_at"].as_i64().unwrap() - next[0]["at"].as_i64().unwrap(), 600_000);
}
