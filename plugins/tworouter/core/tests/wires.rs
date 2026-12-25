//! What is sent to each provider, and what its replies become.
use bytes::Bytes;
use futures_util::{StreamExt, stream};
use serde_json::{Value, json};
use tworouter_core::{
    Account, ChatEvent, ChatRequest, Finish, Fold, Kind, Pieces, Result, RouterError, chat,
    wire::{Anthropic, CloudCode, EffortStyle, OpenAi, OpenRouter, Responses, Wire},
};

fn request(v: Value) -> ChatRequest {
    ChatRequest::parse(v).unwrap()
}
fn account() -> Account {
    Account { account_id: Some("proj".into()), ..Account::default() }
}
fn body(w: &dyn Wire, r: Value) -> (Value, Vec<String>) {
    let mut ignored = vec![];
    let b = w.body(&account(), &request(r), &mut ignored).unwrap();
    (b, ignored)
}
fn hi(more: Value) -> Value {
    let mut r = json!({ "model": "m", "messages": [{ "role": "user", "content": "hi" }] });
    r.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    r
}
/// As it comes over the network: cut at odd places, also inside a letter.
async fn read(w: &dyn Wire, events: &[Value], end: &str) -> (Vec<ChatEvent>, Option<RouterError>) {
    let text = events.iter().map(|e| format!("event: x\r\ndata: {e}\r\n\r\n")).collect::<String>() + end;
    let bytes: Vec<Result<Bytes>> = text.as_bytes().chunks(7).map(|c| Ok(Bytes::copy_from_slice(c))).collect();
    let mut all = chat::read(stream::iter(bytes).boxed(), w.decoder());
    let (mut out, mut wrong) = (vec![], None);
    while let Some(e) = all.next().await {
        assert!(wrong.is_none(), "nothing follows an error");
        match e {
            Ok(e) => out.push(e),
            Err(e) => wrong = Some(e),
        }
    }
    (out, wrong)
}
/// Folded and streamed must say the same.
fn both(events: Vec<ChatEvent>) -> Value {
    let (mut fold, mut pieces, mut again) = (Fold::new("x/m"), Pieces::new("x/m", false), Fold::new("x/m"));
    let mut sent = vec![];
    for e in events {
        fold.event(e.clone());
        sent.extend(pieces.event(e));
    }
    sent.extend(pieces.end());
    assert_eq!(sent[0]["choices"][0]["delta"]["role"], "assistant");
    assert!(sent[1..].iter().all(|p| p["choices"][0]["delta"].get("role").is_none()));
    let mut decoder = OpenAi::default().decoder();
    for p in &sent {
        assert_eq!((&p["model"], &p["object"]), (&json!("x/m"), &json!("chat.completion.chunk")));
        decoder.event(p).unwrap().into_iter().for_each(|e| again.event(e));
    }
    let (mut a, mut b) = (fold.end(), again.end());
    for k in ["id", "created"] {
        assert!(!a[k].is_null());
        a[k] = Value::Null;
        b[k] = Value::Null;
    }
    assert_eq!(a, b, "streamed and not streamed");
    a
}

fn all_parts() -> Value {
    json!([
        { "type": "file", "file": { "filename": "a.pdf", "file_data": "data:application/pdf;base64,QUJD" } },
        { "type": "image_url", "image_url": { "url": "data:image/png;base64,REVG" } },
        { "type": "image_url", "image_url": "https://example.com/a.png" },
        { "type": "document_text", "document_text": { "name": "no\"tes.md", "text": "# hi" } },
        { "type": "input_audio", "input_audio": { "data": "AAAA", "format": "wav" } },
        { "type": "video_url", "video_url": { "url": "data:video/mp4;base64,AAAA" } },
        { "type": "hologram" },
        { "type": "text", "text": "look" },
        { "type": "text", "text": "" },
    ])
}
/// One call has no result, one result no call, and an answer is empty.
fn odd_history() -> Value {
    json!([
        { "role": "system", "content": "be brief" },
        { "role": "developer", "content": [{ "type": "text", "text": "and nice" }] },
        { "role": "user", "content": "one" },
        { "role": "user", "content": "two" },
        { "role": "assistant", "content": null, "tool_calls": [
            { "id": "a", "type": "function", "function": { "name": "ls", "arguments": "{\"dir\":\"/\"}" } },
            { "id": "b", "type": "function", "function": { "name": "pwd", "arguments": "" } },
        ] },
        { "role": "tool", "tool_call_id": "a", "content": "a.txt" },
        { "role": "tool", "tool_call_id": "gone", "content": "?" },
        { "role": "assistant", "content": "" },
        { "role": "user", "content": "three" },
    ])
}
fn tools() -> Value {
    json!([
        { "type": "function", "function": { "name": "ls", "description": "Lists", "strict": true, "parameters": { "type": "object", "properties": { "dir": { "type": "string" } } } } },
        { "name": "pwd" },
    ])
}

#[test]
fn requests_that_are_wrong() {
    let e = |v: Value| ChatRequest::parse(v).unwrap_err().kind;
    assert_eq!(e(json!({ "messages": [] })), Kind::Request);
    assert_eq!(e(json!({ "model": "m", "messages": [] })), Kind::Request);
    assert_eq!(e(json!({ "model": "m", "messages": [{ "content": "x" }] })), Kind::Request);
    assert_eq!(e(json!({ "model": "m", "messages": ["x"] })), Kind::Request);
    assert_eq!(e(hi(json!({ "n": 2 }))), Kind::Unsupported);
    assert_eq!(e(hi(json!({ "reasoning_effort": "huge" }))), Kind::Request);
    request(hi(json!({ "n": 1, "temperature": null, "tools": null, "reasoning_effort": null })));
}

#[test]
fn openai_goes_through() {
    let r = hi(json!({ "stream": false, "temperature": 0.5, "max_tokens": 5, "seed": 7, "provider": { "order": ["x"] }, "tools": tools(), "tool_choice": "auto", "reasoning_effort": "high", "response_format": { "type": "json_object" } }));
    let (b, ignored) = body(&OpenAi::default(), r);
    assert_eq!(ignored, [""; 0]);
    assert_eq!(b, json!({
        "model": "m", "stream": true, "stream_options": { "include_usage": true }, "messages": [{ "role": "user", "content": "hi" }], "temperature": 0.5, "max_tokens": 5,
        "seed": 7, "provider": { "order": ["x"] }, "tools": [tools()[0], { "type": "function", "function": { "name": "pwd" } }], "tool_choice": "auto", "reasoning_effort": "high",
        "response_format": { "type": "json_object" },
    }));
    let b = body(&OpenAi { effort: EffortStyle::Thinking, usage: false }, hi(json!({ "effort": "off", "tool_choice": "auto" }))).0;
    assert_eq!(b, json!({ "model": "m", "stream": true, "messages": [{ "role": "user", "content": "hi" }], "thinking": { "type": "disabled" } }));

    let b = body(&OpenAi::default(), json!({ "model": "m", "messages": [{ "role": "assistant", "content": null }, { "role": "user", "content": all_parts() }] })).0;
    assert_eq!(b["messages"][0]["content"], "");
    assert_eq!(b["messages"][1]["content"][3], json!({ "type": "text", "text": "<file name=\"no'tes.md\">\n# hi\n</file>" }));
    assert_eq!(b["messages"][1]["content"][1], all_parts()[1]);
}

