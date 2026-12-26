//! Not a test: a server with mail and events, to try the Android app on an emulator. See apps/engage-android/README.md.
//!
//! `PLAY=/tmp/play cargo test -p engage-client --test app -- play --ignored --nocapture`
//! Then write lines into `/tmp/play/do`: `approve CODE`, `mail SUBJECT TEXT`, `fetch`, `sent`, `call METHOD JSON`, `network on|off`, `stop`.
use crate::{common::*, files::storage, made_up::world};
use engage_core::provider::Place;
use serde_json::json;
use std::{path::PathBuf, time::Duration};

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn play() {
    let folder = PathBuf::from(std::env::var("PLAY").expect("PLAY is a folder"));
    std::fs::create_dir_all(&folder).unwrap();
    let (_storage, s) = match storage().await { Some((a, s)) => (Some(a), s), None => (None, start().await) };
    let space = s.space("Home").await;
    let me = address("asha");
    world(&me, |w| {
        for i in 0..300 { w.put(Place::Inbox, now() - (300 - i) * 3_600_000, i % 3 != 0, mail(&format!("m{i}"), "Ben Cho <ben@x.com>", &me, &format!("Subject {i}"), "", &format!("Text of the mail {i}. See https://example.com"))); }
        w.put(Place::Inbox, now() - 60_000, false, with_file("file", "Cleo <cleo@x.com>", &me, "Papers", "Papers.pdf"));
        let page = "Content-Type: text/html; charset=utf-8\r\n";
        w.put(Place::Inbox, now() - 30_000, false, mail("page", "Shop <shop@x.com>", &me, "Offer", page, "<html><body style='background:#fff'><h1>Only today</h1><table width=700><tr><td>Wide<td>Table</table><img src='https://track.example/1.png'><script>document.body.innerHTML='SCRIPT RAN'</script><a href='https://example.com/x'>A link</a></body></html>"));
    });
    s.account(&s.asha, space, &me).await;
    std::fs::write(folder.join("server"), format!("{}\n{}\n", s.url, _storage.as_ref().map_or(0, |s| s.port))).unwrap();
    println!("{} files: {}", s.url, _storage.is_some());
    let wish = folder.join("do");
    loop {
        tokio::time::sleep(Duration::from_millis(200)).await;
        s.work().await;
        let Ok(text) = std::fs::read_to_string(&wish) else { continue };
        std::fs::remove_file(&wish).unwrap();
        for line in text.lines() {
            let mut w = line.splitn(3, ' ');
            let said = match (w.next().unwrap(), w.next(), w.next()) {
                ("stop", ..) => return,
                ("approve", Some(code), _) => s.approve(&s.asha, code).await,
                ("mail", Some(subject), text) => {
                    world(&me, |w| { let n = w.mails.len(); w.put(Place::Inbox, now(), false, mail(&format!("new{n}"), "Ben Cho <ben@x.com>", &me, subject, "", text.unwrap_or("Hello"))) });
                    s.fetch(&s.asha, space).await;
                    "came".into()
                }
                ("fetch", ..) => { s.fetch(&s.asha, space).await; "ok".into() }
                ("sent", ..) => world(&me, |w| w.sent.iter().map(|m| String::from_utf8_lossy(&m.bytes).into_owned()).collect::<Vec<_>>().join("\n=====\n")),
                ("network", Some(on), _) => { s.net.set(if on == "on" { Mode::Works } else { Mode::Off }); on.into() }
                ("call", Some(method), params) => format!("{:?}", s.web_json(&s.asha, &[space], method, params.map_or(json!({}), |p| serde_json::from_str(p).unwrap())).await),
                _ => "?".into(),
            };
            println!("{line} -> {said}");
        }
    }
}
