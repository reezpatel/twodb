//! Random edits without a network. A device alone loses nothing; several of them end up equal.
use crate::{common::*, same::{Dice, Known}};
use serde_json::Value as Json;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use tacktick_api::*;
use twodb_client::ScreenQuery;
use twodb_contract::{ContractInfo, prelude::*};

type Tables = BTreeMap<String, BTreeMap<String, Json>>;
/// Everything on a device, by the table and the id of the row.
fn everything(d: &Device) -> Tables {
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
}

/// What the server adds or changes by itself.
fn by_the_server(all: &Tables, table: &str, before: &Json, after: &Json) -> Json {
    let text = |c: &str| before[c].as_str().unwrap_or_default().to_string();
    let mut b = before.clone();
    let mut take = |c: &str| b[c] = after[c].clone();
    match table {
        "ticket" => {
            for c in ["number", "closed_at"] { take(c) }
            // A clock that is a little behind or ahead, and closing several at once.
            take("edited_at");
            // Done, and the next one is there.
            if after["repeats"].is_null() { take("repeats") }
            // What was deleted here is only hidden, and the server takes it off.
            if !all["ticket_type"].contains_key(&format!("{}/{}", text("board_id"), text("type_id"))) { b["type_id"] = Json::Null }
            if !all["ticket"].contains_key(&text("parent_id")) { b["parent_id"] = Json::Null }
        }
        "preference" if !all["board"].contains_key(&text("default_board")) => b["default_board"] = Json::Null,
        "board" => take("prefix"),
        _ => {}
    }
    b
}
/// The rows of a device must look like before it was sent.
fn nothing_changed(seed: u64, before: &Tables, after: &Tables) {
    for (table, rows) in before {
        if ["activity", "notice"].contains(&&**table) { continue }
        let new = &after[table];
        for (id, row) in rows {
            // The same for options, and for tickets of a board.
            let option = row["value"]["option"].as_str().or(row["value"]["Choice"]["option"].as_str());
            if table == "ticket_field" && option.is_some_and(|o| !before["field_option"].keys().any(|k| k.ends_with(o))) { continue }
            let ticket = if table == "ticket" { Some(row) } else { row["ticket_id"].as_str().and_then(|t| before["ticket"].get(t)) };
            if ticket.is_some_and(|t| !before["board"].contains_key(t["board_id"].as_str().unwrap())) { continue }
            let Some(now) = new.get(id) else { panic!("seed {seed}: {table} {id} is gone: {row}") };
            assert_eq!(&by_the_server(before, table, row, now), now, "seed {seed}: {table} {id}");
        }
        for (id, row) in new.iter().filter(|(id, _)| !rows.contains_key(*id)) {
            // Who made or got a ticket watches it, and tickets that repeat have a next one.
            let next = |t: &str| before["ticket"].keys().any(|old| Id::<TicketRow>::derived("tacktick.repeat", old).to_string() == t);
            let of_next = |c: &str| row[c].as_str().is_some_and(next);
            assert!(table == "ticket_watcher" || table == "ticket" && next(id) || of_next("ticket_id"), "seed {seed}: {table} {id} came back or is new: {row}");
        }
    }
}

async fn alone(seed: u64) -> (usize, usize) {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let (home, work) = (s.space("Home").await, s.space("Work").await);
    s.board(home, "AA").await;
    s.board(work, "BB").await;
    let people = [s.asha.clone(), ben];
    let d = Device::new(&s, &people[0]).await;
    let mut dice = Dice(seed * 104_729 + 11);
    let (mut done, mut refused) = (0, 0);
    for round in 0..5 {
        s.net.set(Mode::Off);
        for n in 0..60 {
            let known = Known::of(&d, &people);
            let name = format!("{seed}/{round}/{n}");
            let (method, params) = if n < 12 { known.plain(&mut dice, &name) } else { known.edit(&mut dice, &name) };
            let r = d.call_json_in(method, params.clone(), &[*dice.one(&[home, work])]).await;
            if std::env::var("SHOW").is_ok() { println!("E {name} {method} {params} -> {}", r.as_ref().map_or_else(|e| e.code.to_string(), |_| "ok".into())) }
            match r {
                Ok(_) => done += 1,
                Err(e) => {
                    assert!(e.code.starts_with("tacktick.") || e.code == "invalid_params" || e.code == "server.unreachable", "seed {seed}: {method} {params}: {e:?}");
                    refused += 1;
                }
            }
        }
        let before = everything(&d);
        s.net.set(Mode::Works);
        d.sync().await;
        assert_eq!(d.refused().unwrap(), [], "seed {seed}, round {round}");
        nothing_changed(seed, &before, &everything(&d));
        sync_all(&s, &[&d]).await;
        nothing_changed(seed, &before, &everything(&d));
        for b in Known::of(&d, &people).boards.into_iter().filter(|b| b.archived) {
            s.web(&people[0], &[home], SaveBoard { board: BoardRow { archived: false, ..b } }).await.unwrap();
        }
        d.sync().await;
    }
    // A new device gets the same from the server.
    let other = Device::new(&s, &people[0]).await;
    assert_eq!(everything(&d), everything(&other), "seed {seed}");
    (done, refused)
}