#[test]
fn anthropic_gets_a_history_it_accepts() {
    let (b, ignored) = body(&Anthropic::default(), json!({ "model": "claude-sonnet-4-5", "messages": odd_history(), "tools": tools(), "seed": 1, "temperature": 1.5, "top_p": 0.5, "stop": "x", "tool_choice": "required" }));
    assert_eq!(ignored, ["seed", "top_p"]);
    assert_eq!(b, json!({
        "model": "claude-sonnet-4-5", "stream": true, "max_tokens": 8192, "temperature": 1.0, "stop_sequences": ["x"],
        "system": [{ "type": "text", "text": "be brief\n\nand nice" }],
        "tools": [
            { "name": "ls", "description": "Lists", "input_schema": { "type": "object", "properties": { "dir": { "type": "string" } } } },
            { "name": "pwd", "description": "", "input_schema": { "type": "object", "properties": {} } },
        ],
        "tool_choice": { "type": "any" },
        "messages": [
            { "role": "user", "content": [{ "type": "text", "text": "one" }, { "type": "text", "text": "two" }] },
            { "role": "assistant", "content": [{ "type": "tool_use", "id": "a", "name": "ls", "input": { "dir": "/" } }, { "type": "tool_use", "id": "b", "name": "pwd", "input": {} }] },
            { "role": "user", "content": [
                { "type": "tool_result", "tool_use_id": "a", "content": "a.txt" }, { "type": "tool_result", "tool_use_id": "b", "content": "[no result recorded]" }, { "type": "text", "text": "three" },
            ] },
        ],
    }));

    let (b, ignored) = body(&Anthropic::default(), json!({ "model": "m", "messages": [{ "role": "user", "content": all_parts() }] }));
    assert_eq!(ignored, ["audio", "video", "hologram"]);
    let c = &b["messages"][0]["content"];
    assert_eq!(c[0], json!({ "type": "document", "source": { "type": "base64", "media_type": "application/pdf", "data": "QUJD" }, "title": "a.pdf" }));
    assert_eq!(c[1], json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "REVG" } }));
    assert_eq!(c[2], json!({ "type": "image", "source": { "type": "url", "url": "https://example.com/a.png" } }));
    assert_eq!(c[3], json!({ "type": "document", "source": { "type": "text", "media_type": "text/plain", "data": "# hi" }, "title": "no\"tes.md" }));
    assert_eq!(c[4]["text"], "[audio omitted: this provider cannot accept it]");
    assert_eq!(c[7]["text"], "look");
    assert_eq!(c.as_array().unwrap().len(), 8);
    let e = Anthropic::default().body(&account(), &request(hi(json!({ "response_format": { "type": "json_object" } }))), &mut vec![]).unwrap_err();
    assert_eq!(e.kind, Kind::Unsupported);
    body(&Anthropic::default(), hi(json!({ "response_format": { "type": "text" } })));
}

#[test]
fn how_much_claude_thinks() {
    let of = |w: Anthropic, model: &str, more: Value| {
        let mut r = hi(more);
        r["model"] = model.into();
        let (b, _) = body(&w, r);
        (b["thinking"].clone(), b["output_config"]["effort"].clone(), b["max_tokens"].as_u64().unwrap(), b["temperature"].clone())
    };
    let high = || json!({ "effort": "high", "temperature": 0.5 });
    let adaptive = json!({ "type": "adaptive", "display": "summarized" });
    let budget = |n: u64| json!({ "type": "enabled", "budget_tokens": n });
    for m in ["claude-opus-4-8", "claude-opus-4.7", "claude-sonnet-4-6", "claude-sonnet-5", "claude-haiku-5-1", "claude-fable-1", "claude-opus-latest", "anthropic/claude-opus-5"] {
        assert_eq!(of(Anthropic::first_party(), m, high()), (adaptive.clone(), json!("high"), 32_000, Value::Null), "{m}");
    }
    for m in ["claude-haiku-4-5", "claude-opus-4-20250514", "claude-sonnet-4-5-20250929", "claude-3-7-sonnet-latest"] {
        assert_eq!(of(Anthropic::first_party(), m, high()), (budget(16_384), Value::Null, 24_576, Value::Null), "{m}");
    }
    assert_eq!(of(Anthropic::default(), "claude-opus-4-8", high()).0, budget(16_384), "others do not know `adaptive`");
    assert_eq!(of(Anthropic::first_party(), "claude-haiku-4-5", json!({ "effort": "low", "max_tokens": 100 })).2, 2048);
    for (m, more) in [("claude-3-5-haiku-latest", high()), ("kimi-k2", high()), ("claude-haiku-4-5", json!({ "effort": "off", "temperature": 0.5 })), ("claude-haiku-4-5", json!({ "temperature": 0.5 }))] {
        assert_eq!(of(Anthropic::first_party(), m, more), (Value::Null, Value::Null, 8192, json!(0.5)), "{m}");
    }
    let (t, _, _, temperature) = of(Anthropic::first_party(), "claude-opus-4-8", json!({ "temperature": 0.5 }));
    assert_eq!((t, temperature), (Value::Null, Value::Null), "it refuses a temperature");
    let forced = of(Anthropic::first_party(), "claude-haiku-4-5", json!({ "effort": "high", "tools": tools(), "tool_choice": { "type": "function", "function": { "name": "ls" } } }));
    assert_eq!(forced.0, Value::Null, "not together with a tool that must be used");
}

