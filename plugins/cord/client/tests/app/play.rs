//! Not a test: a server with people and chats, to try the Android app on an emulator. See apps/cord-android/README.md.
//!
//! `PLAY=/tmp/play cargo test -p cord-client --test app -- play --ignored --nocapture`
//! Then write lines into `/tmp/play/do`: `approve CODE`, `say CHAT TEXT`, `call PERSON METHOD JSON`, `network on|off`, `stop`.
use crate::{common::*, files::storage};
use cord_api::*;
use serde_json::json;
use std::{path::PathBuf, time::Duration};
use twodb_identity::Access;

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn play() {
    let folder = PathBuf::from(std::env::var("PLAY").expect("PLAY is a folder"));
    std::fs::create_dir_all(&folder).unwrap();
    let (_storage, s, port) = match storage().await { Some((a, s)) => { let p = a.port; (Some(a), s, p) } None => (None, start().await, 0) };
    let p = s.people(&["Ben Cho", "Cleo Diaz", "Dan Eck"]).await;
    let (asha, ben) = (&p[0], &p[1]);
    let long = s.group(asha, &[ben, &p[2]]).await;
    s.sql(format!(
        "WITH n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50000)
         INSERT INTO cord__message(id, chat_id, number, sender_id, kind, text, notice, also_in_chat, forwarded, sent_at)
         SELECT printf('%026d', i), '{long}', i + 10, CASE i % 3 WHEN 0 THEN '{}' ELSE '{}' END, 'text', 'Message ' || i || CASE i % 7 WHEN 0 THEN ' with **bold**, a [link](https://example.com) and a longer text that needs more than one line on a phone' ELSE '' END, 'null', 0, 0, {} - (50000 - i) * 600000 FROM n;
         UPDATE cord__my_chat SET read = 50010 WHERE chat_id = '{long}'", asha.id, ben.id, now() - 60_000)).await;
    let direct = s.web(ben, OpenDirect { user: asha.id }).await.unwrap().chat.id;
    for t in ["Hello Asha!", "Lunch at **one**? <@all>", "```\nlet x = 1;\n```\n- [x] done\n- [ ] open", "🎉"] { s.say(ben, direct, t).await; }
    std::fs::write(folder.join("server"), format!("{}\n{port}\n{direct}\n{long}\n", s.url)).unwrap();
    println!("{} files at {port}, direct {direct}, long {long}", s.url);
    for (n, p) in p.iter().enumerate() { println!("person {n} {}", p.id) }
    let wish = folder.join("do");
    loop {
        tokio::time::sleep(Duration::from_millis(200)).await;
        let Ok(text) = std::fs::read_to_string(&wish) else { continue };
        std::fs::remove_file(&wish).unwrap();
        for line in text.lines() {
            let mut w = line.splitn(4, ' ');
            let said = match (w.next().unwrap(), w.next(), w.next(), w.next()) {
                ("stop", ..) => return,
                ("approve", Some(code), ..) => {
                    let by: Access = s.server.identity().check_key(&asha.key()).await.unwrap();
                    format!("{:?}", s.server.identity().approve_pairing(&by, code).await.map_err(|e| e.message))
                }
                ("say", Some(chat), a, b) => format!("{:?}", s.web(ben, write(ben.id, chat.parse().unwrap(), &[a, b].into_iter().flatten().collect::<Vec<_>>().join(" "))).await.map(|m| m.message.number)),
                ("network", Some(on), ..) => { s.net.set(if on == "on" { Mode::Works } else { Mode::Off }); on.into() }
                ("call", Some(who), Some(method), params) => {
                    let who = &p[who.parse::<usize>().unwrap()];
                    format!("{:?}", s.web_json(who, method, params.map_or(json!({}), |p| serde_json::from_str(p).unwrap())).await)
                }
                _ => "?".into(),
            };
            println!("{line} -> {said}");
        }
    }
}
