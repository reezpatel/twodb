//! A server without LiveKit, and one whose LiveKit is a made-up server that speaks HTTP. The setting is for the whole process, so
//! this is a test of its own.
use cord::{Cord, configure};
use cord_api::*;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};
use twodb_sdk_test::{TestKernel, user};

/// Answers each request with the next reply, and remembers what was asked.
async fn made_up(replies: Vec<(&'static str, String)>) -> (String, Arc<Mutex<Vec<String>>>) {
    let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (address, asked) = (format!("http://{}", l.local_addr().unwrap()), Arc::new(Mutex::new(vec![])));
    let to = asked.clone();
    tokio::spawn(async move {
        for (status, body) in replies {
            let (mut c, _) = l.accept().await.unwrap();
            let (mut all, mut some) = (vec![], [0; 4096]);
            loop {
                let n = c.read(&mut some).await.unwrap();
                all.extend_from_slice(&some[..n]);
                let text = String::from_utf8_lossy(&all).to_string();
                let Some((head, sent)) = text.split_once("\r\n\r\n") else { continue };
                let size = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length: ").map(|n| n.parse::<usize>().unwrap())).unwrap_or(0);
                if sent.len() >= size { break }
            }
            to.lock().unwrap().push(String::from_utf8(all).unwrap());
            c.write_all(format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes()).await.unwrap();
        }
    });
    (address, asked)
}

#[tokio::test]
async fn without_and_with() {
    let t = TestKernel::start(|k| k.private_hosts(vec!["127.0.0.1".into()]).plugin::<Cord>()).await;
    let (asha, ben) = (t.as_user("asha"), t.as_user("ben"));
    asha.call(Start {}).await.unwrap();
    assert!(!ben.call(Start {}).await.unwrap().calls);
    let chat = asha.call(OpenDirect { user: user("ben") }).await.unwrap().chat.id;
    let start = || StartCall { chat, video: true, device: "a".into() };
    assert_eq!(asha.call(start()).await.unwrap_err().code, "cord.no_calls");
    assert_eq!(asha.call(ListCalls { missed: false, after: None, count: 0 }).await.unwrap().calls, []);

    let there = format!(r#"{{"participants":[{{"identity":"{}","state":"ACTIVE"}},{{"identity":"{}","state":"DISCONNECTED"}}]}}"#, user("asha"), user("ben"));
    let missing = r#"{"code":"not_found","msg":"no such room"}"#.to_string();
    let (address, asked) = made_up(vec![("200 OK", there), ("500 No", "{}".into()), ("404 Not Found", missing.clone()), ("404 Not Found", missing)]).await;
    configure(Some((address.clone(), "key".into(), "secret".into())));
    assert!(ben.call(Start {}).await.unwrap().calls);
    let ticket = asha.call(start()).await.unwrap();
    assert_eq!((ticket.address, ticket.token.split('.').count()), (address.replace("http", "ws"), 3));
    ben.call(AnswerCall { id: ticket.call.id, device: "b".into() }).await.unwrap();
    // Only Asha is in, then LiveKit has a problem, then nobody is in.
    let away = async || {
        let q = "SELECT coalesce((SELECT group_concat(user_id) FROM cord__call_side WHERE away_since IS NOT NULL), 'none')";
        t.workspace().transaction(move |c| c.query_row(q, [], |r| r.get::<_, String>(0)).map_err(twodb_sdk::Error::internal)).await.unwrap()
    };
    for (seconds, wanted) in [(45, user("ben").to_string()), (60, user("ben").to_string())] {
        t.wait(Duration::from_secs(seconds));
        for (name, e) in t.run_jobs().await { assert_eq!(e, None, "{name}"); }
        assert_eq!(away().await, wanted);
    }
    t.wait(Duration::from_secs(60));
    t.run_jobs().await;
    assert_eq!(away().await.len(), 53, "both");
    // Closing a room that is gone already is fine.
    asha.call(EndCall { id: ticket.call.id, why: "ended".into() }).await.unwrap();
    for (name, e) in t.run_jobs().await { assert_eq!(e, None, "{name}"); }
    let asked = asked.lock().unwrap();
    assert_eq!(asked.iter().map(|a| a.lines().next().unwrap().split(' ').nth(1).unwrap().rsplit('/').next().unwrap()).collect::<Vec<_>>(), ["ListParticipants", "ListParticipants", "ListParticipants", "DeleteRoom"]);
    assert!(asked.iter().all(|a| a.starts_with("POST /twirp/livekit.RoomService/") && a.contains("authorization: Bearer ey") && a.ends_with(&format!(r#"{{"room":"{}"}}"#, ticket.call.id))));

    // Switched off again while somebody calls.
    let id = asha.call(start()).await.unwrap().call.id;
    configure(None);
    assert_eq!(ben.call(AnswerCall { id, device: "b".into() }).await.unwrap_err().code, "cord.no_calls");
    asha.call(EndCall { id, why: "ended".into() }).await.unwrap();
}
