//! What the service worker of the website gets.
use cord::Cord;
use cord_api::*;
use serde_json::json;
use twodb_contract::prelude::*;
use twodb_kernel::Pushed;
use twodb_sdk_test::{TestKernel, user};

#[tokio::test]
async fn what_a_browser_gets() {
    let t = TestKernel::start(|k| k.plugin::<Cord>()).await;
    let (asha, ben) = (t.as_user("asha"), t.as_user("ben"));
    asha.call(Start {}).await.unwrap();
    ben.call(Start {}).await.unwrap();
    let chat = asha.call(OpenDirect { user: user("ben") }).await.unwrap().chat.id;
    let say = async |text: &str, thread: Option<Id<MessageRow>>| {
        let message = MessageRow {
            id: Id::new(), chat_id: chat, number: None, thread_id: thread, also_in_chat: false, quote_id: None, sender_id: user("asha"), kind: "text".into(), text: text.into(),
            call_id: None, notice: Json(None), forwarded: false, via: None, sent_at: cord_core::now(), edited_at: None, deleted_at: None,
        };
        asha.call(SendMessage { message, attachments: vec![] }).await.unwrap().message
    };
    let sent = async || {
        for (name, e) in t.run_jobs().await {
            assert_eq!(e, None, "{name}");
        }
        t.kernel().pushed()
    };
    let workspace = t.workspace().id();
    let first = say("Hello", None).await;
    let body = json!({ "title": "asha", "body": "Hello", "workspace": workspace, "chat": chat, "number": first.number, "silent": false, "ringing": false, "done": false });
    assert_eq!(sent().await, [Pushed { user: user("ben"), plugin: "cord", body, urgent: true, replaces: Some(format!("chat/{chat}")) }]);

    // In a thread, and in quiet hours that never end.
    ben.call(FollowThread { message: first.id, on: true }).await.unwrap();
    let preference = PreferenceRow { quiet_from: Some("00:00".into()), quiet_to: Some("23:59".into()), ..cord_core::people::standard(user("ben")) };
    ben.call(SavePreference { preference }).await.unwrap();
    say("Reply", Some(first.id)).await;
    let last = sent().await.pop().unwrap();
    assert_eq!((last.body["thread"].clone(), last.body["silent"].clone(), last.urgent), (json!(first.id), json!(true), false));
    assert_eq!(last.replaces, Some(format!("thread/{}", first.id)));
}