#[test]
fn claude_code_says_who_it_is() {
    let (b, _) = body(&Anthropic::claude_code(), json!({ "model": "claude-opus-4-8", "messages": odd_history() }));
    assert_eq!(b["system"][0]["text"], "You are Claude Code, Anthropic's official CLI for Claude.");
    assert_eq!(b["system"][1]["text"], "be brief\n\nand nice");
    assert_eq!(b["messages"][2]["content"][2]["cache_control"], json!({ "type": "ephemeral" }));
    assert_eq!(b["system"][1]["cache_control"], json!({ "type": "ephemeral" }));
    assert_eq!(b["messages"][0]["content"][1]["cache_control"], json!({ "type": "ephemeral" }));
    assert_eq!(b.to_string().matches("cache_control").count(), 3);
    assert_eq!(body(&Anthropic::claude_code(), hi(json!({}))).0["system"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn anthropic_replies() {
    let w = Anthropic::first_party();
    let events = [
        json!({ "type": "message_start", "message": { "usage": { "input_tokens": 5, "cache_read_input_tokens": 100, "cache_creation_input_tokens": 20, "output_tokens": 1 } } }),
        json!({ "type": "ping" }),
        json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "" } }),
        json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "thinking_delta", "thinking": "hm" } }),
        json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "signature_delta", "signature": "sig" } }),
        json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "text", "text": "" } }),
        json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "text_delta", "text": "héllo 🎉" } }),
        json!({ "type": "content_block_start", "index": 2, "content_block": { "type": "tool_use", "id": "t1", "name": "ls", "input": {} } }),
        json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "" } }),
        json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "{\"dir\":" } }),
        json!({ "type": "content_block_start", "index": 3, "content_block": { "type": "tool_use", "id": "t2", "name": "pwd", "input": {} } }),
        json!({ "type": "content_block_delta", "index": 2, "delta": { "type": "input_json_delta", "partial_json": "\"/\"}" } }),
        json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" }, "usage": { "output_tokens": 42 } }),
        json!({ "type": "message_stop" }),
    ];
    let (all, wrong) = read(&w, &events, "").await;
    assert_eq!(wrong, None);
    assert_eq!(both(all), json!({
        "id": null, "created": null, "object": "chat.completion", "model": "x/m",
        "choices": [{ "index": 0, "finish_reason": "tool_calls", "message": {
            "role": "assistant", "content": "héllo 🎉", "reasoning_content": "hm", "thinking_blocks": [{ "type": "thinking", "thinking": "hm", "signature": "sig", "index": 0 }],
            "tool_calls": [{ "id": "t1", "type": "function", "function": { "name": "ls", "arguments": "{\"dir\":\"/\"}" } }, { "id": "t2", "type": "function", "function": { "name": "pwd", "arguments": "" } }],
        } }],
        "usage": { "prompt_tokens": 125, "completion_tokens": 42, "total_tokens": 167, "prompt_tokens_details": { "cached_tokens": 100 } },
    }));

    // The thinking goes back with its call, also through a client that does not know about it.
    let next = |id: &str| json!({ "model": "claude-haiku-4-5", "effort": "low", "messages": [
        { "role": "user", "content": "x" }, { "role": "assistant", "content": "héllo", "tool_calls": [{ "id": id, "function": { "name": "ls", "arguments": "{}" } }] }, { "role": "tool", "tool_call_id": id, "content": "y" },
    ] });
    let (b, _) = body(&w, next("t1"));
    assert_eq!(b["messages"][1]["content"][0], json!({ "type": "thinking", "thinking": "hm", "signature": "sig" }));
    assert_eq!(b["thinking"]["type"], "enabled");
    let (b, _) = body(&w, next("other"));
    assert_eq!((&b["messages"][1]["content"][0]["type"], &b["thinking"]), (&json!("text"), &Value::Null), "without it, thinking would be refused");
}

#[tokio::test]
async fn replies_that_go_wrong() {
    let start = json!({ "type": "message_start", "message": { "usage": { "input_tokens": 5 } } });
    let (all, wrong) = read(&Anthropic::default(), std::slice::from_ref(&start), "").await;
    assert_eq!((all.len(), wrong.unwrap().message.as_str()), (1, "The reply of the provider broke off."));
    let e = json!({ "type": "error", "error": { "type": "overloaded_error", "message": "Overloaded" } });
    let (_, wrong) = read(&Anthropic::default(), &[start, e], "").await;
    assert_eq!(wrong.unwrap(), RouterError::new(Kind::Provider, "The provider stopped with an error: Overloaded"));
    for w in [&OpenAi::default() as &dyn Wire, &Anthropic::default(), &Responses, &CloudCode::default()] {
        assert_eq!(read(w, &[], ": nothing\n\n").await.1.unwrap().message, "The provider sent an empty reply.");
    }
    let (_, wrong) = read(&OpenAi::default(), &[json!({ "error": { "message": "slow down", "code": "rate_limit_exceeded" } })], "").await;
    assert_eq!(wrong.unwrap().kind, Kind::RateLimit);
    let (_, wrong) = read(&Responses, &[json!({ "type": "response.failed", "response": { "error": { "code": "usage_limit_reached", "message": "wait" } } })], "").await;
    assert_eq!(wrong.unwrap().kind, Kind::Empty);
    assert!(read(&Responses, &[json!({ "type": "response.created" })], "").await.1.is_some());
    assert!(read(&CloudCode::default(), &[json!({ "response": { "candidates": [{ "content": { "parts": [{ "text": "x" }] } }] } })], "").await.1.is_some());
    let (_, wrong) = read(&CloudCode::default(), &[json!({ "response": { "promptFeedback": { "blockReason": "SAFETY" } } })], "").await;
    assert_eq!(wrong.unwrap().kind, Kind::Request);
}

