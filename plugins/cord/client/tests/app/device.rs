//! Notifications and drafts.
use crate::common::*;
use cord_api::*;
use cord_client::{AskNews, News};
use serde_json::json;

fn lines(n: &News) -> Vec<(&str, &str)> {
    n.lines.iter().map(|l| (&*l.name, &*l.text)).collect()
}
#[tokio::test(flavor = "multi_thread")]
async fn what_to_tell() {
    let s = start().await;
    let p = s.people(&["Ben Cho", "Cleo Ray"]).await;
    let g = s.group(&p[0], &[&p[1], &p[2]]).await;
    s.say(&p[0], g, "an old one").await;
    let d = Device::new(&s, &p[1]).await;
    d.sync().await;
    let nowhere = AskNews::default();
    assert_eq!(d.news(&nowhere).unwrap().iter().filter(|n| n.fresh).count(), 0, "nothing old is told after signing in");

    let first = s.say(&p[0], g, "**hello** Ben").await;
    s.say(&p[2], g, "me too").await;
    s.web(&p[1], write(p[1].id, g, "from the web")).await.unwrap();
    d.sync().await;
    let all = d.news(&nowhere).unwrap();
    let [n] = &all[..] else { panic!("{all:?}") };
    assert_eq!((&*n.title, n.group, n.fresh, n.silent, n.mentioned, n.open, n.thread), ("Home", true, true, false, false, true, None));
    assert_eq!(lines(n)[lines(n).len() - 2..], [("Asha Rao", "hello Ben"), ("Cleo Ray", "me too")]);
    // Told once. It stays until it is read, without a sound.
    d.call_json("cord.device.told", json!({ "chats": { g.to_string(): n.number } })).await.unwrap();
    assert!(d.news(&nowhere).unwrap().iter().all(|n| !n.fresh));
    d.told(Some([(g, 1)].into())).unwrap();
    assert!(d.news(&nowhere).unwrap().iter().all(|n| !n.fresh), "a number never goes back");
    // Whoever looks at it needs no notification. In another chat, it is needed.
    assert_eq!(d.news(&AskNews { chat: Some(g), thread: None }).unwrap(), []);
    assert_eq!(d.news(&AskNews { chat: Some(g), thread: Some(first.id) }).unwrap().len(), 1);

    // A thread that the user does not follow says nothing, one that is followed has a notification of its own.
    s.web(&p[2], reply(p[2].id, &first, "in the thread")).await.unwrap();
    d.sync().await;
    assert_eq!(d.news(&nowhere).unwrap().len(), 1);
    d.follow_thread(FollowThread { message: first.id, on: true }).await.unwrap();
    s.web(&p[2], reply(p[2].id, &first, &format!("<@{}> and here", p[1].id))).await.unwrap();
    d.sync().await;
    let all = d.news(&nowhere).unwrap();
    let t = all.iter().find(|n| n.thread == Some(first.id)).expect("the thread");
    assert!(t.fresh && t.mentioned && lines(t).last() == Some(&("Cleo Ray", "@Ben Cho and here")), "{t:?}");

    // Read here: it goes away. The one of the thread stays.
    d.mark_read(MarkRead { chat: g, thread: None, number: t.number }).await.unwrap();
    let all = d.news(&nowhere).unwrap();
    assert_eq!(all.iter().map(|n| n.thread).collect::<Vec<_>>(), [Some(first.id)]);

    // Muted, except for being named. And as little as the user wants to show.
    d.save_mine(SaveMine { mine: MyChatRow { muted_until: Some(i64::MAX / 2), mentions: true, ..mine(p[1].id, g) } }).await.unwrap();
    s.say(&p[0], g, "quiet").await;
    d.sync().await;
    assert!(d.news(&nowhere).unwrap().iter().all(|n| n.thread.is_some()));
    s.say(&p[0], g, "<@all> dinner").await;
    d.save_preference(SavePreference { preference: PreferenceRow { preview: "name".into(), ..cord_core::people::standard(p[1].id) } }).await.unwrap();
    d.sync().await;
    let all = d.news(&nowhere).unwrap();
    let n = all.iter().find(|n| n.thread.is_none()).expect("named");
    assert!(n.mentioned && !n.open && lines(n) == [("Asha Rao", "New message")], "{n:?}");
    // Quiet hours all day.
    d.save_preference(SavePreference { preference: PreferenceRow { quiet_from: Some("00:00".into()), quiet_to: Some("23:59".into()), time_zone: "UTC".into(), ..cord_core::people::standard(p[1].id) } }).await.unwrap();
    let all = d.news(&nowhere).unwrap();
    let minute = now() / 60_000 % 1440;
    assert!(minute == 1439 || all.iter().filter(|n| n.fresh).all(|n| n.silent), "{all:?}");

    // Only the last ones are lines, but the number is the newest.
    for i in 0..12 { s.say(&p[0], g, &format!("<@all> {i}")).await; }
    d.sync().await;
    let all = d.news(&nowhere).unwrap();
    let n = all.iter().find(|n| n.thread.is_none()).unwrap();
    assert_eq!((n.lines.len(), &*n.lines[7].text), (8, "@all 11"));
}

