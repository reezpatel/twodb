use crate::*;
use twodb_sdk::Pieces;

struct Ear {
    p: Pieces<Live>,
}
impl Ear {
    async fn new(t: &T, who: &str) -> Ear {
        Ear::on(t, who, "web").await
    }
    async fn on(t: &T, who: &str, device: &str) -> Ear {
        let mut e = Ear { p: t.k.kernel().stream_inside(t.scope(who), Live { device: device.into() }).await.unwrap() };
        assert_eq!(e.next().await, Happened::Still);
        e
    }
    async fn next(&mut self) -> Happened {
        tokio::time::timeout(Duration::from_secs(10), self.p.next()).await.expect("nothing was heard").expect("it ended").unwrap()
    }
    /// Everything until nothing more comes.
    async fn all(&mut self) -> Vec<Happened> {
        let mut all = vec![];
        while let Ok(Some(h)) = tokio::time::timeout(Duration::from_millis(400), self.p.next()).await {
            all.push(h.unwrap());
        }
        all
    }
    /// The chats and messages that changed, each once.
    async fn changed(&mut self) -> Vec<(Id<ChatRow>, Option<Id<MessageRow>>)> {
        let mut all = vec![];
        for h in self.all().await {
            if let Happened::Changed { chat, message } = h && !all.contains(&(chat, message)) { all.push((chat, message)) }
        }
        all
    }
    async fn presence(&mut self) -> Vec<(&'static str, bool, bool)> {
        self.all().await.into_iter().filter_map(|h| match h { Happened::Presence { user, online, last_seen } => Some((name_of(user), online, last_seen.is_some())), _ => None }).collect()
    }
}

#[tokio::test]
async fn everything_that_changes_is_heard() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let (mut ben, mut cleo) = (Ear::new(&t, "ben").await, Ear::new(&t, "cleo").await);
    ben.all().await;
    cleo.all().await;
    let m = t.say("asha", g, "x").await;
    assert_eq!(ben.changed().await, [(g, Some(m.id))]);
    let asha = t.who("asha");
    macro_rules! hears {
        ($what:expr, $call:expr) => {
            asha.call($call).await.unwrap();
            assert_eq!(ben.changed().await, $what);
        };
    }
    hears!([(g, Some(m.id))], EditMessage { id: m.id, text: "y".into() });
    hears!([(g, Some(m.id))], React { message: m.id, emoji: "👍".into(), on: true });
    hears!([(g, Some(m.id))], React { message: m.id, emoji: "👍".into(), on: false });
    asha.call(Pin { message: m.id, on: true }).await.unwrap();
    assert!(ben.changed().await.contains(&(g, None)));
    let r = t.reply("asha", &m, "r").await;
    assert_eq!(ben.changed().await, [(g, Some(r.id)), (g, Some(m.id))]);
    let f = message(g, "asha", "");
    let a = attachment(&f, "image/png", 3);
    asha.call(SendMessage { message: f.clone(), attachments: vec![a.clone()] }).await.unwrap();
    ben.all().await;
    t.upload("asha", &a, b"abc").await;
    assert!(ben.changed().await.contains(&(g, Some(f.id))));
    let chat = t.info("asha", g).await.chat;
    asha.call(SaveChat { chat: ChatRow { about: "x".into(), ..chat } }).await.unwrap();
    assert_eq!(ben.changed().await, [(g, None)]);
    asha.call(SavePerson { about: "x".into(), picture: None }).await.unwrap();
    assert_eq!(ben.all().await, [Happened::ChangedElsewhere]);
    asha.call(MarkRead { chat: g, thread: None, number: 999 }).await.unwrap();
    assert!(matches!(&ben.all().await[..], [Happened::Receipt { receipt }] if receipt.read == receipt.delivered && receipt.read > 0 && receipt.user_id == user("asha")));
    // From an app that was offline too.
    let mut phone = t.phone("asha").await;
    let m = message(g, "asha", "offline");
    phone.insert(&m, &[]);
    phone.sync().await;
    assert_eq!(ben.changed().await, [(g, Some(m.id))]);
    // What only oneself sees, only one's own devices hear.
    ben.all().await;
    asha.call(Star { message: m.id, on: true }).await.unwrap();
    asha.call(SaveMine { mine: MyChatRow { pinned: true, ..mine(g, "asha") } }).await.unwrap();
    asha.call(FollowThread { message: m.id, on: true }).await.unwrap();
    asha.call(SavePreference { preference: wants("asha") }).await.unwrap();
    assert_eq!(ben.all().await, []);
    asha.call(MarkRead { chat: g, thread: None, number: 999 }).await.unwrap();
    assert!(matches!(ben.all().await[..], [Happened::Receipt { .. }]));
    asha.call(DeleteMessage { id: m.id }).await.unwrap();
    assert_eq!(ben.changed().await, [(g, Some(m.id))]);
    asha.call(LeaveChat { chat: g }).await.unwrap();
    assert!(ben.changed().await.contains(&(g, None)));
    // Somebody who was never there heard of none of it, but of the person.
    assert_eq!(cleo.all().await, [Happened::ChangedElsewhere]);
}

