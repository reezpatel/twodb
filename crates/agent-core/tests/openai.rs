//! With a small server on this computer that gives prepared replies.
use agent_core::{
    Call, Effort, Finish, Image, Message, Model, ModelError, ModelEvent, ModelInfo, ModelRequest, OpenAi, Part, Problem, Reply, ToolInfo, Usage,
};
use futures_util::StreamExt;
use serde_json::{Map, Value, json};
use std::{collections::VecDeque, sync::{Arc, Mutex}, time::{Duration, Instant}};
use tokio::{io::{AsyncReadExt, AsyncWriteExt}, net::TcpListener};

const KEY: &str = "sk-very-secret-123";

/// What the server does with one request.
enum Do {
    /// Status with further headers, and the body.
    Send(String, String),
    /// In pieces of this many bytes, and then it closes in the middle.
    Cut(String),
    Pieces(String, usize),
    /// Sends this, and then nothing more.
    Hang(String),
    /// Closes without a word.
    Close,
}
struct Server {
    address: String,
    /// Head and body of each request.
    seen: Arc<Mutex<Vec<(String, Value)>>>,
}
impl Server {
    async fn new(all: Vec<Do>) -> Self {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}/v1", l.local_addr().unwrap());
        let seen: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
        let kept = seen.clone();
        tokio::spawn(async move {
            let mut all = VecDeque::from(all);
            while let Ok((mut c, _)) = l.accept().await {
                let mut read = vec![];
                let (head, length) = loop {
                    if c.read_buf(&mut read).await.unwrap() == 0 {
                        break (String::new(), 0);
                    }
                    let Some(at) = read.windows(4).position(|w| w == b"\r\n\r\n") else { continue };
                    let head = String::from_utf8(read[..at].to_vec()).unwrap();
                    read.drain(..at + 4);
                    let length = head.to_lowercase().lines().find_map(|l| l.strip_prefix("content-length: ")?.parse().ok()).unwrap_or(0);
                    break (head, length);
                };
                while read.len() < length {
                    c.read_buf(&mut read).await.unwrap();
                }
                kept.lock().unwrap().push((head, serde_json::from_slice(&read).unwrap_or_default()));
                let sse = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n";
                // A test ends in the middle of some of them.
                let _ = match all.pop_front().expect("one more request than expected") {
                    Do::Send(status, body) => c.write_all(format!("HTTP/1.1 {status}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}", body.len()).as_bytes()).await,
                    Do::Cut(body) => c.write_all(format!("{sse}content-length: 99999\r\n\r\n{body}").as_bytes()).await,
                    Do::Pieces(body, size) => {
                        c.set_nodelay(true).unwrap();
                        let _ = c.write_all(format!("{sse}\r\n").as_bytes()).await;
                        for p in body.as_bytes().chunks(size) {
                            let _ = c.write_all(p).await;
                            tokio::task::yield_now().await;
                        }
                        Ok(())
                    }
                    Do::Hang(body) => {
                        let _ = c.write_all(format!("{sse}\r\n{body}").as_bytes()).await;
                        tokio::spawn(async move {
                            tokio::time::sleep(Duration::from_secs(60)).await;
                            drop(c);
                        });
                        continue;
                    }
                    Do::Close => Ok(()),
                };
            }
        });
        Server { address, seen }
    }
    fn model(&self) -> OpenAi {
        OpenAi::new(&self.address, KEY).unwrap()
    }
    fn body(&self, n: usize) -> Value {
        self.seen.lock().unwrap()[n].1.clone()
    }
    fn count(&self) -> usize {
        self.seen.lock().unwrap().len()
    }
}
fn sse(all: &[Value]) -> String {
    all.iter().map(|v| format!("data: {v}\n\n")).collect()
}
fn ok(all: &[Value]) -> Do {
    Do::Send("200 OK\r\ncontent-type: text/event-stream".into(), sse(all) + "data: [DONE]\n\n")
}
fn delta(d: Value) -> Value {
    json!({ "choices": [{ "index": 0, "delta": d, "finish_reason": null }] })
}
fn finish(why: &str) -> Value {
    json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": why }] })
}
fn user(t: &str) -> Message {
    Message::User(vec![Part::Text { text: t.into() }])
}
fn request(messages: Vec<Message>) -> ModelRequest {
    ModelRequest { session: "s1".into(), model: "m".into(), system: "Be brief.".into(), messages, tools: [].into(), effort: None, max_output: None }
}
async fn read(m: &OpenAi, r: ModelRequest) -> (Vec<ModelEvent>, Option<ModelError>) {
    let mut s = match m.stream(r).await {
        Ok(s) => s,
        Err(e) => return (vec![], Some(e)),
    };
    let mut all = vec![];
    while let Some(e) = s.next().await {
        match e {
            Ok(e) => all.push(e),
            Err(e) => {
                assert!(s.next().await.is_none(), "nothing comes after an error");
                return (all, Some(e));
            }
        }
    }
    (all, None)
}
/// The events of a reply that has these pieces.
async fn events(pieces: &[Value]) -> Vec<ModelEvent> {
    let s = Server::new(vec![ok(pieces)]).await;
    let (all, e) = read(&s.model(), request(vec![user("hi")])).await;
    assert_eq!(e, None);
    assert_eq!(all.iter().filter(|e| matches!(e, ModelEvent::Finish(_))).count(), 1);
    all
}
async fn error(d: Do) -> ModelError {
    let s = Server::new(vec![d]).await;
    let e = read(&s.model(), request(vec![user("hi")])).await.1.expect("an error");
    assert!(!format!("{e} {e:?}").contains(KEY), "{e}");
    e
}
fn status(s: &str, body: Value) -> Do {
    Do::Send(format!("{s}\r\ncontent-type: application/json"), body.to_string())
}
/// Id, name and whole input of each call, and the finish.
fn calls(all: &[ModelEvent]) -> (Vec<(String, String, String)>, Finish) {
    let mut found: Vec<(String, String, String)> = vec![];
    for e in all {
        match e {
            ModelEvent::Call { index, id, name, .. } => {
                assert_eq!(*index, found.len());
                found.push((id.clone(), name.clone(), String::new()));
            }
            ModelEvent::Input { index, text } => found[*index].2 += text,
            _ => {}
        }
    }
    let Some(ModelEvent::Finish(f)) = all.last() else { panic!("{all:?}") };
    (found, *f)
}
fn call(id: &str, name: &str, input: &str) -> (String, String, String) {
    (id.into(), name.into(), input.into())
}