async fn together(seed: u64) -> (usize, usize) {
    let s = start().await;
    let ben = s.member("Ben Cho").await;
    let (home, work) = (s.space("Home").await, s.space("Work").await);
    s.board(home, "AA").await;
    s.board(work, "BB").await;
    let people = [s.asha.clone(), ben];
    let mut devices = vec![];
    for p in [0, 0, 1] { devices.push(Device::new(&s, &people[p]).await); }
    let mut dice = Dice(seed * 15_485_863 + 5);
    // By table and id: what was made on which device, and what somebody deleted.
    let (mut made, mut gone, mut parents) = (BTreeMap::new(), HashSet::new(), BTreeMap::new());
    let (mut done, mut told) = (0, 0);
    for round in 0..5 {
        for n in 0..60 {
            let i = dice.roll(devices.len());
            let d = &devices[i];
            s.net.set(match dice.roll(12) { 0 => Mode::Works, 1 => Mode::NoReply, _ => Mode::Off });
            // As the app does it by itself. Without a reply, the server has the edits, and the device does not know it.
            if dice.roll(6) == 0 { let _ = d.workspace().sync_now().await; }
            let known = Known::of(d, &people);
            let name = format!("{seed}/{round}/{n}");
            let (method, params) = if n < 12 { known.plain(&mut dice, &name) } else { known.edit(&mut dice, &name) };
            let ids = |d: &Device| -> BTreeSet<(String, String)> {
                everything(d).into_iter().filter(|(t, _)| ["ticket", "comment", "board", "habit"].contains(&&**t)).flat_map(|(t, r)| r.into_keys().map(move |id| (t.clone(), id))).collect()
            };
            let before = ids(d);
            let r = d.call_json_in(method, params.clone(), &[*dice.one(&[home, work])]).await;
            if std::env::var("SHOW").is_ok() { println!("E {name} dev{i} {method} {params} -> {}", r.as_ref().map_or_else(|e| e.code.to_string(), |_| "ok".into())) }
            if r.is_ok() { done += 1 }
            let after = ids(d);
            let now = everything(d);
            for x in after.difference(&before) {
                made.entry(x.clone()).or_insert(i);
                parents.insert(x.clone(), now[&x.0][&x.1].clone());
            }
            // With a network, some of it may have been deleted by others, which is in the list already, or refused.
            let refused: HashSet<_> = d.refused().unwrap().into_iter().map(|r| (r.what, r.at.key.join("/"))).collect();
            gone.extend(before.difference(&after).filter(|x| !refused.contains(x)).cloned());
        }
        s.net.set(Mode::Works);
        sync_all(&s, &devices.iter().collect::<Vec<_>>()).await;
        let all: Vec<_> = devices.iter().map(everything).collect();
        assert_eq!(all[0], all[1], "seed {seed}, round {round}");
        for (table, rows) in &all[0] {
            if ["notice", "habit", "habit_check", "preference"].contains(&&**table) { continue }
            assert_eq!(rows, &all[2][table], "seed {seed}, round {round}");
        }
        let refused: Vec<_> = devices.iter().map(|d| d.refused().unwrap()).collect();
        told = refused.iter().map(Vec::len).sum();
        for ((table, id), device) in &made {
            if gone.contains(&(table.clone(), id.clone())) || all[*device][table].contains_key(id) { continue }
            let row = refused[*device].iter().find(|r| &r.what == table && &r.at.key.join("/") == id);
            // It went with its board or ticket.
            let above = |r: &Json| [("board_id", "board"), ("ticket_id", "ticket")].iter().find_map(|(c, t)| Some((t.to_string(), r[*c].as_str()?.to_string())));
            match row {
                Some(r) => assert!(r.row.is_some(), "seed {seed}: what was in {table} {id} is lost"),
                None => {
                    let mut up = parents.get(&(table.clone(), id.clone())).and_then(above);
                    while up.as_ref().is_some_and(|u| !gone.contains(u)) { up = up.and_then(|u| parents.get(&u).and_then(above)) }
                    assert!(up.is_some(), "seed {seed}, round {round}: {table} {id} is lost without a message on {device}: {:?}, refused {:?}", parents.get(&(table.clone(), id.clone())), refused[*device]);
                }
            }
        }
        for b in Known::of(&devices[0], &people).boards.into_iter().filter(|b| b.archived) {
            let _ = s.web(&people[0], &[home], SaveBoard { board: BoardRow { archived: false, ..b } }).await;
        }
        for d in &devices { d.sync().await }
    }
    (done, told)
}

fn rounds(default: u64) -> std::ops::Range<u64> {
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
