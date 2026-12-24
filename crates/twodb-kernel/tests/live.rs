//! What apps are told while they are open.
use std::{sync::atomic::{AtomicU32, Ordering::SeqCst}, time::Duration};
use twodb_kernel::Kernel;
use twodb_sdk::{Pieces, Scope, prelude::*};
use twodb_sdk_test::{TestKernel, user};

mod chat_api {
    use twodb_contract::prelude::*;
    contract!("chat", methods = [Hear, Write, Hint, Who], tables = [LineRow]);
    /// Waits `slow` milliseconds after each.
    #[method("chat.hear", stream)]
    pub struct Hear {
        pub slow: u64,
    }
    impl Streams for Hear {
        type Item = String;
        type Error = Error;
    }
    /// `how`: saves, "fail" after telling, "late" after a while.
    #[method("chat.write")]
    pub struct Write {
        pub to: Vec<UserId>,
        pub text: String,
        pub how: String,
    }
    impl Returns for Write {
        type Output = ();
        type Error = Error;
    }
    #[method("chat.hint")]
    pub struct Hint {
        pub to: Vec<UserId>,
        pub text: String,
        pub times: u32,
    }
    impl Returns for Hint {
        type Output = ();
        type Error = Error;
    }
    #[method("chat.who")]
    pub struct Who;
    impl Returns for Who {
        type Output = Vec<UserId>;
        type Error = Error;
    }
    #[table(sync, visible = "workspace")]
    pub struct LineRow {
        pub id: Id<LineRow>,
        pub text: String,
    }
}
mod other_api {
    use twodb_contract::prelude::*;
    contract!("other", methods = [Shout]);
    #[method("other.shout")]
    pub struct Shout {
        pub to: Vec<UserId>,
    }
    impl Returns for Shout {
        type Output = ();
        type Error = Error;
    }
}
use chat_api::*;
use other_api::*;

twodb_sdk::plugin!(Chat, inline = "id = 'chat'\nversion = '0.1.0'\ncapabilities = ['db', 'realtime']\nscope.spaces = 'none'");
twodb_sdk::plugin!(Other, inline = "id = 'other'\nversion = '0.1.0'\ncapabilities = ['realtime']\nscope.spaces = 'none'");

impl Plugin for Chat {
    fn register(r: &mut Registrar<Self>) {
        r.stream(hear);
        r.method(write);
        r.method(hint);
        r.method(async |cx: Cx<Chat>, _: Who| Ok::<_, Error>(cx.listening().into_iter().collect()));
        r.check(|_: &Tx<Chat>, c: &Change<LineRow>| if c.new.as_ref().is_some_and(|l| l.text == "no") { Err(Error::new("chat.no", "No.")) } else { Ok(()) });
        r.on_change(|tx: &Tx<Chat>, c: &Change<LineRow>| -> Result<()> {
            let Some(l) = &c.new else { return Ok(()) };
            let all: Vec<_> = tx.members()?.into_iter().map(|m| m.user).collect();
            tx.tell(all, format!("row {}", l.text));
            if l.text == "crash" { Err(Error::internal("on purpose")) } else { Ok(()) }
        });
    }
}
impl Plugin for Other {
    fn register(r: &mut Registrar<Self>) {
        r.method(async |cx: Cx<Other>, s: Shout| {
            cx.tell(s.to, "from another plugin".to_string());
            Ok::<_, Error>(())
        });
    }
}
async fn hear(cx: Cx<Chat>, h: Hear, mut out: Out<String>) -> Result<()> {
    let mut all = cx.listen::<String>()?;
    out.send("listening".into()).await?;
    loop {
        let text = match all.next().await {
            Heard::News(text) => text,
            Heard::Missed => "missed".into(),
        };
        out.send(text).await?;
        tokio::time::sleep(Duration::from_millis(h.slow)).await;
    }
}
static SAVED: AtomicU32 = AtomicU32::new(0);
async fn write(cx: Cx<Chat>, w: Write) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            tx.tell(w.to, w.text.clone());
            tx.tell([Id::new()], 5u32); // another type, for nobody
            match &*w.how {
                "fail" => return Err(Error::new("chat.fail", "On purpose.")),
                "crash" => panic!("on purpose"),
                "late" => std::thread::sleep(Duration::from_millis(300)),
                _ => {}
            }
            SAVED.fetch_add(1, SeqCst);
            Ok(())
        })
        .await
}
async fn hint(cx: Cx<Chat>, h: Hint) -> Result<()> {
    cx.tell(h.to.clone(), 7u32); // a type that nobody listens to
    for i in 0..h.times {
        cx.tell(h.to.clone(), if h.times > 1 { format!("{i}") } else { h.text.clone() });
    }
    Ok(())
}