#[tokio::test]
async fn the_request() {
    let s = Server::new(vec![ok(&[finish("stop")])]).await;
    let more: Map<_, _> = [("thinking_blocks".to_string(), json!([{ "signature": "s" }]))].into_iter().collect();
    let c = |id: &str, more| Call { id: id.into(), name: "read".into(), input: "{\"p\":1}".into(), more };
    let signed: Map<_, _> = [("extra_content".to_string(), json!({ "g": 1 }))].into_iter().collect();
    let first = Reply { model: "m".into(), thinking: "hm".into(), calls: vec![c("a", signed), c("b", Map::new())], more, ..Reply::default() };
    let image = |d: &str| Image { kind: "image/png".into(), data: d.into() };
    let result = |id: &str, text: &str, images, failed| Message::Result { call: id.into(), name: "read".into(), text: text.into(), images, failed };
    let messages = vec![
        Message::User(vec![Part::Text { text: "look".into() }, Part::Image(image("AA"))]),
        Message::Reply(first),
        result("a", "", vec![image("BB")], false),
        result("b", "no file", vec![], true),
        Message::Reply(Reply { model: "m".into(), text: "And now?".into(), ..Reply::default() }),
        user("go on"),
    ];
    let tools = [ToolInfo { name: "read".into(), description: "Reads.".into(), input: json!({ "type": "object" }) }];
    let r = ModelRequest { tools: tools.into(), effort: Some(Effort::Max), max_output: Some(99), ..request(messages) };
    assert_eq!(read(&s.model(), r).await, (vec![ModelEvent::Finish(Finish::Stop)], None));
    let tool_call = |id: &str| json!({ "id": id, "type": "function", "function": { "name": "read", "arguments": "{\"p\":1}" } });
    let mut signed = tool_call("a");
    signed["extra_content"] = json!({ "g": 1 });
    let url = |d: &str| json!({ "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{d}") } });
    assert_eq!(s.body(0), json!({
        "model": "m", "stream": true, "stream_options": { "include_usage": true }, "prompt_cache_key": "s1", "max_tokens": 99, "reasoning_effort": "xhigh",
        "messages": [
            { "role": "system", "content": "Be brief." },
            { "role": "user", "content": [{ "type": "text", "text": "look" }, url("AA")] },
            { "role": "assistant", "content": null, "reasoning_content": "hm", "thinking_blocks": [{ "signature": "s" }], "tool_calls": [signed, tool_call("b")] },
            { "role": "tool", "tool_call_id": "a", "content": "(no output)" },
            { "role": "tool", "tool_call_id": "b", "content": "Error: no file" },
            // Only after all results.
            { "role": "user", "content": [{ "type": "text", "text": "Images in the result of `read`, call a:" }, url("BB")] },
            { "role": "assistant", "content": "And now?" },
            { "role": "user", "content": "go on" },
        ],
        "tools": [{ "type": "function", "function": { "name": "read", "description": "Reads.", "parameters": { "type": "object" } } }],
    }));
    let head = s.seen.lock().unwrap()[0].0.to_lowercase();
    assert!(head.starts_with("post /v1/chat/completions ") && head.contains(&format!("authorization: bearer {KEY}")));
}