#[tokio::test]
async fn openai_replies() {
    let piece = |delta: Value, finish: Value| json!({ "id": "1", "model": "real", "choices": [{ "index": 0, "delta": delta, "finish_reason": finish }] });
    let events = [
        piece(json!({ "role": "assistant", "content": "" }), Value::Null),
        piece(json!({ "reasoning": "hm", "reasoning_details": [{ "type": "x", "data": "1" }] }), Value::Null),
        piece(json!({ "reasoning_content": "!", "reasoning": "!" }), Value::Null),
        piece(json!({ "content": "ab" }), Value::Null),
        piece(json!({ "tool_calls": [{ "index": 0, "id": "a", "type": "function", "extra_content": { "google": 1 }, "function": { "name": "ls", "arguments": "" } }] }), Value::Null),
        piece(json!({ "tool_calls": [{ "index": 0, "function": { "arguments": "{}" } }] }), Value::Null),
        // Another call with the same index, as some do.
        piece(json!({ "tool_calls": [{ "index": 0, "id": "b", "function": { "name": "pwd", "arguments": "{\"x\":1}" } }] }), Value::Null),
        piece(json!({}), json!("stop")),
        json!({ "choices": [], "usage": { "prompt_tokens": 9, "completion_tokens": 3, "completion_tokens_details": { "reasoning_tokens": 2 } } }),
    ];
    let (all, wrong) = read(&OpenAi::default(), &events, "data: [DONE]\n\n").await;
    assert_eq!(wrong, None);
    let v = both(all);
    assert_eq!(v["choices"], json!([{ "index": 0, "finish_reason": "tool_calls", "message": {
        "role": "assistant", "content": "ab", "reasoning_content": "hm!", "reasoning_details": [{ "type": "x", "data": "1" }],
        "tool_calls": [
            { "id": "a", "type": "function", "extra_content": { "google": 1 }, "function": { "name": "ls", "arguments": "{}" } },
            { "id": "b", "type": "function", "function": { "name": "pwd", "arguments": "{\"x\":1}" } },
        ],
    } }]));
    assert_eq!(v["usage"], json!({ "prompt_tokens": 9, "completion_tokens": 3, "total_tokens": 12, "completion_tokens_details": { "reasoning_tokens": 2 } }));

    // A server that does not stream.
    let whole = json!({ "choices": [{ "message": { "role": "assistant", "content": "all" }, "finish_reason": "length" }], "usage": { "prompt_tokens": 1, "completion_tokens": 1 } });
    let v = both(read(&OpenAi::default(), &[whole], "").await.0);
    assert_eq!((&v["choices"][0]["message"]["content"], &v["choices"][0]["finish_reason"]), (&json!("all"), &json!("length")));
    // One that forgets to say how it ended.
    assert_eq!(read(&OpenAi::default(), &[piece(json!({ "content": "x" }), Value::Null)], "").await.0.last(), Some(&ChatEvent::Finish(Finish::Stop)));
}

#[test]
fn the_usage_comes_apart_if_asked() {
    let mut p = Pieces::new("m", true);
    p.event(ChatEvent::Usage(Default::default()));
    let all = p.end();
    assert_eq!((all.len(), &all[1]["choices"], all[0].get("usage")), (2, &json!([]), None));
    assert_eq!(all[1]["usage"]["total_tokens"], 0);
    assert!(request(hi(json!({ "stream_options": { "include_usage": true } }))).wants_usage());
    assert!(!request(hi(json!({}))).wants_usage());
}

#[tokio::test]
async fn codex() {
    let (b, ignored) = body(&Responses, json!({ "model": "gpt", "messages": odd_history(), "tools": tools(), "temperature": 1, "max_tokens": 5, "tool_choice": { "type": "function", "function": { "name": "ls" } }, "effort": "max" }));
    assert_eq!(ignored, ["temperature", "max_tokens"]);
    let t = |t: &str| json!({ "role": "user", "content": [{ "type": "input_text", "text": t }] });
    assert_eq!(b["input"], json!([
        t("one"), t("two"),
        { "type": "function_call", "call_id": "a", "name": "ls", "arguments": "{\"dir\":\"/\"}" },
        { "type": "function_call", "call_id": "b", "name": "pwd", "arguments": "" },
        { "type": "function_call_output", "call_id": "b", "output": "[no result recorded]" },
        { "type": "function_call_output", "call_id": "a", "output": "a.txt" },
        t("three"),
    ]));
    assert_eq!(b["instructions"], "be brief\n\nand nice");
    assert_eq!((&b["stream"], &b["store"], &b["reasoning"]["effort"]), (&json!(true), &json!(false), &json!("xhigh")));
    assert_eq!(b["tool_choice"], json!({ "type": "function", "name": "ls" }));
    let (b, ignored) = body(&Responses, json!({ "model": "gpt", "messages": [{ "role": "user", "content": all_parts() }], "response_format": { "type": "json_schema", "json_schema": { "name": "x", "schema": {} } } }));
    assert_eq!(ignored, ["audio", "video", "hologram"]);
    assert_eq!(b["instructions"], "You are a helpful assistant.");
    assert_eq!(b["text"], json!({ "format": { "type": "json_schema", "name": "x", "schema": {} } }));
    let c = &b["input"][0]["content"];
    assert_eq!(c[0], json!({ "type": "input_file", "filename": "a.pdf", "file_data": "data:application/pdf;base64,QUJD" }));
    assert_eq!(c[1], json!({ "type": "input_image", "image_url": "data:image/png;base64,REVG" }));

    let call = |id: &str, args: &str| json!({ "type": "function_call", "call_id": id, "name": "ls", "arguments": args });
    let events = [
        json!({ "type": "response.created", "response": {} }),
        json!({ "type": "response.reasoning_summary_part.added", "summary_index": 0 }),
        json!({ "type": "response.reasoning_summary_text.delta", "delta": "hm" }),
        json!({ "type": "response.reasoning_summary_part.added", "summary_index": 1 }),
        json!({ "type": "response.reasoning_summary_text.delta", "delta": "ha" }),
        json!({ "type": "response.output_text.delta", "delta": "hello" }),
        json!({ "type": "response.output_item.added", "output_index": 2, "item": call("a", "") }),
        json!({ "type": "response.function_call_arguments.delta", "output_index": 2, "delta": "{}" }),
        json!({ "type": "response.output_item.done", "output_index": 2, "item": call("a", "{}") }),
        json!({ "type": "response.output_item.done", "output_index": 3, "item": call("b", "[1]") }),
        json!({ "type": "response.completed", "response": { "usage": { "input_tokens": 10, "input_tokens_details": { "cached_tokens": 4 }, "output_tokens": 6, "output_tokens_details": { "reasoning_tokens": 1 } } } }),
    ];
    let v = both(read(&Responses, &events, "").await.0);
    let m = &v["choices"][0]["message"];
    assert_eq!((&m["content"], &m["reasoning_content"], &v["choices"][0]["finish_reason"]), (&json!("hello"), &json!("hm\n\nha"), &json!("tool_calls")));
    assert_eq!(m["tool_calls"].as_array().unwrap().iter().map(|c| c["function"]["arguments"].as_str().unwrap()).collect::<Vec<_>>(), ["{}", "[1]"]);
    assert_eq!(v["usage"]["prompt_tokens_details"]["cached_tokens"], 4);
    let v = both(read(&Responses, &[json!({ "type": "response.incomplete", "response": { "incomplete_details": { "reason": "max_output_tokens" } } })], "").await.0);
    assert_eq!(v["choices"][0]["finish_reason"], "length");
}

