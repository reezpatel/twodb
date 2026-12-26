//! Random edits without a network. A device alone loses nothing; several of them end up equal.
use crate::{common::*, same::{Dice, Known}};
use cord_api::*;
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet};
use twodb_client::ScreenQuery;
use twodb_contract::ContractInfo;

type Tables = BTreeMap<String, BTreeMap<String, Json>>;
/// Everything on a device, by the table and the id of the row.
pub fn everything(d: &Device) -> Tables {
    let read = |t: twodb_contract::TableInfo| {
        let q = ScreenQuery { table: t.full_name(), all_spaces: true, ..Default::default() };
        let id = |r: &Json| t.id_columns().map(|c| r[c].as_str().unwrap().to_string()).collect::<Vec<_>>().join("/");
        (t.name.to_string(), d.workspace().screen_rows(&q).unwrap().into_iter().map(|r| (id(&r), r)).collect())
    };
    Contract::TABLES.iter().map(|t| t()).filter(|t| t.sync).map(read).collect()
}
async fn sync_all(s: &Running, devices: &[Device]) {
    for _ in 0..5 {
        for d in devices { d.sync().await }
        s.work().await;
        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
    }
}
async fn later(s: &Running) {
    s.sql("UPDATE cord__message SET sent_at = sent_at - 300000; UPDATE cord__reaction SET at = at - 300000;".into()).await;
}

/// The rows of a device must look like before it was sent, but for what the server adds.
fn nothing_changed(about: &str, before: &Tables, after: &Tables) {
    let deleted = |id: &str| before["message"].get(id).is_none_or(|m| !m["deleted_at"].is_null());
    for (table, rows) in before {
        // It counts by itself what has arrived.
        if table == "receipt" { continue }
        for (id, row) in rows {
            let of = row["message_id"].as_str();
            if table != "my_thread" && of.is_some_and(deleted) { continue }
            let mut old = row.clone();
            let Some(new) = after[table].get(id) else { panic!("{about}: {table} {id} is gone: {row}") };
            match &**table {
                "message" => for c in ["number", "sent_at", "deleted_at", "edited_at"] {
                    // The server forgets when a deleted message was edited. It says so of a new one that it got before the edit.
                    let same = c == "edited_at" && (!row["deleted_at"].is_null() || row["number"].is_null()) || (old[c].is_null() && c != "number") == new[c].is_null();
                    assert!(same, "{about}: {c} of {row}");
                    old[c] = new[c].clone();
                },
                // Positions are never behind the last message, and answering follows a thread.
                "my_thread" => old["read"] = new["read"].clone(),
                // The server adds the second person of a direct chat by itself, with the time of the first.
                "member" => old["joined_at"] = new["joined_at"].clone(),
                _ => {}
            }
            assert_eq!(&old, new, "{about}: {table} {id}");
        }
        for (id, row) in after[table].iter().filter(|(id, _)| !rows.contains_key(*id)) {
            let notice = table == "message" && row["kind"] == "notice";
            assert!(notice || ["my_chat", "my_thread"].contains(&&**table), "{about}: {table} {id} came back or is new: {row}");
        }
    }
}

async fn alone(seed: u64) -> (usize, usize) {
    let s = start().await;
    let people = s.people(&["Ben Cho", "Cleo Diaz"]).await;
    let g = s.group(&people[0], &[&people[1], &people[2]]).await;
    let other = s.group(&people[1], &[&people[0]]).await;
    for (p, c) in [(1, g), (2, g), (1, other)] { for n in 0..4 { s.say(&people[p], c, &format!("hello {n}")).await; } }
    later(&s).await;
    let d = Device::new(&s, &people[0]).await;
    let mut dice = Dice(seed * 104_729 + 11);
    let (mut done, mut refused) = (0, 0);
    for round in 0..4 {
        s.net.set(Mode::Off);
        for n in 0..70 {
            let known = Known::of(&d, &people);
            let name = format!("{seed}/{round}/{n}");
            let (method, params) = known.edit(&mut dice, &name);
            let r = d.call_json(method, params.clone()).await;
            if std::env::var("SHOW").is_ok() { println!("E {name} {method} {params} -> {}", r.as_ref().map_or_else(|e| e.code.to_string(), |_| "ok".into())) }
            match r {
                Ok(_) => done += 1,
                Err(e) => {
                    assert!(e.code.starts_with("cord.") || e.code == "server.unreachable", "seed {seed}: {method} {params}: {e:?}");
                    refused += 1;
                }
            }
        }
        let before = everything(&d);
        s.net.set(Mode::Works);
        d.sync().await;
        let about = format!("seed {seed}, round {round}");
        assert_eq!(d.refused().unwrap(), [], "{about}");
        assert_eq!(d.workspace().refused().unwrap(), [], "{about}");
        nothing_changed(&about, &before, &everything(&d));
        sync_all(&s, std::slice::from_ref(&d)).await;
        nothing_changed(&about, &before, &everything(&d));
        later(&s).await;
        d.sync().await;
    }
    // A new device gets the same from the server.
    let other = Device::new(&s, &people[0]).await;
    sync_all(&s, std::slice::from_ref(&other)).await;
    d.sync().await;
    assert_eq!(everything(&d), everything(&other), "seed {seed}");
    (done, refused)
}

