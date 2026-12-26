//! Random edits without a network. A device alone loses nothing; several of them end up equal.
use crate::{common::*, same::{Dice, Known, Scene}};
use engage_api::*;
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use twodb_client::ScreenQuery;
use twodb_contract::{ContractInfo, prelude::*};

pub type Tables = BTreeMap<String, BTreeMap<String, Json>>;
/// Everything on a device, by the table and the id of the row.
pub fn everything(d: &Device) -> Tables {
    let read = |t: twodb_contract::TableInfo| {
        let q = ScreenQuery { table: t.full_name(), all_spaces: true, ..Default::default() };
        let id = |r: &Json| t.id_columns().map(|c| r[c].as_str().unwrap().to_string()).collect::<Vec<_>>().join("/");
        (t.name.to_string(), d.workspace().screen_rows(&q).unwrap().into_iter().map(|r| (id(&r), r)).collect())
    };
    Contract::TABLES.iter().map(|t| t()).filter(|t| t.sync).map(read).collect()
}
async fn sync_all(s: &Running, devices: &[&Device]) {
    for _ in 0..3 {
        for d in devices { d.sync().await }
        s.work().await;
    }
    for d in devices { d.sync().await }
}
/// With `SHOW=1`, for finding out what went wrong.
fn show(name: &str, method: &str, params: &Json, r: &Result<Json>) {
    if std::env::var("SHOW").is_ok() { println!("E {name} {method} {params} -> {}", r.as_ref().map_or_else(|e| e.code.to_string(), |_| "ok".into())) }
}

/// What the server adds or changes by itself.
fn by_the_server(table: &str, before: &Json, after: &Json) -> Json {
    let mut b = before.clone();
    let mut take = |c: &str| b[c] = after[c].clone();
    match table {
        // The time for undoing begins there.
        "draft" if before["state"] == "queued" && before["send_at"].is_null() => take("send_at"),
        // It knows all mails of a conversation, also without those that were thrown away.
        "thread" => {
            for c in ["messages", "people", "subject", "snippet", "last_at", "last_in_at", "has_files", "has_sent"] { take(c) }
            // It came back in time.
            if before["snoozed_until"].as_i64().is_some_and(|t| t <= now()) { for c in ["snoozed_until", "place", "placed_for", "seen_at"] { take(c) } }
        }
        // It makes the days of a series again when that moves, and touches the contacts of a group that is deleted. Never an earlier time.
        "event" | "contact" if (table == "contact" || before["series_id"].is_string()) && after["edited_at"].as_i64() > before["edited_at"].as_i64() => take("edited_at"),
        _ => {}
    }
    b
}
/// One mail of several that comes back from the trash brings its conversation back, and a device leaves that to the server.
/// `back` are the mails that were taken out on the device since `then`.
fn come_back(then: &mut Tables, back: &BTreeSet<String>, now: &Tables) {
    for id in back {
        let t = then["message"][id]["thread_id"].as_str().unwrap().to_string();
        if then["message"].values().filter(|m| m["thread_id"] == *t).count() < 2 { continue }
        let new = &now["thread"][&t];
        let thread = then.get_mut("thread").unwrap().get_mut(&t).unwrap();
        // It stays there if the server never heard that the mail was in the trash.
        if thread["place"] == "trash" {
            if new["place"] == "inbox" { for c in ["place", "placed_for"] { thread[c] = new[c].clone() } }
        } else {
            // Moved afterwards. If the server hears of that first, all mails were still in the trash, and come back.
            for (id, m) in then.get_mut("message").unwrap().iter_mut().filter(|(_, m)| m["thread_id"] == *t && m["trashed"] == true) {
                if now["message"][id]["trashed"] == false { m["trashed"] = false.into() }
            }
        }
    }
}
/// The rows of a device must look like before it was sent.
fn nothing_changed(seed: &str, before: &Tables, after: &Tables) {
    for (table, rows) in before {
        let new = &after[table];
        for (id, row) in rows {
            // Hidden already, and the server has deleted them with their calendar.
            if table == "event" && !before["calendar"].contains_key(row["calendar_id"].as_str().unwrap()) { continue }
            // The same for labels.
            if table == "thread_label" && !before["label"].contains_key(row["label_id"].as_str().unwrap()) { continue }
            // Without a message left, it is hidden, and the server deletes it if it has no more either.
            if table == "sms_thread" && !before["sms"].values().any(|m| m["thread_id"] == **id) { continue }
            let Some(now) = new.get(id) else { panic!("seed {seed}: {table} {id} is gone: {row}") };
            let mut wanted = by_the_server(table, row, now);
            // Of two messages in the same millisecond, either can be the last one.
            if table == "sms_thread" && before["sms"].values().filter(|m| m["thread_id"] == **id && m["at"] == row["last_at"]).count() > 1 { wanted["snippet"] = now["snippet"].clone() }
            assert_eq!(&wanted, now, "seed {seed}: {table} {id}");
        }
        for (id, row) in new.iter().filter(|(id, _)| !rows.contains_key(*id)) {
            // Everybody has it now.
            let calendar = row["calendar_id"].as_str().and_then(|c| after["calendar"].get(c));
            if table == "calendar_member" && calendar.is_some_and(|c| c["for_everybody"] == true) { continue }
            panic!("seed {seed}: {table} {id} came back or is new: {row}");
        }
    }
}