#[tokio::test]
async fn antigravity() {
    let w = CloudCode::default();
    let (b, ignored) = body(&w, json!({ "model": "gemini-3-pro", "messages": odd_history(), "effort": "max", "seed": 1, "max_tokens": 5, "tools": [{ "name": "t", "parameters": {
        "$defs": { "node": { "type": "object", "title": "N", "properties": { "next": { "$ref": "#/$defs/node" } } } }, "type": "object", "additionalProperties": false,
        "properties": { "title": { "type": "string", "default": "x" }, "kind": { "const": "a" }, "node": { "$ref": "#/$defs/node" } },
    } }] }));
    assert_eq!(ignored, ["seed"]);
    assert_eq!((&b["project"], &b["model"], &b["requestType"]), (&json!("proj"), &json!("gemini-3-pro"), &json!("agent")));
    let r = &b["request"];
    assert_eq!(r["systemInstruction"]["parts"][1]["text"], "be brief\n\nand nice");
    assert_eq!(r["generationConfig"], json!({ "maxOutputTokens": 5, "thinkingConfig": { "includeThoughts": true, "thinkingLevel": "high" } }));
    let p = &r["tools"][0]["functionDeclarations"][0]["parameters"];
    assert_eq!((&p["properties"]["title"], &p["properties"]["kind"]), (&json!({ "type": "string" }), &json!({ "enum": ["a"] })));
    assert_eq!(p["properties"]["node"]["properties"]["next"]["type"], "object");
    assert!(!p.to_string().contains('$') && p.get("additionalProperties").is_none());
    let skip = "skip_thought_signature_validator";
    assert_eq!(r["contents"], json!([
        { "role": "user", "parts": [{ "text": "one" }, { "text": "two" }] },
        { "role": "model", "parts": [
            { "functionCall": { "name": "ls", "args": { "dir": "/" }, "id": "a" }, "thoughtSignature": skip }, { "functionCall": { "name": "pwd", "args": {}, "id": "b" }, "thoughtSignature": skip },
        ] },
        { "role": "user", "parts": [
            { "functionResponse": { "name": "pwd", "id": "b", "response": { "output": "[no result recorded]" } } }, { "functionResponse": { "name": "ls", "id": "a", "response": { "output": "a.txt" } } }, { "text": "three" },
        ] },
    ]));
    let (b, _) = body(&w, json!({ "model": "claude-opus-4-8-thinking", "effort": "low", "max_tokens": 5, "messages": [{ "role": "assistant", "content": "x", "tool_calls": [{ "id": "q", "function": { "name": "t" } }] }] }));
    assert_eq!(b["request"]["contents"][0], json!({ "role": "user", "parts": [{ "text": "(continue)" }] }));
    assert!(b["request"]["contents"][1]["parts"][1].get("thoughtSignature").is_none());
    assert_eq!(b["request"]["generationConfig"], json!({ "maxOutputTokens": 2048, "thinkingConfig": { "include_thoughts": true, "thinking_budget": 1024 } }));
    let e = w.body(&Account::default(), &request(hi(json!({}))), &mut vec![]).unwrap_err();
    assert_eq!(e.kind, Kind::SignIn);

    let of = |parts: Value, more: Value| {
        let mut v = json!({ "response": { "candidates": [{ "content": { "parts": parts } }] } });
        v["response"]["candidates"][0].as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        v
    };
    let events = [
        of(json!([{ "text": "hm", "thought": true }]), json!({})),
        of(json!([{ "text": "hello" }]), json!({})),
        of(json!([{ "functionCall": { "id": "c9", "name": "ls", "args": { "a": 1 } }, "thoughtSignature": "sig" }]), json!({ "finishReason": "STOP" })),
        json!({ "response": { "usageMetadata": { "promptTokenCount": 5, "candidatesTokenCount": 2, "thoughtsTokenCount": 1 } } }),
    ];
    let v = both(read(&w, &events, "").await.0);
    assert_eq!(v["choices"], json!([{ "index": 0, "finish_reason": "tool_calls", "message": { "role": "assistant", "content": "hello", "reasoning_content": "hm", "tool_calls": [{ "id": "c9", "type": "function", "extra_content": { "google": { "thought_signature": "sig" } }, "function": { "name": "ls", "arguments": "{\"a\":1}" } }] } }]));
    assert_eq!((&v["usage"]["prompt_tokens"], &v["usage"]["completion_tokens"]), (&json!(5), &json!(3)));
    let (b, _) = body(&w, json!({ "model": "gemini-3-pro", "messages": [{ "role": "user", "content": "x" }, { "role": "assistant", "tool_calls": [{ "id": "c9", "function": { "name": "ls", "arguments": { "a": 1 } } }] }] }));
    assert_eq!(b["request"]["contents"][1]["parts"][0]["thoughtSignature"], "sig");
}

/// The reply as a message of the caller, without what only a whole reply has.
async fn message(w: &dyn Wire, events: &[Value]) -> Value {
    let (all, wrong) = read(w, events, "").await;
    assert_eq!(wrong, None);
    both(all)["choices"][0]["message"].take()
}
fn ask(m: &Value, more: Value) -> Value {
    let mut all = vec![json!({ "role": "user", "content": "x" }), m.clone()];
    all.extend(m["tool_calls"].as_array().into_iter().flatten().map(|c| json!({ "role": "tool", "tool_call_id": c["id"], "content": "ok" })));
    let mut r = json!({ "messages": all });
    r.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    r
}

/// Blocks between texts and calls, one that is redacted, one without a text, and one that was cut off.
fn claude_events() -> Vec<Value> {
    let start = |i: u64, b: Value| json!({ "type": "content_block_start", "index": i, "content_block": b });
    let delta = |i: u64, d: Value| json!({ "type": "content_block_delta", "index": i, "delta": d });
    let stop = |i: u64| json!({ "type": "content_block_stop", "index": i });
    vec![
        json!({ "type": "message_start", "message": { "usage": { "input_tokens": 5 } } }),
        start(0, json!({ "type": "thinking", "thinking": "", "signature": "" })), delta(0, json!({ "type": "thinking_delta", "thinking": "a" })),
        delta(0, json!({ "type": "thinking_delta", "thinking": "b" })), delta(0, json!({ "type": "signature_delta", "signature": "s0" })), stop(0),
        start(1, json!({ "type": "redacted_thinking", "data": "R" })), stop(1),
        start(2, json!({ "type": "redacted_thinking", "data": "S" })), stop(2),
        start(3, json!({ "type": "text", "text": "" })), delta(3, json!({ "type": "text_delta", "text": "hé🎉" })), stop(3),
        start(4, json!({ "type": "thinking", "thinking": "", "signature": "" })), delta(4, json!({ "type": "signature_delta", "signature": "s4" })), stop(4),
        start(5, json!({ "type": "tool_use", "id": "t1", "name": "ls", "input": {} })), delta(5, json!({ "type": "input_json_delta", "partial_json": "{}" })), stop(5),
        start(6, json!({ "type": "thinking", "thinking": "", "signature": "" })), delta(6, json!({ "type": "thinking_delta", "thinking": "c" })), delta(6, json!({ "type": "signature_delta", "signature": "s6" })), stop(6),
        start(7, json!({ "type": "tool_use", "id": "t2", "name": "ls", "input": {} })), stop(7),
        start(8, json!({ "type": "thinking", "thinking": "cut", "signature": "" })),
        json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" }, "usage": { "output_tokens": 1, "output_tokens_details": { "thinking_tokens": 7 } } }),
    ]
}
fn claude_blocks() -> Value {
    json!([
        { "type": "thinking", "thinking": "ab", "signature": "s0" }, { "type": "redacted_thinking", "data": "R" }, { "type": "redacted_thinking", "data": "S" }, { "type": "text", "text": "hé🎉" },
        { "type": "thinking", "thinking": "", "signature": "s4" }, { "type": "tool_use", "id": "t1", "name": "ls", "input": {} },
        { "type": "thinking", "thinking": "c", "signature": "s6" }, { "type": "tool_use", "id": "t2", "name": "ls", "input": {} },
    ])
}