async fn together(seed: u64) -> (usize, usize) {
    let s = start().await;
    let people = s.people(&["Ben Cho", "Cleo Diaz"]).await;
    s.group(&people[0], &[&people[1]]).await;
    s.group(&people[1], &[&people[0], &people[2]]).await;
    let mut devices = vec![];
    for p in [0, 0, 1] { devices.push(Device::new(&s, &people[p]).await); }
    let mut dice = Dice(seed * 15_485_863 + 5);
    // The chat of each message, and the device it was written on.
    let mut written: BTreeMap<String, (usize, String)> = BTreeMap::new();
    let (mut done, mut told) = (0, 0);
    // Deleted there before it was sent, or a chat that somebody left or removed the writer from.
    let mut gone: BTreeSet<String> = BTreeSet::new();
    for round in 0..5 {
        for n in 0..60 {
            let i = dice.roll(devices.len());
            let d = &devices[i];
            s.net.set(match dice.roll(12) { 0 => Mode::Works, 1 => Mode::NoReply, _ => Mode::Off });
            // As the app does it by itself. Without a reply, the server has the edits, and the device does not know it.
            if dice.roll(6) == 0 { let _ = d.workspace().sync_now().await; }
            let known = Known::of(d, &people);
            let name = format!("{seed}/{round}/{n}");
            let (method, params) = known.edit(&mut dice, &name);
            let r = d.call_json(method, params.clone()).await;
            if std::env::var("SHOW").is_ok() { println!("E {name} dev{i} {method} {params} -> {}", r.as_ref().map_or_else(|e| e.code.to_string(), |_| "ok".into())) }
            let Ok(r) = r else { continue };
            done += 1;
            match method {
                "cord.message.send" => drop(written.insert(r["message"]["id"].as_str().unwrap().into(), (i, params["message"]["chat_id"].as_str().unwrap().into()))),
                "cord.message.delete" => drop(gone.insert(params["id"].as_str().unwrap().into())),
                "cord.chat.remove" => drop(gone.insert(params["chat"].as_str().unwrap().into())),
                _ => {}
            }
        }
        s.net.set(Mode::Works);
        sync_all(&s, &devices).await;
        let all: Vec<_> = devices.iter().map(everything).collect();
        let about = format!("seed {seed}, round {round}");
        assert_eq!(all[0], all[1], "{about}");
        assert!(devices.iter().all(|d| !d.workspace().state().unsent), "{about}");
        for (id, m) in &all[0]["message"] {
            // Whoever is in the same chat has the same.
            if all[2]["chat"].contains_key(m["chat_id"].as_str().unwrap()) { assert_eq!(all[2]["message"].get(id), Some(m), "{about}") }
        }
        for d in &all {
            for (table, rows) in d {
                for (id, r) in rows {
                    if let Some(c) = r["chat_id"].as_str() { assert!(d["chat"].contains_key(c), "{about}: {table} {id} is left of a chat") }
                    if table == "message" { assert!(r["number"].is_number(), "{about}: {id} has no number") }
                }
            }
        }
        let refused: Vec<_> = devices.iter().map(|d| d.refused().unwrap()).collect();
        told = refused.iter().map(Vec::len).sum();
        for (id, (device, chat)) in &written {
            if gone.contains(id) || gone.contains(chat) || all[*device]["message"].contains_key(id) { continue }
            let r = refused[*device].iter().find(|r| r.at.key[0] == *id).unwrap_or_else(|| panic!("{about}: {id} is lost without a message on {device}"));
            assert!(r.text.is_some(), "{about}: the text of {id} is lost");
        }
        later(&s).await;
        for d in &devices { d.sync().await }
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
    let (mut done, mut refused) = (0, 0);
    for seed in rounds(6) {
        let (a, b) = alone(seed).await;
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
