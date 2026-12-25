use crate::rig::*;
use agent_client_protocol::v1::schema::*;
use agent_core::testing::{Say, Script};
use serde_json::{Value, json};

#[tokio::test(flavor = "multi_thread")]
async fn a_prompt_with_a_tool() {
    let model = Script::new([
        Say::nothing().thinking("Hm.").and(agent_core::ModelEvent::Text("I look.".into())).call("c1", "shell", json!({ "command": "ls", "do": "talk" })).usage(100, 5),
        Say::text("Done.").usage(120, 3),
    ]);
    model.set_info(agent_core::ModelInfo { context: Some(1000), ..Default::default() });
    let rig = Rig::new(model);
    let c = rig.client().await;
    let id = c.new_session().await;
    let r = c.prompt(&id, "Hello").await.unwrap();
    assert_eq!(r.stop_reason, StopReason::EndTurn);
    // Everything is there when the reply is.
    assert_eq!(c.text(&id), "I look.Done.");
    assert_eq!(c.updates(&id, "user_message_chunk"), Vec::<Value>::new());
    assert_eq!(c.updates(&id, "agent_thought_chunk")[0]["content"]["text"], "Hm.");
    let last = c.updates(&id, "tool_call_update").pop().unwrap();
    assert_eq!((&last["status"], &last["toolCallId"]), (&json!("completed"), &json!("c1")));
    assert!(last["content"][0]["content"]["text"].as_str().unwrap().contains("ok c1"));
    let usage = c.updates(&id, "usage_update").pop().unwrap();
    assert_eq!((&usage["used"], &usage["size"]), (&json!(123), &json!(1000)));
    assert_eq!(c.turns(), Vec::<String>::new());
    assert_eq!(rig.log(), [format!("open {id}")]);
    c.leave().await;
    assert_eq!(rig.log(), [format!("open {id}"), format!("close {id}")]);
}
#[tokio::test(flavor = "multi_thread")]
async fn cancelled() {
    let rig = Rig::new(Script::new([Say::text("Wait").hangs(), Say::text("Again.")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let p = c.send_prompt(&id, "Hello");
    until("the text", || c.text(&id) == "Wait").await;
    c.cancel(&id);
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    assert_eq!(c.prompt(&id, "Once more").await.unwrap().stop_reason, StopReason::EndTurn);
    // Right behind the prompt, before the turn has begun.
    for _ in 0..20 {
        // It may have begun nevertheless.
        rig.model.add(Say::text("x").hangs());
        let p = c.send_prompt(&id, "Hello");
        c.cancel(&id);
        assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    }
    rig.model.requests();
}