#[tokio::test]
async fn thinking_of_claude_goes_back_to_its_place() {
    let first = Anthropic::first_party();
    let m = message(&first, &claude_events()).await;
    assert_eq!(m["tworouter"], json!({ "order": ["block", "block", "block", 3, "block", "call", "block", "call"] }));
    assert_eq!(m["thinking_blocks"].as_array().unwrap().iter().map(|b| b["index"].as_u64().unwrap()).collect::<Vec<_>>(), [0, 1, 2, 4, 6]);
    // After a restart, nothing is remembered.
    let (b, _) = body(&Anthropic::first_party(), ask(&m, json!({ "model": "claude-opus-5-6", "effort": "high" })));
    assert_eq!(b["messages"][1]["content"], claude_blocks());
    // For callers that send nothing back, the memory has the same.
    let mut plain = m.clone();
    plain.as_object_mut().unwrap().retain(|k, _| ["role", "content", "tool_calls"].contains(&&**k));
    assert_eq!(body(&first, ask(&plain, json!({ "model": "claude-opus-5-6" }))).0["messages"][1]["content"], claude_blocks());
    // What the caller sends counts first.
    let mut other = m.clone();
    other["thinking_blocks"] = json!([{ "type": "thinking", "thinking": "mine", "signature": "z" }, { "type": "thinking", "thinking": "no signature" }, { "type": "text", "text": "no" }]);
    let (b, _) = body(&first, ask(&other, json!({ "model": "claude-opus-5-6" })));
    assert_eq!(b["messages"][1]["content"], json!([
        { "type": "thinking", "thinking": "mine", "signature": "z" }, { "type": "text", "text": "hé🎉" }, claude_blocks()[5], claude_blocks()[7],
    ]));
    // Thinking at the very end is refused.
    let (b, _) = body(&first, json!({ "model": "claude-opus-5-6", "messages": [{ "role": "user", "content": "x" }, { "role": "assistant", "content": null, "thinking_blocks": other["thinking_blocks"] }] }));
    assert_eq!(b["messages"].as_array().unwrap().len(), 1);
    let usage = both(read(&first, &claude_events(), "").await.0)["usage"].take();
    assert_eq!(usage["completion_tokens_details"]["reasoning_tokens"], 7);

    // A copy of the format does not need signatures.
    let events = [
        json!({ "type": "content_block_start", "index": 0, "content_block": { "type": "thinking", "thinking": "" } }),
        json!({ "type": "content_block_delta", "index": 0, "delta": { "type": "thinking_delta", "thinking": "hm" } }),
        json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "tool_use", "id": "k", "name": "ls", "input": {} } }),
        json!({ "type": "message_delta", "delta": { "stop_reason": "tool_use" }, "usage": {} }),
    ];
    let m = message(&Anthropic::default(), &events).await;
    let (b, _) = body(&Anthropic::default(), ask(&m, json!({ "model": "kimi" })));
    assert_eq!(b["messages"][1]["content"][0], json!({ "type": "thinking", "thinking": "hm" }));
    assert!(!b.to_string().contains("cache_control"), "it may not know marks");
}

#[test]
fn caching_of_claude() {
    let mark = json!({ "type": "ephemeral" });
    let w = Anthropic::first_party();
    let (b, _) = body(&w, json!({ "model": "claude-opus-5-6", "messages": odd_history(), "tools": tools() }));
    assert_eq!((&b["tools"][1]["cache_control"], &b["system"][0]["cache_control"]), (&mark, &mark));
    assert_eq!((&b["messages"][0]["content"][1]["cache_control"], &b["messages"][2]["content"][2]["cache_control"]), (&mark, &mark));
    assert_eq!(b.to_string().matches("cache_control").count(), 4);
    assert!(!body(&w, hi(json!({}))).0.to_string().contains("cache_control"), "a single question is not worth it");

    // Those of the caller, wherever they are.
    let hour = json!({ "type": "ephemeral", "ttl": "1h" });
    let (b, _) = body(&w, json!({ "model": "claude-opus-5-6", "tools": [{ "type": "function", "function": { "name": "ls" }, "cache_control": hour }], "messages": [
        { "role": "system", "content": [{ "type": "text", "text": "a" }, { "type": "text", "text": "b", "cache_control": hour }, { "type": "text", "text": "c" }] },
        { "role": "user", "content": "q" },
        { "role": "assistant", "content": "w", "tool_calls": [{ "id": "a", "function": { "name": "ls" } }] },
        { "role": "tool", "tool_call_id": "a", "content": [{ "type": "text", "text": "x", "cache_control": mark }] },
    ] }));
    assert_eq!(b["system"], json!([{ "type": "text", "text": "ab", "cache_control": hour }, { "type": "text", "text": "c", "cache_control": mark }]));
    assert_eq!(b["tools"][0]["cache_control"], hour);
    assert_eq!(b["messages"][2]["content"][0], json!({ "type": "tool_result", "tool_use_id": "a", "content": "x", "cache_control": mark }));
    assert_eq!(b.to_string().matches("cache_control").count(), 4);
    let (b, ignored) = body(&w, hi(json!({ "cache_control": hour })));
    assert_eq!((&b["messages"][0]["content"][0]["cache_control"], ignored.len()), (&hour, 0));
}

fn picture() -> Value {
    json!({ "type": "image_url", "image_url": { "url": "data:image/png;base64,REVG" } })
}
fn with_pictures() -> Value {
    let call = |id: &str| json!({ "id": id, "type": "function", "function": { "name": "look", "arguments": "{}" } });
    json!([
        { "role": "user", "content": "q" }, { "role": "assistant", "content": null, "tool_calls": [call("a"), call("b")] },
        { "role": "tool", "tool_call_id": "a", "content": [{ "type": "text", "text": "here" }, picture()] },
        { "role": "tool", "tool_call_id": "b", "content": [picture()] },
        { "role": "user", "content": "and?" },
    ])
}