#[tokio::test]
async fn text_and_thinking_and_usage() {
    let usage = json!({ "choices": [], "usage": { "prompt_tokens": 10, "completion_tokens": 5, "prompt_tokens_details": { "cached_tokens": 4 } } });
    let told = ModelEvent::Usage(Usage { input: Some(10), cached: Some(4), output: Some(5) });
    let all = events(&[delta(json!({ "role": "assistant", "content": "" })), delta(json!({ "reasoning_content": "hm" })), delta(json!({ "content": "Hé" })), finish("stop"), usage.clone()]).await;
    assert_eq!(all, [ModelEvent::Thinking("hm".into()), ModelEvent::Text("Hé".into()), told.clone(), ModelEvent::Finish(Finish::Stop)]);
    // In the piece with the end, or in every piece: only the last counts.
    let mut last = finish("length");
    last["usage"] = usage["usage"].clone();
    let mut early = delta(json!({ "content": "x" }));
    early["usage"] = json!({ "prompt_tokens": 1 });
    assert_eq!(events(&[early, last]).await, [ModelEvent::Text("x".into()), told, ModelEvent::Finish(Finish::Length)]);
    assert_eq!(events(&[delta(json!({ "refusal": "No." })), finish("content_filter")]).await, [ModelEvent::Text("No.".into()), ModelEvent::Finish(Finish::Refused)]);
    // `[DONE]` without a reason is an end too.
    assert_eq!(events(&[delta(json!({ "content": "x" }))]).await, [ModelEvent::Text("x".into()), ModelEvent::Finish(Finish::Stop)]);
}