#[tokio::test(flavor = "multi_thread")]
async fn what_nobody_has_to_know() {
    let s = start().await;
    let names: Vec<String> = (0..cord_core::ALL_BY_ANYBODY).map(|n| format!("Guest {n}")).collect();
    let p = s.people(&names.iter().map(|n| &**n).collect::<Vec<_>>()).await;
    let large = s.group(&p[0], &p[1..].iter().collect::<Vec<_>>()).await;
    let small = s.group(&p[0], &[&p[1]]).await;
    let d = Device::new(&s, &p[1]).await;
    let nowhere = AskNews::default();
    d.news(&nowhere).unwrap();
    // In a large group, only an admin can name everybody.
    s.say(&p[2], large, "<@all> buy my car").await;
    d.sync().await;
    let all = d.news(&nowhere).unwrap();
    assert!(all.len() == 1 && !all[0].mentioned, "{all:?}");
    s.say(&p[0], large, "<@all> dinner").await;
    d.sync().await;
    assert!(d.news(&nowhere).unwrap()[0].mentioned);
    // What was cleared is gone, also if it was never read.
    let m = s.say(&p[0], small, "hello").await;
    d.sync().await;
    assert_eq!(d.news(&nowhere).unwrap().len(), 2);
    d.save_mine(SaveMine { mine: MyChatRow { cleared: m.number.unwrap(), ..mine(p[1].id, small) } }).await.unwrap();
    assert_eq!(d.news(&nowhere).unwrap().iter().map(|n| n.chat).collect::<Vec<_>>(), [large]);
}

#[tokio::test(flavor = "multi_thread")]
async fn drafts_stay() {
    let s = start().await;
    let p = s.people(&["Ben Cho"]).await;
    let g = s.group(&p[0], &[&p[1]]).await;
    let phone = Phone::new();
    let d = Device::on(&phone, &s, &p[0]).await;
    d.sync().await;
    let save = |place: String, text: &'static str| json!({ "place": place, "text": text });
    d.call_json("cord.device.save_draft", save(g.to_string(), "half a")).await.unwrap();
    d.call_json("cord.device.save_draft", save(format!("{g}/x"), "reply")).await.unwrap();
    assert!(!d.workspace().state().unsent, "nobody else hears of it");
    drop(d);
    let d = phone.reopen().await;
    assert_eq!(d.call_json("cord.device.drafts", json!({})).await.unwrap(), json!({ g.to_string(): "half a", format!("{g}/x"): "reply" }));
    d.call_json("cord.device.save_draft", save(g.to_string(), "  ")).await.unwrap();
    assert_eq!(d.drafts().unwrap().len(), 1);
    assert_eq!(d.call_json("cord.device.nothing", json!({})).await.unwrap_err().code, "method.unknown");
}