fn scope(t: &TestKernel, who: &str) -> Scope {
    Scope { workspace: t.workspace().id(), user: Some(user(who)), spaces: vec![], trace: Id::new() }
}
async fn ear(k: &Kernel, scope: Scope, slow: u64) -> Pieces<Hear> {
    let mut p = k.stream_inside(scope, Hear { slow }).await.unwrap();
    assert_eq!(next(&mut p).await, "listening");
    p
}
async fn next(p: &mut Pieces<Hear>) -> String {
    tokio::time::timeout(Duration::from_secs(5), p.next()).await.expect("nothing was heard").expect("it ended").unwrap()
}
async fn silent(p: &mut Pieces<Hear>) {
    let heard = tokio::time::timeout(Duration::from_millis(50), p.next()).await;
    assert!(heard.is_err(), "heard {:?}", heard.unwrap().map(|r| r.unwrap()));
}
async fn start() -> TestKernel {
    let t = TestKernel::start(|k| k.plugin::<Chat>().plugin::<Other>()).await;
    for name in ["asha", "ben"] {
        t.device::<chat_api::Contract>(name).await;
    }
    t
}
fn write_to(to: &[&str], text: &str, how: &str) -> Write {
    Write { to: to.iter().map(|n| user(n)).collect(), text: text.into(), how: how.into() }
}

#[tokio::test]
async fn only_those_it_is_for() {
    let t = start().await;
    let k = t.kernel();
    let (mut asha, mut again, mut ben) = (ear(k, scope(&t, "asha"), 0).await, ear(k, scope(&t, "asha"), 0).await, ear(k, scope(&t, "ben"), 0).await);
    t.as_user("ben").inside().call(write_to(&["asha"], "hi", "")).await.unwrap();
    assert_eq!((next(&mut asha).await, next(&mut again).await), ("hi".into(), "hi".into()));
    silent(&mut ben).await;
    t.as_user("ben").inside().call(Hint { to: vec![user("ben"), user("nobody")], text: "typing".into(), times: 1 }).await.unwrap();
    assert_eq!(next(&mut ben).await, "typing");
    silent(&mut asha).await;
    // Another plugin has its own listeners.
    t.as_user("ben").inside().call(Shout { to: vec![user("asha"), user("ben")] }).await.unwrap();
    silent(&mut asha).await;
    silent(&mut ben).await;
}

#[tokio::test]
async fn another_workspace_hears_nothing() {
    let t = start().await;
    let other = t.kernel().workspaces().create("Other", user("asha")).await.unwrap();
    let elsewhere = Scope { workspace: other.id(), ..scope(&t, "asha") };
    let (mut here, mut there) = (ear(t.kernel(), scope(&t, "asha"), 0).await, ear(t.kernel(), elsewhere.clone(), 0).await);
    t.kernel().call_inside(elsewhere.clone(), write_to(&["asha"], "there", "")).await.unwrap();
    t.kernel().call_inside(elsewhere, Hint { to: vec![user("asha")], text: "there too".into(), times: 1 }).await.unwrap();
    assert_eq!((next(&mut there).await, next(&mut there).await), ("there".into(), "there too".into()));
    silent(&mut here).await;
}