#[tokio::test]
async fn calls_of_all_kinds() {
    let of = |all: Value| delta(json!({ "tool_calls": all }));
    // As OpenAI does it, two at once and mixed.
    let all = events(&[
        of(json!([{ "index": 0, "id": "a", "type": "function", "function": { "name": "ls", "arguments": "" }, "extra_content": { "g": 1 } }])),
        of(json!([{ "index": 1, "id": "b", "function": { "name": "cat", "arguments": "{\"x\"" } }])),
        of(json!([{ "index": 0, "function": { "arguments": "{}" } }, { "index": 1, "function": { "arguments": ":1}" } }])),
        finish("tool_calls"),
    ]).await;
    assert_eq!(calls(&all), (vec![call("a", "ls", "{}"), call("b", "cat", "{\"x\":1}")], Finish::Calls));
    let ModelEvent::Call { more, .. } = &all[0] else { panic!() };
    assert_eq!(Value::Object(more.clone()), json!({ "extra_content": { "g": 1 } }));
    // Without index, input as an object, and `stop` as reason.
    let all = events(&[of(json!([{ "id": "a", "function": { "name": "ls", "arguments": { "x": 1 } } }, { "id": "b", "function": { "name": "ls", "arguments": "{}" } }])), finish("stop")]).await;
    assert_eq!(calls(&all), (vec![call("a", "ls", "{\"x\":1}"), call("b", "ls", "{}")], Finish::Calls));
    // The same index for all.
    let all = events(&[of(json!([{ "index": 0, "id": "a", "function": { "name": "ls", "arguments": "{}" } }])), of(json!([{ "index": 0, "id": "b", "function": { "name": "ls", "arguments": "{}" } }])), finish("stop")]).await;
    assert_eq!(calls(&all).0, [call("a", "ls", "{}"), call("b", "ls", "{}")]);
    // Neither index nor id.
    let all = events(&[
        of(json!([{ "function": { "name": "ls", "arguments": "{\"a\"" } }])),
        of(json!([{ "function": { "arguments": ":1}" } }])),
        of(json!([{ "function": { "name": "ls", "arguments": "{}" } }])),
        finish("tool_calls"),
    ]).await;
    let (found, _) = calls(&all);
    assert_eq!((found.len(), &*found[0].2, &*found[1].2), (2, "{\"a\":1}", "{}"));
    assert!(found[0].0.starts_with("call_") && found[0].0 != found[1].0);
    // Id and name in every piece.
    let piece = |t: &str| of(json!([{ "index": 0, "id": "a", "function": { "name": "ls", "arguments": t } }]));
    assert_eq!(calls(&events(&[piece("{\"a\""), piece(":1}"), finish("tool_calls")]).await).0, [call("a", "ls", "{\"a\":1}")]);
    // The name comes later than the id.
    let all = events(&[of(json!([{ "index": 0, "id": "a" }])), of(json!([{ "index": 0, "function": { "name": "ls", "arguments": "{}" } }])), finish("tool_calls")]).await;
    assert_eq!(calls(&all).0, [call("a", "ls", "{}")]);
    // Cut off.
    assert_eq!(calls(&events(&[piece("{\"a\""), finish("length")]).await).1, Finish::Length);
}

#[tokio::test]
async fn what_has_to_go_back() {
    let block = |d: Value| delta(json!({ "thinking_blocks": [d] }));
    let all = events(&[
        block(json!({ "type": "thinking", "thinking": "a", "signature": "" })),
        block(json!({ "type": "thinking", "thinking": "b", "signature": "" })),
        block(json!({ "type": "thinking", "thinking": "", "signature": "S1" })),
        block(json!({ "type": "thinking", "thinking": "c", "signature": "S2" })),
        delta(json!({ "content": "x", "reasoning": "r", "reasoning_content": "r", "annotations": [] })),
        finish("stop"),
    ]).await;
    let more = json!({ "thinking_blocks": [{ "type": "thinking", "thinking": "ab", "signature": "S1" }, { "type": "thinking", "thinking": "c", "signature": "S2" }] });
    assert_eq!(all, [ModelEvent::Thinking("r".into()), ModelEvent::Text("x".into()), ModelEvent::More(more.as_object().unwrap().clone()), ModelEvent::Finish(Finish::Stop)]);
    // OpenRouter: the thinking goes back under the name it had.
    let detail = |d: Value| delta(json!({ "reasoning": "x", "reasoning_details": [d] }));
    let all = events(&[
        detail(json!({ "type": "reasoning.text", "index": 0, "text": "a", "id": null })),
        detail(json!({ "type": "reasoning.text", "index": 0, "text": "b", "id": "i" })),
        detail(json!({ "type": "reasoning.encrypted", "index": 1, "data": "E" })),
        detail(json!({ "type": "reasoning.encrypted", "index": 2, "data": "F" })),
        finish("stop"),
    ]).await;
    let Some(ModelEvent::More(more)) = all.iter().find(|e| matches!(e, ModelEvent::More(_))) else { panic!("{all:?}") };
    assert_eq!(more["reasoning_details"], json!([
        { "type": "reasoning.text", "index": 0, "text": "ab", "id": "i" }, { "type": "reasoning.encrypted", "index": 1, "data": "E" }, { "type": "reasoning.encrypted", "index": 2, "data": "F" },
    ]));
    let s = Server::new(vec![ok(&[finish("stop")])]).await;
    let r = Reply { model: "m".into(), text: "t".into(), thinking: "xxxx".into(), more: more.clone(), ..Reply::default() };
    read(&s.model(), request(vec![user("a"), Message::Reply(r), user("b")])).await;
    let sent = &s.body(0)["messages"][2];
    assert_eq!((&sent["reasoning"], &sent["reasoning_details"], sent.get("reasoning_content")), (&json!("xxxx"), &more["reasoning_details"], None));
}

