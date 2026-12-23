//! Methods that give back many pieces.
use std::{
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering::SeqCst},
    },
    time::Duration,
};
use twodb_kernel::{OutsideCall, SignedIn};
use twodb_sdk::prelude::*;
use twodb_sdk_test::{TestKernel, user};

mod one_api {
    use twodb_contract::prelude::*;
    contract!("one", methods = [Count, Hidden, Plain]);
    /// 1 to `to`, then an error if `fail`.
    #[method("one.count", public, stream)]
    pub struct Count {
        pub to: u32,
        pub how: String,
    }
    impl Streams for Count {
        type Item = u32;
        type Error = OneError;
    }
    #[method("one.hidden", stream)]
    pub struct Hidden;
    impl Streams for Hidden {
        type Item = u32;
        type Error = Error;
    }
    #[method("one.plain", public)]
    pub struct Plain;
    impl Returns for Plain {
        type Output = ();
        type Error = Error;
    }
    #[contract_error]
    pub enum OneError {
        /// That was too much.
        TooMuch { most: u32 },
    }
}
mod two_api {
    use twodb_contract::prelude::*;
    contract!("two", methods = [Double, Some3]);
    /// Every number of the other plugin, twice as large.
    #[method("two.double", public, stream)]
    pub struct Double {
        pub how: String,
    }
    impl Streams for Double {
        type Item = u32;
        type Error = Error;
    }
    /// Takes only 3 and goes away.
    #[method("two.some", public)]
    pub struct Some3 {
        pub how: String,
    }
    impl Returns for Some3 {
        type Output = Vec<u32>;
        type Error = Error;
    }
}
use one_api::*;
use two_api::*;

twodb_sdk::plugin!(One, inline = "id = 'one'\nversion = '0.1.0'\nscope.spaces = 'none'");
impl Plugin for One {
    fn register(r: &mut Registrar<Self>) {
        r.stream(count);
        r.stream(hidden);
        r.method(plain);
    }
}
/// By `how`: pieces that were sent, and whether the method was stopped before its end.
static SENT: Mutex<Vec<(String, u32)>> = Mutex::new(vec![]);
static STOPPED: AtomicUsize = AtomicUsize::new(0);
fn sent(how: &str) -> usize {
    SENT.lock().unwrap().iter().filter(|s| s.0 == how).count()
}
async fn count(_: Cx<One>, c: Count, mut out: Out<u32>) -> Result<(), OneError> {
    struct Stop(bool);
    impl Drop for Stop {
        fn drop(&mut self) {
            STOPPED.fetch_add(self.0 as usize, SeqCst);
        }
    }
    let mut stop = Stop(c.how == "watched");
    for i in 1..=c.to {
        out.send(i).await?;
        SENT.lock().unwrap().push((c.how.clone(), i));
        if c.how == "pause" {
            tokio::time::sleep(Duration::from_secs(200)).await;
        }
    }
    stop.0 = false;
    match &*c.how {
        "fail" => Err(OneError::TooMuch { most: c.to }),
        "crash" => panic!("a secret path"),
        "silent" => Ok(std::future::pending().await),
        "after" => {
            drop(out);
            tokio::time::sleep(Duration::from_secs(1)).await;
            Err(OneError::TooMuch { most: 0 })
        }
        _ => Ok(()),
    }
}
async fn hidden(_: Cx<One>, _: Hidden, mut out: Out<u32>) -> Result<()> {
    out.send(7).await
}
async fn plain(_: Cx<One>, _: Plain) -> Result<()> {
    Ok(())
}

twodb_sdk::plugin!(Two, inline = "id = 'two'\nversion = '0.1.0'\nrequires = ['one-api@^0.1']\nscope.spaces = 'none'");
impl Plugin for Two {
    fn register(r: &mut Registrar<Self>) {
        r.stream(double);
        r.method(some3);
    }
}
async fn double(cx: Cx<Two>, d: Double, mut out: Out<u32>) -> Result<()> {
    let mut all = cx.stream(Count { to: 100, how: d.how });
    while let Some(n) = all.next().await {
        out.send(n? * 2).await?;
    }
    assert!(all.next().await.is_none());
    Ok(())
}
async fn some3(cx: Cx<Two>, s: Some3) -> Result<Vec<u32>> {
    assert_eq!(cx.stream(Hidden).collect().await?, [7]);
    let (mut all, mut found) = (cx.stream(Count { to: 1000, how: s.how }), vec![]);
    while found.len() < 3 {
        found.push(all.next().await.unwrap()?);
    }
    Ok(found)
}