#[test]
fn pictures_in_results() {
    let image = json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "REVG" } });
    let (b, _) = body(&Anthropic::default(), json!({ "model": "claude", "messages": with_pictures() }));
    assert_eq!(b["messages"][2]["content"], json!([
        { "type": "tool_result", "tool_use_id": "a", "content": [{ "type": "text", "text": "here" }, image] }, { "type": "tool_result", "tool_use_id": "b", "content": [image] },
        { "type": "text", "text": "and?" },
    ]));
    // For others after all results.
    let (b, _) = body(&OpenAi::default(), json!({ "model": "m", "messages": with_pictures() }));
    let note = |id: &str| json!({ "type": "text", "text": format!("Images in the result of `look`, call {id}:") });
    assert_eq!(b["messages"].as_array().unwrap()[2..], [
        json!({ "role": "tool", "tool_call_id": "a", "content": "here" }), json!({ "role": "tool", "tool_call_id": "b", "content": "[see the images below]" }),
        json!({ "role": "user", "content": [note("a"), picture(), note("b"), picture()] }), json!({ "role": "user", "content": "and?" }),
    ]);
    let (b, _) = body(&Responses, json!({ "model": "gpt", "messages": with_pictures() }));
    assert_eq!((&b["input"][3]["output"], &b["input"][4]["output"]), (&json!("here"), &json!("[see the images below]")));
    assert_eq!(b["input"][5]["content"][1], json!({ "type": "input_image", "image_url": "data:image/png;base64,REVG" }));
    let (b, _) = body(&CloudCode::default(), json!({ "model": "gemini-3-pro", "messages": with_pictures() }));
    let p = b["request"]["contents"][2]["parts"].as_array().unwrap();
    assert!(p[0].get("functionResponse").is_some() && p[1].get("functionResponse").is_some());
    assert_eq!(p[3], json!({ "inlineData": { "mimeType": "image/png", "data": "REVG" } }));
}

#[tokio::test]
async fn thinking_of_codex_goes_back_to_its_place() {
    let item = |kind: &str, at: u64, i: Value| json!({ "type": format!("response.output_item.{kind}"), "output_index": at, "item": i });
    let thought = |n: u64| json!({ "type": "reasoning", "id": format!("rs_{n}"), "summary": [{ "type": "summary_text", "text": "hm" }], "encrypted_content": format!("E{n}"), "status": null });
    let said = |t: &str| json!({ "type": "response.output_text.delta", "output_index": 1, "delta": t });
    let call = |id: &str| json!({ "type": "function_call", "call_id": id, "name": "ls", "arguments": "{}" });
    let events = [
        item("added", 0, thought(0)), item("done", 0, thought(0)),
        item("added", 1, json!({ "type": "message", "role": "assistant", "phase": "commentary" })), said("I "), said("löok"), item("done", 1, json!({ "type": "message", "phase": "commentary" })),
        item("done", 2, call("a")), item("done", 3, thought(3)), item("done", 4, call("b")),
        item("done", 5, json!({ "type": "reasoning", "id": "rs_5", "summary": [] })),
        json!({ "type": "response.completed", "response": { "usage": { "input_tokens": 1 } } }),
    ];
    let m = message(&Responses, &events).await;
    assert_eq!(m["tworouter"]["order"], json!(["block", { "text": 6, "phase": "commentary" }, "call", "block", "call"]));
    let (b, ignored) = body(&Responses, ask(&m, json!({ "model": "gpt-6-sol", "prompt_cache_key": "s1" })));
    let back = |n: u64| json!({ "type": "reasoning", "id": format!("rs_{n}"), "summary": [{ "type": "summary_text", "text": "hm" }], "encrypted_content": format!("E{n}") });
    assert_eq!(b["input"].as_array().unwrap()[1..6], [back(0), json!({ "role": "assistant", "content": "I löok", "phase": "commentary" }), call("a"), back(3), call("b")]);
    assert_eq!((&b["prompt_cache_key"], ignored.len()), (&json!("s1"), 0));
    assert_eq!(Responses.more_headers(&b), [("session-id", "s1".to_string())]);
    let long = body(&Responses, hi(json!({ "prompt_cache_key": "x".repeat(65) }))).0["prompt_cache_key"].as_str().unwrap().to_string();
    assert!(long.len() == 43 && !long.contains("xxx"));
}

#[test]
fn where_codex_gets_the_instructions() {
    let with = |model: &str| body(&Responses, json!({ "model": model, "messages": [{ "role": "system", "content": "s" }, { "role": "user", "content": "x" }] })).0;
    for m in ["gpt-5.6-sol", "gpt-6-sol", "gpt-6.1-terra", "other"] {
        assert_eq!((&with(m)["instructions"], with(m)["input"].as_array().unwrap().len()), (&json!("s"), 1), "{m}");
    }
    for m in ["gpt-6.2-astra", "gpt-6.10", "gpt-7"] {
        assert_eq!((with(m).get("instructions"), &with(m)["input"][0]), (None, &json!({ "role": "developer", "content": [{ "type": "input_text", "text": "s" }] })), "{m}");
    }
}

#[tokio::test]
async fn signatures_of_gemini() {
    let of = |parts: Value, finish: Value| json!({ "response": { "candidates": [{ "content": { "parts": parts }, "finishReason": finish }] } });
    let call = |id: &str| json!({ "id": id, "name": "ls", "args": {} });
    let events = [of(json!([{ "functionCall": call("a"), "thoughtSignature": "A" }, { "functionCall": call("b") }]), json!("STOP"))];
    let m = message(&CloudCode::default(), &events).await;
    let part = |b: &Value, m: usize, p: usize| b["request"]["contents"][m]["parts"][p].clone();
    let (b, _) = body(&CloudCode::default(), ask(&m, json!({ "model": "gemini-3-pro" })));
    assert_eq!((part(&b, 1, 0)["thoughtSignature"].clone(), part(&b, 1, 1).get("thoughtSignature")), (json!("A"), None), "only the first call has one");
    let w = CloudCode::default();
    read(&w, &events, "").await;
    let mut own = m.clone();
    own["tool_calls"][0]["extra_content"]["google"]["thought_signature"] = "MINE".into();
    assert_eq!(part(&body(&w, ask(&own, json!({ "model": "gemini-3-pro" }))).0, 1, 0)["thoughtSignature"], "MINE", "what the caller sends counts first");

    // That of a text comes in a part of its own, after the text.
    let events = [of(json!([{ "text": "hello" }]), Value::Null), of(json!([{ "text": "", "thoughtSignature": "T" }]), json!("STOP"))];
    let m = message(&CloudCode::default(), &events).await;
    let (b, _) = body(&CloudCode::default(), json!({ "model": "gemini-3-pro", "messages": [{ "role": "user", "content": "x" }, m, { "role": "user", "content": "y" }] }));
    assert_eq!(part(&b, 1, 0), json!({ "text": "hello", "thoughtSignature": "T" }));
}

