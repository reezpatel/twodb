//! What a turn looks like for a client.
use crate::rig::*;
use agent_client_protocol::v1::schema::*;
use agent_core::testing::{Say, Script};
use agent_core::{Finish, Limits, Message, ModelError, ModelInfo, Part, Problem};
use serde_json::{Value, json};

#[tokio::test(flavor = "multi_thread")]
async fn every_reason() {
    let refused = ModelError::new(Problem::SignIn, "The key is not valid.");
    let script = [
        (Say::text("x").finish(Finish::Refused), StopReason::Refusal),
        (Say::text("x").finish(Finish::Length), StopReason::MaxTokens),
        (Say::text("x"), StopReason::EndTurn),
    ];
    let rig = Rig::new(Script::new([]));
    let c = rig.client().await;
    let id = c.new_session().await;
    for (say, reason) in script {
        rig.model.add(say);
        c.forget();
        let r = c.prompt(&id, "Hi").await.unwrap();
        assert_eq!(r.stop_reason, reason);
        // The user reads why.
        assert_eq!(c.text(&id).len() > 10, reason != StopReason::EndTurn, "{}", c.text(&id));
        assert_eq!(r.meta.is_some(), reason != StopReason::EndTurn);
    }
    // What ACP has no reason for is an error, and the text comes once.
    rig.model.add(Say::error(refused));
    c.forget();
    let e = c.prompt(&id, "Hi").await.unwrap_err();
    assert_eq!((e.message.as_str(), &e.data.unwrap()["code"]), ("The key is not valid.", &json!("model.sign_in")));
    assert_eq!(c.text(&id), "");
    // But it is there when the session is loaded.
    c.load(&id).await;
    assert!(c.text(&id).ends_with("The key is not valid."));
    // Limits.
    rig.host.settings.lock().unwrap().limits = Limits { rounds: Some(1), ..Limits::default() };
    let id = c.new_session().await;
    rig.model.add(Say::nothing().call("c1", "read", json!({})));
    assert_eq!(c.prompt(&id, "Hi").await.unwrap().stop_reason, StopReason::MaxTurnRequests);
    // Broken input: nothing is saved.
    let bad = |b: ContentBlock| c.ask(PromptRequest::new(id.clone(), vec![b]));
    assert_eq!(i32::from(bad("  ".into()).await.unwrap_err().code), -32602);
    assert_eq!(i32::from(bad(ContentBlock::Image(ImageContent::new("?", "image/png"))).await.unwrap_err().code), -32602);
    assert_eq!(i32::from(bad(ContentBlock::Image(ImageContent::new("AAAA", "image/tiff"))).await.unwrap_err().code), -32602);
    assert_eq!(i32::from(bad(ContentBlock::Audio(AudioContent::new("AAAA", "audio/wav"))).await.unwrap_err().code), -32602);
    assert_eq!(i32::from(c.ask(PromptRequest::new(id.clone(), vec![])).await.unwrap_err().code), -32602);
    rig.model.add(Say::text("ok"));
    assert_eq!(c.prompt(&id, "Hi").await.unwrap().stop_reason, StopReason::EndTurn);
}