#[tokio::test]
async fn a_server_that_does_not_stream() {
    let whole = json!({ "choices": [{ "message": { "role": "assistant", "content": null, "tool_calls": [{ "id": "a", "function": { "name": "ls", "arguments": "{}" } }] }, "finish_reason": "tool_calls" }], "usage": { "prompt_tokens": 3 } });
    let s = Server::new(vec![status("200 OK", whole)]).await;
    let (all, e) = read(&s.model(), request(vec![user("hi")])).await;
    assert_eq!((calls(&all), e), ((vec![call("a", "ls", "{}")], Finish::Calls), None));
}

#[tokio::test]
async fn any_cutting_into_pieces() {
    let body = format!(": ping\r\n\r\n{}data: [DONE]\n\n", sse(&[delta(json!({ "content": "नमस्ते 🙂" })), finish("stop")]));
    for size in [1, 2, 3, 7] {
        let s = Server::new(vec![Do::Pieces(body.clone(), size)]).await;
        assert_eq!(read(&s.model(), request(vec![user("hi")])).await.0, [ModelEvent::Text("नमस्ते 🙂".into()), ModelEvent::Finish(Finish::Stop)]);
    }
}

#[tokio::test]
async fn a_reply_that_breaks_off() {
    let begun = sse(&[delta(json!({ "content": "x" }))]);
    // Closed properly, but neither an end nor `[DONE]`.
    assert_eq!(error(Do::Pieces(begun.clone(), 1000)).await.problem, Problem::BrokeOff);
    assert_eq!(error(Do::Pieces("data: [DONE]\n\n".into(), 1000)).await.problem, Problem::BrokeOff);
    assert_eq!(error(Do::Pieces(begun.clone() + "data: {\"cho\n\n", 1000)).await.problem, Problem::BrokeOff);
    assert!(error(Do::Cut(begun)).await.problem.again());
    assert_eq!(error(Do::Close).await.problem, Problem::Network);
    // The end was told, so whatever comes after it does not matter.
    let s = Server::new(vec![Do::Cut(sse(&[delta(json!({ "content": "x" })), finish("stop")]))]).await;
    assert_eq!(read(&s.model(), request(vec![user("hi")])).await.1, None);
}

#[tokio::test]
async fn silence_is_an_error() {
    for hang in [sse(&[delta(json!({ "content": "x" }))]), String::new()] {
        let s = Server::new(vec![Do::Hang(hang)]).await;
        let start = Instant::now();
        let e = read(&s.model().silence(Duration::from_millis(300)), request(vec![user("hi")])).await.1.unwrap();
        assert_eq!(e.problem, Problem::Network);
        assert!((300..3000).contains(&start.elapsed().as_millis()));
    }
}