#[tokio::test]
async fn thinking_keeps_its_name() {
    let piece = |delta: Value| json!({ "choices": [{ "index": 0, "delta": delta }] });
    let back = |m: Value| body(&OpenAi::default(), json!({ "model": "m", "messages": [m] })).0["messages"][0].take();
    let m = message(&OpenAi::default(), &[piece(json!({ "reasoning": "a" })), piece(json!({ "reasoning": "b", "content": "x" }))]).await;
    assert_eq!((&m["reasoning_content"], &m["tworouter"]), (&json!("ab"), &json!({ "thinking_as": "reasoning" })));
    assert_eq!(back(m), json!({ "role": "assistant", "content": "x", "reasoning": "ab" }));
    let m = message(&OpenAi::default(), &[piece(json!({ "reasoning_content": "a", "content": "x" }))]).await;
    assert_eq!(back(m), json!({ "role": "assistant", "content": "x", "reasoning_content": "a" }));
    // Mistral
    let thinking = |t: &str| json!({ "type": "thinking", "thinking": [{ "type": "text", "text": t }] });
    let m = message(&OpenAi::default(), &[piece(json!({ "content": [thinking("a")] })), piece(json!({ "content": [thinking("b")] })), piece(json!({ "content": [{ "type": "text", "text": "x" }] })), piece(json!({ "content": "y" }))]).await;
    assert_eq!((&m["reasoning_content"], &m["content"]), (&json!("ab"), &json!("xy")));
    assert_eq!(back(m), json!({ "role": "assistant", "content": [thinking("ab"), { "type": "text", "text": "xy" }] }));
}

#[test]
fn marks_for_sellers_of_claude() {
    let mark = json!({ "type": "ephemeral" });
    let r = |model: &str| json!({ "model": model, "prompt_cache_key": "s1", "messages": [
        { "role": "system", "content": "s" }, { "role": "user", "content": "one" }, { "role": "assistant", "content": "a" }, { "role": "user", "content": "two" },
        { "role": "assistant", "content": null, "tool_calls": [{ "id": "a", "function": { "name": "ls" } }] }, { "role": "tool", "tool_call_id": "a", "content": "x" },
    ] });
    let (b, _) = body(&OpenRouter::default(), r("anthropic/claude-opus-5.6"));
    assert_eq!(b["prompt_cache_key"], "s1");
    let m = &b["messages"];
    assert_eq!(m[0]["content"], json!([{ "type": "text", "text": "s", "cache_control": mark }]));
    assert_eq!(m[3]["content"], json!([{ "type": "text", "text": "two", "cache_control": mark }]), "where the last request ended");
    assert_eq!(m[5], json!({ "role": "tool", "tool_call_id": "a", "content": "x", "cache_control": mark }));
    assert_eq!(b.to_string().matches("cache_control").count(), 3);
    assert!(!body(&OpenRouter::default(), r("openai/gpt-6")).0.to_string().contains("cache_control"));
    assert!(!body(&OpenAi::default(), r("claude")).0.to_string().contains("cache_control"));
    let mut own = r("anthropic/claude-opus-5.6");
    own["messages"][1]["content"] = json!([{ "type": "text", "text": "one", "cache_control": mark }]);
    assert_eq!(body(&OpenRouter::default(), own).0.to_string().matches("cache_control").count(), 1, "the caller knows better");
}

#[test]
fn what_is_refused_is_left_out() {
    let e = |t: &str| RouterError { status: Some(400), ..RouterError::new(Kind::Request, t) };
    let m = json!({ "role": "assistant", "content": "x", "thinking_blocks": [{ "type": "thinking", "thinking": "a", "signature": "s" }], "tool_calls": [{ "id": "a", "function": { "name": "ls" } }] });
    let bound = e("messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block");
    let w = Anthropic::first_party();
    let r = request(ask(&m, json!({ "model": "claude-opus-5-6", "effort": "high", "prompt_cache_key": "s1" })));
    let mut b = w.body(&account(), &r, &mut vec![]).unwrap();
    assert_eq!(w.more_headers(&b), []);
    assert!(w.mend(&r, &mut b, &bound));
    assert_eq!(b["thinking"]["block_binding"], json!({ "prefix_mismatch_behavior": "drop_block" }));
    assert_eq!(w.more_headers(&b), [("anthropic-beta", "thinking-binding-controls-2026-08-01".to_string())]);
    assert!(b["messages"].to_string().contains("signature"), "the provider decides what does not fit");
    // The next request of the conversation knows it already, others do not.
    assert!(w.body(&account(), &r, &mut vec![]).unwrap()["thinking"].get("block_binding").is_some());
    let other = request(ask(&m, json!({ "model": "claude-opus-5-6", "effort": "high", "prompt_cache_key": "s2" })));
    assert!(w.body(&account(), &other, &mut vec![]).unwrap()["thinking"].get("block_binding").is_none());
    // If that did not help, all of it goes.
    assert!(w.mend(&r, &mut b, &bound));
    assert!(!b.to_string().contains("signature") && b["thinking"] == json!({ "type": "adaptive", "display": "summarized" }), "{b}");
    assert!(!w.mend(&r, &mut b, &bound) && !w.mend(&r, &mut b, &e("`tools` is wrong")));

    let mut b = json!({ "input": [{ "type": "reasoning" }, { "role": "user" }] });
    assert!(!Responses.mend(&r, &mut b, &e("`tools` is wrong")));
    assert!(Responses.mend(&r, &mut b, &e("The encrypted content could not be verified.")));
    assert_eq!(b["input"], json!([{ "role": "user" }]));

    let w = CloudCode::default();
    let mut signed = m.clone();
    signed["tool_calls"][0]["extra_content"] = json!({ "google": { "thought_signature": "A" } });
    let r = request(ask(&signed, json!({ "model": "gemini-3-pro" })));
    let mut b = w.body(&account(), &r, &mut vec![]).unwrap();
    assert!(w.mend(&r, &mut b, &e("Corrupted thought signature.")));
    assert_eq!(b["request"]["contents"][1]["parts"][1]["thoughtSignature"], "skip_thought_signature_validator");
    assert!(!w.mend(&r, &mut b, &e("Corrupted thought signature.")), "only once");
}