fn c(to: u32, how: &str) -> Count {
    Count { to, how: how.into() }
}
async fn start() -> TestKernel {
    TestKernel::start(|k| k.plugin::<One>().plugin::<Two>()).await
}

#[tokio::test]
async fn pieces_in_order_and_errors_last() {
    let t = start().await;
    for asha in [t.as_user("asha"), t.as_user("asha").inside()] {
        for n in [0, 1, 7, 8, 9, 50] {
            assert_eq!(asha.stream(c(n, "")).await, ((1..=n).collect(), Ok(())));
            let (all, end) = asha.stream(c(n, "fail")).await;
            let e = end.unwrap_err();
            assert_eq!((all.len() as u32, &*e.code, e.data.unwrap()["most"].as_u64()), (n, "one.too_much", Some(n as u64)));
        }
        let (all, end) = asha.stream(c(3, "crash")).await;
        assert_eq!((all.len(), &*end.unwrap_err().code), (3, "internal"));
    }
    let asha = t.as_user("asha");
    assert_eq!(asha.stream(c(3, "crash")).await.1.unwrap_err().detail, None);
    let (all, end) = asha.stream(Double { how: String::new() }).await;
    assert_eq!((all, end), ((1..=100).map(|n| n * 2).collect(), Ok(())));
    let (all, end) = asha.stream(Double { how: "fail".into() }).await;
    assert_eq!((all.len(), &*end.unwrap_err().code), (100, "one.too_much"));
}

#[tokio::test]
async fn whoever_goes_away_stops_it() {
    let t = start().await;
    assert_eq!(t.as_user("asha").call(Some3 { how: "watched".into() }).await, Ok(vec![1, 2, 3]));
    assert_eq!(STOPPED.load(SeqCst), 1);
    assert!(sent("watched") < 20, "it waited for the caller");
}

#[tokio::test(start_paused = true)]
async fn from_outside() {
    let t = start().await;
    let k = t.kernel();
    let owner = t.workspace().info().await.unwrap().owner;
    let call = |method: &'static str, how: &str| OutsideCall { signed_in: SignedIn::User(owner), workspace: t.workspace().id(), spaces: vec![], method, params: serde_json::json!({ "to": 1000, "how": how }) };
    assert_eq!(k.call_from_outside(call("one.count", "")).await.unwrap_err().code, "method_streams");
    let (to, mut from) = tokio::sync::mpsc::channel(1);
    assert_eq!(k.stream_from_outside(OutsideCall { params: serde_json::Value::Null, ..call("one.plain", "") }, to.clone()).await.unwrap_err().code, "method_does_not_stream");
    for name in ["one.hidden", "one.nothing"] {
        assert_eq!(k.stream_from_outside(call(name, ""), to.clone()).await.unwrap_err().code, "method_not_found");
    }
    assert!(k.streams("one.count") && !k.streams("one.plain") && !k.streams("one.hidden"));
    let stranger = OutsideCall { signed_in: SignedIn::User(user("eve")), ..call("one.count", "") };
    assert_eq!(k.stream_from_outside(stranger, to.clone()).await.unwrap_err().code, "workspace.not_found");

    // Nobody takes them: the method waits, and is ended after a while.
    let begin = tokio::time::Instant::now();
    assert_eq!(k.stream_from_outside(call("one.count", "slow"), to.clone()).await.unwrap_err().code, "timeout");
    assert_eq!(begin.elapsed().as_secs(), 300);
    assert!(sent("slow") < 10);
    drop(from.recv().await);
    drop(from);
    assert_eq!(k.stream_from_outside(call("one.count", "gone"), to).await.unwrap_err().code, "stream.closed");
    assert!(sent("gone") < 10);

    // Longer than a normal call may take, but never silent for long.
    let begin = tokio::time::Instant::now();
    assert_eq!(t.as_user("asha").stream(c(3, "pause")).await, (vec![1, 2, 3], Ok(())));
    assert_eq!(begin.elapsed().as_secs(), 600);
    assert_eq!(t.as_user("asha").stream(c(2, "silent")).await.1.unwrap_err().code, "timeout");
    let (all, end) = t.as_user("asha").stream(c(2, "after")).await;
    assert_eq!((all, &*end.unwrap_err().code), (vec![1, 2], "one.too_much"));
}