#[tokio::test]
async fn errors_have_their_kind() {
    let e = |code: &str, message: &str| json!({ "error": { "message": message, "type": code, "code": code } });
    for (s, body, problem) in [
        ("400 Bad Request", e("invalid_request_error", "messages.1 is wrong"), Problem::Request),
        ("400 Bad Request", e("context_length_exceeded", "x"), Problem::TooLong),
        ("400 Bad Request", e("invalid_request_error", "This model's maximum context length is 8192 tokens."), Problem::TooLong),
        ("400 Bad Request", e("invalid_request_error", "prompt is too long: 210000 tokens > 200000 maximum"), Problem::TooLong),
        ("413 Payload Too Large", json!({}), Problem::TooLong),
        ("401 Unauthorized", e("invalid_api_key", "x"), Problem::SignIn),
        ("502 Bad Gateway", e("provider_sign_in_required", "x"), Problem::SignIn),
        ("403 Forbidden", json!({ "detail": "x" }), Problem::SignIn),
        ("402 Payment Required", json!({ "error": "x" }), Problem::Empty),
        ("429 Too Many Requests", e("insufficient_quota", "x"), Problem::Empty),
        ("429 Too Many Requests", e("rate_limit_exceeded", "too many tokens per minute"), Problem::RateLimit),
        ("404 Not Found", e("model_not_found", "x"), Problem::NoModel),
        ("500 Internal Server Error", json!("x"), Problem::Server),
        ("503 Service Unavailable", json!([{ "error": { "message": "overloaded" } }]), Problem::Server),
        ("504 Gateway Timeout", json!({}), Problem::Server),
    ] {
        assert_eq!(error(status(s, body.clone())).await.problem, problem, "{s} {body}");
    }
    // Inside the stream.
    for (body, problem) in [
        (e("server_error", "x"), Problem::Server),
        (e("rate_limit_exceeded", "x"), Problem::RateLimit),
        (e("context_length_exceeded", "x"), Problem::TooLong),
        (json!({ "error": { "code": 429, "message": "x" }, "choices": [{ "delta": { "content": "" }, "finish_reason": "error" }] }), Problem::RateLimit),
        (json!({ "error": "x" }), Problem::Server),
    ] {
        let first = delta(json!({ "content": "x" }));
        assert_eq!(error(Do::Pieces(sse(&[first, body.clone()]), 1000)).await.problem, problem, "{body}");
    }
}

#[tokio::test]
async fn when_to_try_again() {
    let of = |h: &str| Do::Send(format!("429 Too Many Requests\r\n{h}"), "{}".into());
    assert_eq!(error(of("retry-after: 7")).await.retry_after, Some(Duration::from_secs(7)));
    assert_eq!(error(of("retry-after-ms: 1500")).await.retry_after, Some(Duration::from_millis(1500)));
    assert_eq!(error(of("retry-after: Wed, 21 Oct 2015 07:28:00 GMT")).await.retry_after, Some(Duration::ZERO));
    for wrong in ["retry-after: soon", "retry-after: -5", "retry-after: 1e300", "x: y"] {
        assert_eq!(error(of(wrong)).await.retry_after, None, "{wrong}");
    }
}

#[tokio::test]
async fn options_that_are_refused_are_left_out_and_remembered() {
    let refuse = |m: &str| status("400 Bad Request", json!({ "error": { "message": m } }));
    let good = || ok(&[finish("stop")]);
    let s = Server::new(vec![refuse("Unrecognized request argument: reasoning_effort"), refuse("stream_options is not allowed"), good(), good(), good()]).await;
    let m = s.model();
    let r = ModelRequest { effort: Some(Effort::Low), max_output: Some(5), ..request(vec![user("hi")]) };
    for _ in 0..2 {
        assert_eq!(read(&m, r.clone()).await.1, None);
    }
    assert_eq!(s.count(), 4);
    let has = |n: usize| ["reasoning_effort", "stream_options", "prompt_cache_key"].map(|k| s.body(n).get(k).is_some());
    // What an inspector shows is what was sent.
    assert_eq!(m.body(&r), s.body(3));
    assert_eq!([has(0), has(1), has(2), has(3)], [[true, true, true], [false, true, true], [false, false, true], [false, false, true]]);
    // Another model may take them.
    read(&m, ModelRequest { model: "other".into(), ..r.clone() }).await;
    assert_eq!(has(4), [true; 3]);
    // The newer name of `max_tokens`.
    let s = Server::new(vec![refuse("Use 'max_completion_tokens' instead."), good()]).await;
    read(&s.model(), r.clone()).await;
    assert_eq!((s.body(1).get("max_tokens"), &s.body(1)["max_completion_tokens"]), (None, &json!(5)));
    // Any other error is not tried again, and one that stays neither.
    let s = Server::new(vec![refuse("no")]).await;
    assert_eq!(read(&s.model(), r.clone()).await.1.unwrap().problem, Problem::Request);
    let s = Server::new(vec![refuse("bad effort"), refuse("bad effort")]).await;
    assert_eq!(read(&s.model(), r).await.1.unwrap().problem, Problem::Request);
    assert_eq!(s.count(), 2);
}