/// Whoever does not show it hears that a message arrived, but not that it was read.
#[tokio::test]
async fn receipts_that_are_not_shown() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let n = t.say("asha", g, "x").await.number.unwrap();
    let set = async |who: &str, receipts| t.who(who).call(SavePreference { preference: PreferenceRow { receipts, ..wants(who) } }).await.unwrap();
    set("cleo", false).await;
    let (mut asha, mut cleo) = (Ear::new(&t, "asha").await, Ear::new(&t, "cleo").await);
    let receipt = |all: Vec<Happened>| all.into_iter().filter_map(|h| match h { Happened::Receipt { receipt: r } => Some((name_of(r.user_id), r.delivered, r.read)), _ => None }).collect::<Vec<_>>();
    asha.all().await;
    cleo.all().await;
    t.who("ben").call(MarkRead { chat: g, thread: None, number: n }).await.unwrap();
    assert_eq!((receipt(asha.all().await), receipt(cleo.all().await)), (vec![("ben", n, n)], vec![("ben", n, 0)]));
    t.who("cleo").call(MarkRead { chat: g, thread: None, number: n }).await.unwrap();
    assert_eq!(receipt(asha.all().await), [("cleo", n, 0)]);
    set("ben", false).await;
    assert_eq!(receipt(asha.all().await), [("ben", n, 0)]);
}

#[tokio::test]
async fn ones_own_devices() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let m = t.say("ben", g, "x").await;
    let mut other = Ear::on(&t, "asha", "phone").await;
    other.all().await;
    let asha = t.who("asha");
    asha.call(Star { message: m.id, on: true }).await.unwrap();
    assert_eq!(other.changed().await, [(g, Some(m.id))]);
    asha.call(SaveMine { mine: MyChatRow { pinned: true, ..mine(g, "asha") } }).await.unwrap();
    assert_eq!(other.changed().await, [(g, None)]);
    asha.call(FollowThread { message: m.id, on: true }).await.unwrap();
    assert_eq!(other.changed().await, [(g, Some(m.id))]);
    asha.call(SavePreference { preference: wants("asha") }).await.unwrap();
    assert_eq!(other.all().await, [Happened::ChangedElsewhere]);
}

#[tokio::test]
async fn added_and_removed() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut cleo = Ear::new(&t, "cleo").await;
    cleo.all().await;
    t.who("asha").call(AddMembers { chat: g, users: vec![user("cleo")] }).await.unwrap();
    assert!(cleo.changed().await.contains(&(g, None)));
    t.who("asha").call(RemoveMember { chat: g, user: user("cleo") }).await.unwrap();
    assert_eq!(cleo.changed().await, [(g, None)]);
    t.say("asha", g, "x").await;
    t.who("asha").call(Typing { chat: g, thread: None }).await.unwrap();
    assert_eq!(cleo.all().await, []);
    t.who("asha").call(DeleteChat { chat: g }).await.unwrap();
    assert_eq!(cleo.all().await, []);
}

#[tokio::test]
async fn typing() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben", "cleo"]).await;
    let m = t.say("asha", g, "x").await;
    t.who("cleo").call(SavePreference { preference: PreferenceRow { presence: false, ..wants("cleo") } }).await.unwrap();
    let (mut asha, mut ben, mut cleo) = (Ear::new(&t, "asha").await, Ear::new(&t, "ben").await, Ear::new(&t, "cleo").await);
    for e in [&mut asha, &mut ben, &mut cleo] { e.all().await; }
    let type_it = |thread| Typing { chat: g, thread };
    for _ in 0..3 { t.who("asha").call(type_it(Some(m.id))).await.unwrap(); }
    assert_eq!(ben.all().await, [Happened::Typing { chat: g, thread: Some(m.id), user: user("asha") }]);
    assert_eq!((asha.all().await, cleo.all().await), (vec![], vec![]), "neither oneself nor who does not show it");
    t.who("cleo").call(type_it(None)).await.unwrap();
    assert_eq!(ben.all().await, []);
    tokio::time::sleep(Duration::from_secs(3)).await;
    t.who("asha").call(type_it(None)).await.unwrap();
    assert_eq!(ben.all().await.len(), 1);
    refused(t.who("dan").call(type_it(None)).await, "cord.not_found");
    refused(t.who("asha").call(type_it(Some(Id::new()))).await, "cord.not_found");
}