#[tokio::test(flavor = "multi_thread")]
async fn all_kinds_of_content() {
    let rig = Rig::new(Script::new([Say::text("ok")]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let resource = EmbeddedResourceResource::TextResourceContents(TextResourceContents::new("fn main() {}", "file:///a \"b\".rs"));
    let blob = EmbeddedResourceResource::BlobResourceContents(BlobResourceContents::new("AAAA", "file:///x.bin"));
    let blocks = vec![
        "Look:".into(),
        ContentBlock::Image(ImageContent::new("AAAA", "image/png")),
        ContentBlock::Resource(EmbeddedResource::new(resource)),
        ContentBlock::ResourceLink(ResourceLink::new("main.rs", "file:///work/my%20main.rs")),
        ContentBlock::Resource(EmbeddedResource::new(blob)),
    ];
    c.ask(PromptRequest::new(id.clone(), blocks)).await.unwrap();
    let Message::User(parts) = &rig.model.requests()[0].messages[0] else { panic!() };
    let text = |i: usize| if let Part::Text { text } = &parts[i] { text.clone() } else { panic!("{i}") };
    assert!(matches!(&parts[1], Part::Image(i) if i.kind == "image/png"));
    assert_eq!(text(2), "<resource uri=\"file:///a %22b%22.rs\">\nfn main() {}\n</resource>");
    assert_eq!(text(3), "[main.rs](/work/my main.rs)");
    assert!(text(4).contains("no text"));
    // They come back as they were.
    c.load(&id).await;
    let all = c.updates(&id, "user_message_chunk");
    let kinds: Vec<_> = all.iter().map(|u| u["content"]["type"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["text", "image", "resource", "text", "resource"]);
    assert_eq!(all[2]["content"]["resource"]["text"], "fn main() {}");
}

#[tokio::test(flavor = "multi_thread")]
async fn tools_and_plan() {
    let steps = json!({ "steps": [{ "text": "Look", "state": "done" }, { "text": "Change", "state": "doing" }] });
    let rig = Rig::new(Script::new([
        Say::nothing().call("p", "update_plan", steps).call("r", "read", json!({ "path": "src/a.rs", "offset": 7 })),
        Say::nothing().call("d", "shell", json!({ "command": "make", "do": "diff" })).call("w", "shell", json!({ "command": "x", "do": "wait" })),
        Say::nothing().call("f", "shell", json!({ "do": "fail" })).raw_call("b", "shell", "{\"a"),
        Say::text("Done."),
    ]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let p = c.send_prompt(&id, "Go");
    let status = |call: &str| {
        let all = c.updates(&id, "").into_iter().filter(|u| u["toolCallId"] == call);
        all.filter_map(|u| u["status"].as_str().map(str::to_owned)).collect::<Vec<_>>()
    };
    // While it runs, its output is seen.
    until("the output", || c.updates(&id, "tool_call_update").iter().any(|u| u["toolCallId"] == "w" && u["content"].to_string().contains("waiting"))).await;
    assert_eq!(status("d").last().unwrap(), "completed");
    assert_eq!(status("w").last().unwrap(), "in_progress");
    rig.tool.open.notify_one();
    p.await.unwrap().unwrap();
    let plan = c.updates(&id, "plan");
    assert_eq!((plan.len(), &plan[0]["entries"][1]["status"]), (1, &json!("in_progress")));
    assert!(status("p").is_empty());
    let read = c.updates(&id, "").into_iter().filter(|u| u["toolCallId"] == "r").collect::<Vec<_>>();
    assert_eq!((&read[0]["sessionUpdate"], &read[0]["kind"], &read[0]["name"]), (&json!("tool_call"), &json!("read"), &json!("read")));
    let named = read.iter().find(|u| u["locations"].is_array()).unwrap();
    assert_eq!((&named["title"], &named["locations"][0]), (&json!("Reads src/a.rs"), &json!({ "path": "/work/src/a.rs", "line": 7 })));
    let diff = c.updates(&id, "tool_call_update").into_iter().rfind(|u| u["toolCallId"] == "d").unwrap();
    assert_eq!(diff["content"], json!([{ "type": "diff", "path": "/work/a.txt", "oldText": "old\n", "newText": "new\n" }]));
    assert_eq!((status("f").last().unwrap().as_str(), status("b").last().unwrap().as_str()), ("failed", "failed"));
    // Every call is announced once, before anything else about it.
    for call in ["r", "d", "w", "f", "b"] {
        let mine: Vec<Value> = c.updates(&id, "").into_iter().filter(|u| u["toolCallId"] == call).collect();
        assert_eq!(mine.iter().filter(|u| u["sessionUpdate"] == "tool_call").count(), 1, "{call}");
        assert_eq!(mine[0]["sessionUpdate"], "tool_call");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_reply_that_breaks_off() {
    for notices in [true, false] {
        let broken = ModelError::new(Problem::Network, "The line is dead.");
        let rig = Rig::new(Script::new([
            Say::nothing().thinking("Hm").and(agent_core::ModelEvent::Text("Half".into())).call("c1", "shell", json!({})).then_error(broken),
            Say::text("Whole"),
        ]));
        let can = if notices { all_of_it() } else { ClientCapabilities::new() };
        let c = rig.client_with(can).await;
        let id = c.new_session().await;
        let p = c.send_prompt(&id, "Go");
        until("the pause", || !rig.clock.waiting().is_empty()).await;
        rig.clock.advance(60_000);
        p.await.unwrap().unwrap();
        // The pieces that are void are named, and what comes now is another message.
        let pieces = c.updates(&id, "agent_message_chunk");
        let void = c.updates(&id, "").into_iter().find_map(|u| u["_meta"]["io.twodb/void"]["messages"].as_array().cloned()).unwrap();
        assert!(void.contains(&pieces[0]["messageId"]) && !void.contains(&pieces.last().unwrap()["messageId"]), "{void:?}");
        assert_eq!(pieces.last().unwrap()["content"]["text"], "Whole");
        let call = c.updates(&id, "tool_call_update").pop().unwrap();
        assert_eq!((&call["status"], &call["_meta"]["io.twodb/void"]), (&json!("failed"), &json!(true)));
        match notices {
            true => assert_eq!((c.text(&id).as_str(), &c.updates(&id, "notice")[0]["description"]), ("HalfWhole", &json!("The line is dead."))),
            false => assert!(c.text(&id).contains("[The reply broke off") && c.text(&id).contains("dead")),
        }
        c.forget();
        c.load(&id).await;
        assert_eq!(c.text(&id), "Whole");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_request_itself_is_cancelled() {
    let rig = Rig::new(Script::new([Say::text("Wait").hangs()]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let sent = c.cx.send_request(PromptRequest::new(id.clone(), vec!["Go".into()]));
    let handle = sent.cancellation_handle();
    let p = tokio::spawn(sent.block_task());
    until("the text", || c.text(&id) == "Wait").await;
    handle.cancel().unwrap();
    assert_eq!(soon("the reply", p).await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_second_prompt_and_a_quick_one() {
    let rig = Rig::new(Script::new([Say::text("Wait").hangs()]));
    let c = rig.client().await;
    let id = c.new_session().await;
    let p = c.send_prompt(&id, "One");
    until("the text", || c.text(&id) == "Wait").await;
    let e = c.prompt(&id, "Two").await.unwrap_err();
    assert_eq!(e.data.unwrap()["code"], "session.busy");
    // Cancelled, and the next one right behind it: that one must live.
    for i in 0..30 {
        rig.model.add(Say::text(format!("n{i}")));
        c.cancel(&id);
        let next = c.send_prompt(&id, "Next");
        assert_eq!(next.await.unwrap().unwrap().stop_reason, StopReason::EndTurn, "{i}");
        assert!(c.text(&id).ends_with(&format!("n{i}")));
    }
    assert_eq!(p.await.unwrap().unwrap().stop_reason, StopReason::Cancelled);
    // Two at once: one works, the other one is refused.
    rig.model.add(Say::text("last").hangs());
    let (a, b) = (c.send_prompt(&id, "A"), c.send_prompt(&id, "B"));
    until("one is refused and one works", || (a.is_finished() || b.is_finished()) && c.text(&id).ends_with("last")).await;
    c.cancel(&id);
    let both = [a.await.unwrap().is_ok(), b.await.unwrap().is_ok()];
    assert_eq!(both.iter().filter(|ok| **ok).count(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn shortening() {
    for can in [all_of_it(), ClientCapabilities::new()] {
        let rig = Rig::new(Script::new([Say::text("a"), Say::text("b"), Say::text("The summary."), Say::text("c")]));
        rig.model.set_info(ModelInfo { context: Some(50_000), ..ModelInfo::default() });
        let knows = can.session.is_some();
        let c = rig.client_with(can).await;
        let id = c.new_session().await;
        c.prompt(&id, "One").await.unwrap();
        c.prompt(&id, "Two").await.unwrap();
        assert_eq!(c.prompt(&id, "/compact").await.unwrap().stop_reason, StopReason::EndTurn);
        for again in [false, true] {
            if again {
                c.forget();
                c.load(&id).await;
            }
            let all = c.updates(&id, "compaction_update");
            match knows {
                true => {
                    let last = all.last().unwrap();
                    assert_eq!((&last["status"], &last["summary"][0]["text"]), (&json!("completed"), &json!("The summary.")));
                    assert_eq!(all.len(), if again { 1 } else { 2 });
                    assert_eq!(all[0]["compactionId"], last["compactionId"]);
                }
                false => assert!(all.is_empty() && c.text(&id).contains("was shortened")),
            }
        }
        // It is no turn.
        assert!(c.turns().is_empty(), "{:?}", c.turns());
        c.prompt(&id, "Three").await.unwrap();
        let text = format!("{:?}", rig.model.requests()[3].messages);
        assert!(text.contains("The summary.") && !text.contains("/compact"), "{text}");
    }
}
