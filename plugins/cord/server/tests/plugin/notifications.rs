use crate::*;
use twodb_sdk::Pieces;

async fn open(t: &T, who: &str, device: &str) -> Pieces<Live> {
    let mut p = t.k.kernel().stream_inside(t.scope(who), Live { device: device.into() }).await.unwrap();
    assert_eq!(p.next().await.unwrap().unwrap(), Happened::Still);
    p
}

#[tokio::test]
async fn who_gets_one() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let d = t.direct("asha", "ben").await;
    assert_eq!(t.sent().await, Vec::<String>::new());
    let m = t.say("asha", g, "**Hello**").await;
    assert_eq!(t.sent().await, ["ben:Message:Home|asha: Hello", "cleo:Message:Home|asha: Hello"]);
    t.say("asha", d, &format!("<@{}>", user("ben"))).await;
    assert_eq!(t.sent().await, ["ben:Mention:asha|@ben"]);
    // Muted, but mentions still come.
    t.who("ben").call(SaveMine { mine: MyChatRow { muted_until: Some(now() + DAY), ..mine(g, "ben") } }).await.unwrap();
    t.say("asha", g, "x").await;
    assert_eq!(t.sent().await, ["cleo:Message:Home|asha: x"]);
    t.say("asha", g, "<@all>").await;
    assert_eq!(t.sent().await, ["ben:Mention:Home|asha: @all", "cleo:Mention:Home|asha: @all"]);
    // Read on another device before the job ran.
    let r = t.say("asha", g, "y").await;
    t.who("cleo").call(MarkRead { chat: g, thread: None, number: r.number.unwrap() }).await.unwrap();
    assert_eq!(t.sent().await, Vec::<String>::new());
    // Deleted before the job ran.
    let r = t.say("asha", g, "y").await;
    t.who("asha").call(DeleteMessage { id: r.id }).await.unwrap();
    assert_eq!(t.sent().await, Vec::<String>::new());
    // Only for those who follow the thread.
    t.reply("cleo", &m, "in the thread").await;
    let all = { t.work().await; t.sent_rows() };
    assert_eq!(all.iter().map(|n| (name_of(n.user), n.thread)).collect::<Vec<_>>(), [("asha", Some(m.id))]);
    t.who("cleo").call(SavePreference { preference: PreferenceRow { preview: "nothing".into(), ..wants("cleo") } }).await.unwrap();
    let file = message(g, "asha", "");
    t.who("asha").call(SendMessage { attachments: vec![attachment(&file, "image/png", 1)], message: file }).await.unwrap();
    assert_eq!(t.sent().await, ["cleo:Message:Cord|New message"]);
    // Neither those who were removed nor notices.
    t.say("asha", g, "secret").await;
    t.who("asha").call(RemoveMember { chat: g, user: user("cleo") }).await.unwrap();
    assert_eq!(t.sent().await, Vec::<String>::new());
}

#[tokio::test]
async fn nobody_who_is_looking() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let top = t.say("ben", g, "top").await;
    t.sent().await;
    let look = |device: &str, chat, thread| Looking { device: device.into(), chat, thread, hidden: false };
    let ben = t.who("ben");
    let say = async |text: &str| {
        t.say("asha", g, text).await;
        let chat = t.sent().await.len();
        t.reply("asha", &top, text).await;
        (chat, t.sent().await.len())
    };
    // Without an app that is open, it does not count.
    ben.call(look("web", Some(g), None)).await.unwrap();
    assert_eq!(say("1").await, (1, 1));
    let web = open(&t, "ben", "web").await;
    let phone = open(&t, "ben", "phone").await;
    assert_eq!(say("2").await, (1, 1));
    ben.call(look("web", Some(g), None)).await.unwrap();
    assert_eq!(say("3").await, (0, 1), "the chat, but not the thread");
    ben.call(look("web", Some(g), Some(top.id))).await.unwrap();
    assert_eq!(say("4").await, (0, 0));
    let other = t.say("ben", g, "another thread").await;
    t.sent().await;
    t.reply("asha", &other, "x").await;
    assert_eq!(t.sent().await.len(), 1, "it is not the one that is open");
    // Another device looks elsewhere.
    ben.call(look("phone", Some(t.group(&["ben"]).await), None)).await.unwrap();
    assert_eq!(say("5").await, (0, 0));
    // It connects again before the old connection is gone.
    let again = open(&t, "ben", "web").await;
    drop(web);
    assert_eq!(say("6").await, (0, 0));
    ben.call(look("web", None, None)).await.unwrap();
    assert_eq!(say("7").await, (1, 1));
    ben.call(look("web", Some(g), None)).await.unwrap();
    drop(again);
    assert_eq!(say("8").await, (1, 1));
    drop(phone);
    refused(t.who("cleo").call(look("web", Some(g), None)).await, "cord.not_found");
    refused(ben.call(look("web", Some(g), Some(Id::new()))).await, "cord.not_found");
}

#[tokio::test]
async fn calls_ring() {
    let t = T::start().await;
    let d = t.direct("asha", "ben").await;
    let call = t.who("asha").call(StartCall { chat: d, video: true, device: "a".into() }).await.unwrap().call;
    // An app that is opened now rings too, but not that of the caller.
    for (who, rings) in [("ben", true), ("asha", false), ("cleo", false)] {
        let mut p = t.k.kernel().stream_inside(t.scope(who), Live { device: "x".into() }).await.unwrap();
        let mut heard = false;
        while let Ok(Some(h)) = tokio::time::timeout(Duration::from_millis(150), p.next()).await {
            heard |= h.unwrap() == Happened::Ringing { call: call.clone() };
        }
        assert_eq!(heard, rings, "{who}");
    }
    assert_eq!(t.sent().await, ["ben:Ringing:asha|Incoming video call"]);
    t.who("ben").call(AnswerCall { id: call.id, device: "b".into() }).await.unwrap();
    assert_eq!(t.sent().await, ["ben:RingingOver:|"]);
    t.who("ben").call(EndCall { id: call.id, why: "ended".into() }).await.unwrap();
    assert_eq!(t.sent().await, Vec::<String>::new());
    let call = t.who("asha").call(StartCall { chat: d, video: false, device: "a".into() }).await.unwrap().call;
    t.who("asha").call(EndCall { id: call.id, why: "ended".into() }).await.unwrap();
    // Two jobs, and both see how it is now.
    assert_eq!(t.sent().await, ["ben:MissedCall:asha|Missed call", "ben:MissedCall:asha|Missed call"]);
}