#[tokio::test]
async fn the_key_is_never_shown() {
    let e = error(status("400 Bad Request", json!({ "error": { "message": format!("{}Wrong key {KEY}!", "x".repeat(462)) } }))).await;
    assert!(e.message.contains("Wrong key [k") && !e.message.contains("sk-"), "{e}");
    let e = error(Do::Send("401 Unauthorized".into(), format!("Bearer {KEY} is wrong"))).await;
    assert!(e.message.contains("[key]"));
    let e = error(Do::Pieces(sse(&[json!({ "error": { "message": KEY } })]), 1000)).await;
    assert!(e.message.contains("[key]"));
    let m = OpenAi::new("https://api.example.com/v1/", KEY).unwrap();
    assert_eq!(format!("{m:?}"), "OpenAi { address: \"https://api.example.com/v1\", .. }");
    let e = OpenAi::new("https://api.example.com/v1", "sk-\nx").unwrap_err();
    assert!(!format!("{e:?}").contains("sk-"));
}

#[tokio::test]
async fn redirects_are_not_followed() {
    let other = Server::new(vec![ok(&[finish("stop")])]).await;
    let e = error(Do::Send(format!("307 Temporary Redirect\r\nlocation: {}/chat/completions", other.address), String::new())).await;
    assert_eq!((e.problem, other.count()), (Problem::Request, 0));
}

#[tokio::test]
async fn without_encryption_only_to_private_addresses() {
    let new = |a: &str| OpenAi::new(a, "k").is_ok();
    for good in ["https://api.openai.com/v1", "https://8.8.8.8", "http://127.0.0.1:1/v1", "http://192.168.1.5/v1", "http://100.69.0.1/v1", "http://[::1]:80/v1", "http://[::ffff:127.0.0.1]/v1", "http://localhost:11434/v1", "http://trinity:4000/v1"] {
        assert!(new(good), "{good}");
    }
    for bad in ["http://8.8.8.8/v1", "http://100.128.0.1/v1", "http://172.32.0.1", "http://[2001:db8::1]/v1", "http://[::ffff:8.8.8.8]/v1", "http://0x08080808/", "ftp://127.0.0.1", "api.openai.com", "", "https://u:p@x.y/v1", "https://x.y/v1?key=1"] {
        assert!(!new(bad), "{bad}");
    }
    // A name of this computer is looked up, and is fine.
    let s = Server::new(vec![ok(&[finish("stop")])]).await;
    let m = OpenAi::new(&s.address.replace("127.0.0.1", "localhost"), KEY).unwrap();
    assert_eq!(read(&m, request(vec![user("hi")])).await.1, None);
}

/// A label may have 63 letters, so this fails without asking the network. The text shows who looked it up.
#[tokio::test]
async fn names_are_looked_up_by_our_own_resolver() {
    let e = OpenAi::new(&format!("http://{}.test/v1", "a".repeat(64)), KEY).unwrap().stream(request(vec![user("hi")])).await.err().unwrap();
    assert!(e.message.contains("its name was not found"), "{e}");
}

#[tokio::test]
async fn a_web_page_is_not_an_answer() {
    let e = error(Do::Send("200 OK\r\ncontent-type: text/html".into(), "<html>".into())).await;
    assert!(e.problem == Problem::Request && e.message.contains("/v1"));
    assert_eq!(error(Do::Send("502 Bad Gateway".into(), "<html>secret stuff".into())).await.message, "The provider answered with 502.");
}