#[tokio::test]
async fn only_what_was_saved() {
    let t = start().await;
    let mut asha = ear(t.kernel(), scope(&t, "asha"), 0).await;
    for how in ["fail", "crash"] {
        t.as_user("ben").inside().call(write_to(&["asha"], "undone", how)).await.unwrap_err();
    }
    silent(&mut asha).await;
    // Saved although nobody waits for it any more, so it is told too.
    let before = SAVED.load(SeqCst);
    let call = t.as_user("ben").inside();
    assert!(tokio::time::timeout(Duration::from_millis(50), call.call(write_to(&["asha"], "late", "late"))).await.is_err());
    assert_eq!(next(&mut asha).await, "late");
    assert!(SAVED.load(SeqCst) > before);
}

#[tokio::test]
async fn an_app_that_was_offline() {
    let t = start().await;
    let mut asha = ear(t.kernel(), scope(&t, "asha"), 0).await;
    let mut ben = t.device::<chat_api::Contract>("ben").await;
    ben.sync().await;
    silent(&mut asha).await;
    let line = |text: &str| LineRow { id: Id::new(), text: text.into() };
    ben.insert(&line("one"), &[]);
    ben.insert(&line("no"), &[]);
    ben.insert(&line("two"), &[]);
    assert_eq!(ben.sync().await.refused.len(), 1);
    assert_eq!((next(&mut asha).await, next(&mut asha).await), ("row one".into(), "row two".into()));
    silent(&mut asha).await;
    // An error of the plugin undoes all of it, and the tables of the plugin wait.
    ben.insert(&line("three"), &[]);
    ben.insert(&line("crash"), &[]);
    ben.sync().await;
    silent(&mut asha).await;
}

#[tokio::test]
async fn a_slow_listener() {
    let t = start().await;
    let mut asha = ear(t.kernel(), scope(&t, "asha"), 0).await;
    let mut ben = ear(t.kernel(), scope(&t, "ben"), 0).await;
    let to = vec![user("asha"), user("ben")];
    // Nobody reads meanwhile. The one who tells never waits.
    let call = t.as_user("ben").inside();
    tokio::time::timeout(Duration::from_secs(5), call.call(Hint { to, text: String::new(), times: 1000 })).await.expect("it waited").unwrap();
    for ear in [&mut asha, &mut ben] {
        let mut heard = vec![];
        // 256 fit. The first one was the number that nobody listens to.
        for _ in 0..256 {
            heard.push(next(ear).await);
        }
        assert_eq!(heard.iter().filter(|h| *h == "missed").count(), 1, "told once that something is missing");
        let numbers: Vec<u32> = heard.iter().filter_map(|h| h.parse().ok()).collect();
        assert_eq!(numbers, (0..255).collect::<Vec<_>>());
        silent(ear).await;
    }
    // It goes on as usual.
    t.as_user("ben").inside().call(write_to(&["asha"], "after", "")).await.unwrap();
    assert_eq!(next(&mut asha).await, "after");
}

#[tokio::test]
async fn who_listens() {
    let t = start().await;
    let who = async || t.as_user("asha").inside().call(Who).await.unwrap();
    assert_eq!(who().await, []);
    let first = ear(t.kernel(), scope(&t, "asha"), 0).await;
    let second = ear(t.kernel(), scope(&t, "asha"), 0).await;
    assert_eq!(who().await, [user("asha")]);
    drop(first);
    assert_eq!(who().await, [user("asha")]);
    drop(second);
    assert_eq!(who().await, []);
    // Without a user there is nobody to tell.
    let nobody = Scope { user: None, ..scope(&t, "asha") };
    assert!(t.kernel().stream_inside(nobody, Hear { slow: 0 }).await.unwrap().next().await.unwrap().is_err());
}