async fn alone(seed: u64, failed_syncs: bool) -> (usize, usize) {
    let scene = Scene::new().await;
    let s = &scene.s;
    let d = Device::new(s, &scene.people[0]).await;
    let mut dice = Dice(seed * 104_729 + 11);
    let (mut done, mut refused) = (0, 0);
    for round in 0..5 {
        s.net.set(Mode::Off);
        let mut back = BTreeSet::new();
        for n in 0..60 {
            if n % 10 == 0 { scene.sms(&d, &mut dice, 2) }
            // The app tries it by itself. What it wanted to send stays together, and later edits go afterwards.
            if failed_syncs && dice.roll(9) == 0 { d.workspace().sync_now().await.unwrap_err(); if std::env::var("SHOW").is_ok() { println!("S {seed}/{round}/{n}") } }
            let known = Known::of(&d, &scene.people);
            let name = format!("{seed}/{round}/{n}");
            let (method, params) = if n < 12 { known.plain(&mut dice, &name) } else { known.edit(&mut dice, &name) };
            let r = d.call_json_in(method, params.clone(), &[*dice.one(&scene.spaces)]).await;
            show(&name, method, &params, &r);
            match r {
                Ok(_) => {
                    done += 1;
                    if method == "engage.message.trash" && params["back"] == true { back.insert(params["id"].as_str().unwrap().to_string()); }
                }
                Err(e) => {
                    assert!(e.code.starts_with("engage.") || e.code == "invalid_params" || e.code == "server.unreachable", "seed {seed}: {method} {params}: {e:?}");
                    refused += 1;
                }
            }
        }
        let mut before = everything(&d);
        s.net.set(Mode::Works);
        d.sync().await;
        assert_eq!(d.refused().unwrap(), [], "seed {seed}, round {round}");
        let place = format!("{seed}, round {round}");
        come_back(&mut before, &back, &everything(&d));
        nothing_changed(&place, &before, &everything(&d));
        sync_all(s, &[&d]).await;
        nothing_changed(&place, &before, &everything(&d));
    }
    // A new device gets the same from the server.
    let other = Device::new(s, &scene.people[0]).await;
    assert_eq!(everything(&d), everything(&other), "seed {seed}");
    (done, refused)
}

/// What a person makes, and would miss.
const MADE: [&str; 9] = ["draft", "event", "contact", "label", "calendar", "contact_group", "rule", "sms", "identity"];

