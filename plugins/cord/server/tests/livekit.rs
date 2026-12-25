//! With a real LiveKit: `LIVEKIT_ACCESS="http://127.0.0.1:7880 key secret" cargo test -p cord --test livekit`. Without it there is nothing to
//! do.
use cord::{Cord, configure};
use cord_api::*;
use std::time::Duration;
use twodb_sdk_test::{TestKernel, user};

#[tokio::test]
async fn it_understands_us() {
    let Ok(given) = std::env::var("LIVEKIT_ACCESS") else { return };
    let [address, key, secret] = given.split(' ').collect::<Vec<_>>()[..] else { panic!("LIVEKIT_ACCESS: address, key and secret") };
    configure(Some((address.into(), key.into(), secret.into())));
    let t = TestKernel::start(|k| k.private_hosts(vec!["127.0.0.1".into()]).plugin::<Cord>()).await;
    let (asha, ben) = (t.as_user("asha"), t.as_user("ben"));
    asha.call(Start {}).await.unwrap();
    ben.call(Start {}).await.unwrap();
    let chat = asha.call(OpenDirect { user: user("ben") }).await.unwrap().chat.id;
    let first = asha.call(StartCall { chat, video: true, device: "a".into() }).await.unwrap();
    let second = ben.call(AnswerCall { id: first.call.id, device: "b".into() }).await.unwrap();
    for (token, wanted) in [(&first.token, 200), (&second.token, 200), (&format!("{}x", first.token), 401)] {
        let r = reqwest::get(format!("{address}/rtc/validate?access_token={token}")).await.unwrap();
        assert_eq!(r.status().as_u16(), wanted, "{}", r.text().await.unwrap());
    }
    // Nobody has entered the room, so it says that both are away.
    t.wait(Duration::from_secs(45));
    let work = async || {
        for (name, e) in t.run_jobs().await { assert_eq!(e, None, "{name}"); }
    };
    work().await;
    let q = "SELECT count(*) FROM cord__call_side WHERE away_since IS NOT NULL";
    assert_eq!(t.workspace().transaction(move |c| c.query_row(q, [], |r| r.get::<_, i64>(0)).map_err(twodb_sdk::Error::internal)).await.unwrap(), 2);
    // Closing it is no error either.
    asha.call(EndCall { id: first.call.id, why: "ended".into() }).await.unwrap();
    work().await;
}