#[tokio::test]
async fn too_much_is_not_read() {
    // One line without end.
    let e = error(Do::Pieces(format!("data: {}", "x".repeat(65 << 20)), 1 << 20)).await;
    assert_eq!((e.problem, &*e.message), (Problem::Request, "The provider sent too much."));
}

#[tokio::test]
async fn what_is_known_of_models() {
    let list = json!({ "data": [
        { "id": "router", "context_window": 200_000, "max_output_tokens": 32_000, "input_modalities": ["text", "image"] },
        { "id": "open", "context_length": 9, "architecture": { "input_modalities": ["text"] }, "top_provider": { "context_length": 1000, "max_completion_tokens": 100 } },
        { "id": "vllm", "max_model_len": 4096, "name": "V" }, { "id": "none", "context_window": null, "input_modalities": [] }, { "name": "no id" },
    ] });
    let good = || ok(&[finish("stop")]);
    let s = Server::new(vec![status("200 OK", list), good(), good()]).await;
    let m = s.model();
    let info = |context, max_output, sees_images| Some(ModelInfo { context, max_output, sees_images, thinks: false });
    assert_eq!(m.info("router").await, info(Some(200_000), Some(32_000), true));
    assert_eq!(m.info("open").await, info(Some(1000), Some(100), false));
    assert_eq!(m.info("vllm").await, info(Some(4096), None, false));
    assert_eq!(m.info("none").await, info(None, None, false));
    assert_eq!(m.info("other").await, None);
    let names: Vec<_> = m.models().await.into_iter().map(|(id, name, _)| format!("{id}={name}")).collect();
    assert_eq!(names, ["router=router", "open=open", "vllm=V", "none=none"]);
    // Asked only once.
    assert_eq!(s.count(), 1);
    assert!(s.seen.lock().unwrap()[0].0.starts_with("GET /v1/models "));
    // A model that surely sees nothing gets a note instead of an image; an unknown one gets the image.
    let image = Message::User(vec![Part::Image(Image { kind: "image/png".into(), data: "AA".into() })]);
    for (n, (model, kind)) in [("open", "text"), ("none", "image_url")].into_iter().enumerate() {
        read(&m, ModelRequest { model: model.into(), ..request(vec![image.clone()]) }).await;
        assert_eq!(s.body(n + 1)["messages"][1]["content"][0]["type"], kind);
    }
    // No list is no problem, and is not asked for each time.
    let s = Server::new(vec![status("404 Not Found", json!({}))]).await;
    let m = s.model();
    assert_eq!((m.info("a").await, m.models().await, s.count()), (None, vec![], 1));
}

#[tokio::test]
async fn what_is_left() {
    let told = json!({ "connection": "claude", "quotas": [{ "name": "Week", "unit": "percent", "used": 42.5, "limit": 100.0, "left": 57.5, "resets": 9 }], "checked": 5, "problem": "refused secret-key" });
    let s = Server::new(vec![
        status("200 OK", told),
        status("404 Not Found", json!({ "error": { "code": "not_found", "message": "x" } })),
        status("200 OK", json!("<html>")),
        status("500 Internal Server Error", json!({ "error": { "message": "down" } })),
    ])
    .await;
    let m = OpenAi::new(&s.address, "secret-key").unwrap();
    let q = m.quota("claude/a b&c").await.unwrap().unwrap();
    assert!(s.seen.lock().unwrap()[0].0.starts_with("GET /v1/quotas?model=claude%2Fa+b%26c "), "{}", s.seen.lock().unwrap()[0].0);
    assert_eq!((q.account.as_str(), q.limits[0].left, q.limits[0].unit.as_str(), q.checked, q.problem.as_deref()), ("claude", Some(57.5), "percent", Some(5), Some("refused [key]")));
    // Other providers.
    assert_eq!(m.quota("a").await.unwrap(), None);
    assert_eq!(m.quota("a").await.unwrap(), None);
    assert_eq!(m.quota("a").await.unwrap_err().message, "The provider answered: down");
}