async fn together(seed: u64) -> (usize, usize) {
    let mut scene = Scene::new().await;
    let mut devices = vec![];
    for p in [0, 0, 1] { devices.push(Device::new(&scene.s, &scene.people[p]).await) }
    let mut dice = Dice(seed * 15_485_863 + 5);
    // By table and id: what was made on which device, and what somebody deleted.
    let (mut made, mut gone, mut rows) = (BTreeMap::new(), HashSet::new(), BTreeMap::new());
    // Every calendar an event was ever in, on any device.
    let mut calendars = BTreeMap::<String, BTreeSet<String>>::new();
    let (mut done, mut told) = (0, 0);
    for round in 0..5 {
        for n in 0..60 {
            let i = dice.roll(devices.len());
            let d = &devices[i];
            scene.s.net.set(match dice.roll(12) { 0 => Mode::Works, 1 => Mode::NoReply, _ => Mode::Off });
            let ids = |d: &Device| -> BTreeSet<(String, String)> {
                everything(d).into_iter().filter(|(t, _)| MADE.contains(&&**t)).flat_map(|(t, r)| r.into_keys().map(move |id| (t.clone(), id))).collect()
            };
            // As the app does it by itself. Without a reply, the server has the edits, and the device does not know it.
            if dice.roll(6) == 0 { let _ = d.workspace().sync_now().await; }
            let known = Known::of(d, &scene.people);
            let name = format!("{seed}/{round}/{n}");
            let before = ids(d);
            let old = d.refused().unwrap().iter().map(|r| r.id).max().unwrap_or(0);
            if n % 10 == 0 { scene.sms(d, &mut dice, 2) }
            let (method, params) = if n < 12 { known.plain(&mut dice, &name) } else { known.edit(&mut dice, &name) };
            let r = d.call_json_in(method, params.clone(), &[*dice.one(&scene.spaces)]).await;
            show(&format!("{name} dev{i}"), method, &params, &r);
            if r.is_ok() { done += 1 }
            let after = ids(d);
            let now = everything(d);
            for x in after.difference(&before) { made.entry(x.clone()).or_insert(i); }
            // As it was last: it may be in another calendar by now.
            for x in after.iter().filter(|x| made.contains_key(*x)) { rows.insert(x.clone(), now[&x.0][&x.1].clone()); }
            for (id, e) in &now["event"] { calendars.entry(id.clone()).or_default().insert(e["calendar_id"].as_str().unwrap().into()); }
            // With a network, some of it may have been deleted by others, which is in the list already, or refused.
            let refused: HashSet<_> = d.refused().unwrap().into_iter().filter(|r| r.id > old).map(|r| (r.what, r.at.key.join("/"))).collect();
            gone.extend(before.difference(&after).filter(|x| !refused.contains(x)).cloned());
        }
        scene.mail(&mut dice, 3);
        scene.s.net.set(Mode::Works);
        for p in &scene.people { scene.s.fetch(p, scene.spaces[0]).await }
        for d in &devices { d.sync().await }
        sync_all(&scene.s, &devices.iter().collect::<Vec<_>>()).await;
        let all: Vec<_> = devices.iter().map(everything).collect();
        assert_eq!(all[0], all[1], "seed {seed}, round {round}");
        for (table, rows) in &all[0] {
            for (id, row) in rows {
                if let Some(theirs) = all[2][table].get(id) { assert_eq!(row, theirs, "seed {seed}, round {round}: {table} {id}") }
            }
        }
        let refused: Vec<_> = devices.iter().map(|d| d.refused().unwrap()).collect();
        for r in refused.iter().flatten() { assert!(!r.message.is_empty() && (r.code.starts_with("engage.") || r.code == "forbidden"), "seed {seed}: {r:?}") }
        told = refused.iter().map(Vec::len).sum();
        for ((table, id), device) in &made {
            if gone.contains(&(table.clone(), id.clone())) || all[*device][table].contains_key(id) { continue }
            let row = &rows[&(table.clone(), id.clone())];
            // It went with its calendar, account, series or conversation.
            // Somebody who shares the calendar may have moved it into one of their own.
            if table == "event" && all.iter().any(|a| a["event"].contains_key(id)) { continue }
            // Another device moved it into a calendar that somebody deleted.
            if table == "event" && calendars[id].iter().any(|c| all.iter().all(|a| !a["calendar"].contains_key(c))) { continue }
            // Somebody else ended or moved the series, and it has no such day any more.
            let series = row["series_id"].as_str().and_then(|i| all[*device]["event"].get(i)).map(|e| serde_json::from_value::<EventRow>(e.clone()).unwrap());
            if let (Some(e), Some(at)) = (series, row["instead_of"].as_i64()) {
                if !engage_core::calendar::is_in_series(&engage_core::rules::events::to_calendar(&e), at) { continue }
            }
            let with = |c: &str, t: &str| row[c].as_str().is_some_and(|up| !all[*device][t].contains_key(up));
            if with("calendar_id", "calendar") || with("series_id", "event") || with("account_id", "account") || with("thread_id", "sms_thread") { continue }
            let found = refused[*device].iter().find(|r| &r.what == table && &r.at.key.join("/") == id);
            assert!(found.is_some_and(|r| r.row.is_some()), "seed {seed}, round {round}: {table} {id} is lost without a message on {device}: {row}, refused {:?}", refused[*device]);
        }
    }
    for (i, p) in [(0, 0), (2, 1)] {
        assert_eq!(everything(&devices[i]), everything(&Device::new(&scene.s, &scene.people[p]).await), "seed {seed}: a new device gets the same");
    }
    (done, told)
}

pub fn rounds(default: u64) -> std::ops::Range<u64> {
    let read = |n: &str| std::env::var(n).ok().and_then(|r| r.parse().ok());
    let first = read("SEED").unwrap_or(0);
    first..first + read("ROUNDS").unwrap_or(default)
}
/// More rounds: `ROUNDS=100`.
#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_refused_or_undone_if_nobody_else_edits() {
    all_alone(false).await;
}
/// The app tries to sync by itself while there is no network, so what waits is sent in two parts.
#[tokio::test(flavor = "multi_thread")]
async fn nothing_is_refused_or_lost_after_failed_syncs() {
    all_alone(true).await;
}
async fn all_alone(failed_syncs: bool) {
    let (mut done, mut refused) = (0, 0);
    for seed in rounds(6) {
        let (a, b) = alone(seed, failed_syncs).await;
        (done, refused) = (done + a, refused + b);
    }
    println!("{done} edits, {refused} refused at once");
    assert!(done > refused);
}
#[tokio::test(flavor = "multi_thread")]
async fn several_devices_end_up_equal() {
    let (mut done, mut told) = (0, 0);
    for seed in rounds(6) {
        let (a, b) = together(seed).await;
        (done, told) = (done + a, told + b);
    }
    println!("{done} edits, {told} refused later");
    assert!(told > 0, "too easy");
}