#[tokio::test]
async fn who_is_online() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut asha = Ear::new(&t, "asha").await;
    assert_eq!(asha.presence().await, []);
    let mut ben = Ear::new(&t, "ben").await;
    let _dan = Ear::new(&t, "dan").await;
    assert_eq!((asha.presence().await, ben.presence().await), (vec![("ben", true, false)], vec![("asha", true, false)]));
    // One of two apps closes: still online.
    let second = Ear::on(&t, "ben", "phone").await;
    drop(second);
    tokio::time::sleep(Duration::from_millis(5500)).await;
    assert_eq!(asha.presence().await, []);
    drop(ben);
    assert_eq!(asha.presence().await, [], "loading the page again is not leaving");
    tokio::time::sleep(Duration::from_millis(5500)).await;
    assert_eq!(asha.presence().await, [("ben", false, true)]);
    // Whoever does not show it is not seen and does not see.
    let hide = |who: &str, presence| SavePreference { preference: PreferenceRow { presence, ..wants(who) } };
    t.who("ben").call(hide("ben", false)).await.unwrap();
    assert_eq!(asha.presence().await, [("ben", false, false)]);
    let mut ben = Ear::new(&t, "ben").await;
    assert_eq!((asha.presence().await, ben.presence().await), (vec![], vec![]));
    t.who("ben").call(hide("ben", true)).await.unwrap();
    assert_eq!((asha.presence().await, ben.presence().await), (vec![("ben", true, false)], vec![("asha", true, false)]));
    t.who("asha").call(hide("asha", false)).await.unwrap();
    assert_eq!((asha.presence().await, ben.presence().await), (vec![("ben", false, false)], vec![("asha", false, false)]));
    t.who("asha").call(hide("asha", true)).await.unwrap();
    (asha.all().await, ben.all().await);
    // They have no chat any more.
    t.who("asha").call(RemoveMember { chat: g, user: user("ben") }).await.unwrap();
    assert_eq!((asha.presence().await, ben.presence().await), (vec![("ben", false, false)], vec![("asha", false, false)]));
}

#[tokio::test]
async fn behind_another_tab() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut asha = Ear::new(&t, "asha").await;
    let mut ben = Ear::new(&t, "ben").await;
    asha.all().await;
    let look = |hidden| Looking { device: "web".into(), chat: Some(g), thread: None, hidden };
    let tell = async |hidden| t.who("ben").call(look(hidden)).await.unwrap();
    tell(false).await;
    t.sent().await;
    t.say("asha", g, "seen").await;
    assert_eq!(t.sent().await, Vec::<String>::new());
    tell(true).await;
    t.say("asha", g, "not seen").await;
    assert_eq!(t.sent().await.len(), 1, "a notification, although the chat is open");
    tell(false).await;
    tokio::time::sleep(Duration::from_millis(5500)).await;
    assert_eq!(asha.presence().await, [], "only for a moment");
    tell(true).await;
    tokio::time::sleep(Duration::from_millis(5500)).await;
    assert_eq!(asha.presence().await, [("ben", false, true)]);
    // It still hears everything, and stays hidden if it connects again.
    ben.all().await;
    let m = t.say("asha", g, "x").await;
    assert_eq!(ben.changed().await, [(g, Some(m.id))]);
    let again = Ear::new(&t, "ben").await;
    drop(ben);
    assert_eq!(asha.presence().await, []);
    tell(false).await;
    assert_eq!(asha.presence().await, [("ben", true, false)]);
    // Closing an app that nobody saw changes nothing.
    tell(true).await;
    tokio::time::sleep(Duration::from_millis(5500)).await;
    assert_eq!(asha.presence().await, [("ben", false, true)]);
    drop(again);
    tokio::time::sleep(Duration::from_millis(5500)).await;
    assert_eq!(asha.presence().await, []);
}

#[tokio::test]
async fn too_slow() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut ben = Ear::new(&t, "ben").await;
    ben.all().await;
    let chat = t.info("asha", g).await.chat;
    for n in 0..300 { t.who("asha").call(SaveChat { chat: ChatRow { about: n.to_string(), ..chat.clone() } }).await.unwrap(); }
    let all = ben.all().await;
    assert_eq!(all.iter().filter(|h| **h == Happened::Missed).count(), 1);
    t.say("asha", g, "x").await;
    assert_eq!(ben.changed().await.len(), 1);
}

#[tokio::test]
async fn a_sign_every_30_seconds() {
    let t = T::start().await;
    let mut asha = Ear::new(&t, "asha").await;
    asha.all().await;
    assert_eq!(tokio::time::timeout(Duration::from_secs(31), asha.p.next()).await.unwrap().unwrap().unwrap(), Happened::Still);
}

#[tokio::test]
async fn a_device_has_a_name() {
    let t = T::start().await;
    for device in [String::new(), "x".repeat(101)] {
        refused(t.who("asha").stream(Live { device }).await.1, "cord.invalid");
    }
}

#[tokio::test]
async fn leaving_the_workspace_ends_it() {
    let t = T::start().await;
    let g = t.group(&["asha", "ben"]).await;
    let mut ben = Ear::new(&t, "ben").await;
    ben.all().await;
    t.k.workspace().remove_member(user("the owner"), user("ben")).await.unwrap();
    t.work().await;
    t.say("asha", g, "secret").await;
    loop {
        match tokio::time::timeout(Duration::from_secs(10), ben.p.next()).await.expect("it goes on") {
            Some(Ok(Happened::Changed { message, .. })) => assert_eq!(message, None),
            Some(Ok(_)) => {}
            Some(Err(_)) => break,
            None => panic!("it ended without an error"),
        }
    }
}
