//! A real agent talks through the real plugin to providers that are made up, but as strict as the real ones.
//! TwoRouter forgets everything after each request here, as if it was started again.
use agent_core::{
    Store as _,
    Agents, Effort, End, Image, Item, MemoryStore, Message, Model, ModelError, ModelEvent, ModelRequest, OpenAi, Output, Part, Problem, Reply, Settings as Session, Tool,
    ToolCx, ToolInfo,
};
use axum::{Router, body::Body, extract::Request, response::Response};
use futures_util::StreamExt;
use serde_json::{Value, json};
use std::{collections::{HashMap, HashSet, hash_map::DefaultHasher}, hash::{Hash, Hasher}, sync::{Arc, LazyLock, Mutex}, time::Duration};
use twodb_kernel::SignedIn;
use twodb_sdk::{HttpRequest, Id, http_types::HeaderMap};
use twodb_sdk_test::{TestKernel, user};
use tworouter::{TwoRouter, use_registry};
use tworouter_api::CreateConnection;
use tworouter_core::{Account, ChatRequest, Provider, Registry, RouterError, Settings, auth, models, wire::{self, Decode, Wire}};

/// Remembers nothing from one request to the next.
struct Fresh(fn() -> Box<dyn Wire>);
impl Wire for Fresh {
    fn path(&self) -> &'static str {
        (self.0)().path()
    }
    fn headers(&self) -> &'static [(&'static str, &'static str)] {
        (self.0)().headers()
    }
    fn body(&self, a: &Account, r: &ChatRequest, ignored: &mut Vec<String>) -> tworouter_core::Result<Value> {
        (self.0)().body(&Account { account_id: Some("project".into()), ..a.clone() }, r, ignored)
    }
    fn more_headers(&self, body: &Value) -> Vec<(&'static str, String)> {
        (self.0)().more_headers(body)
    }
    fn maker(&self, provider: &str, model: &str) -> String {
        (self.0)().maker(provider, model)
    }
    fn mend(&self, r: &ChatRequest, body: &mut Value, e: &RouterError) -> bool {
        (self.0)().mend(r, body, e)
    }
    fn decoder(&self) -> Box<dyn Decode> {
        (self.0)().decoder()
    }
}

/// What the providers remember.
#[derive(Default)]
struct World {
    /// What was cached, by its beginning.
    cached: HashSet<u64>,
    /// What a provider wrote, by the id of a call in it.
    wrote: HashMap<String, Vec<Value>>,
    /// Path and body of each request, and the status of the answer.
    seen: Vec<(String, Value, u16)>,
}
static WORLD: LazyLock<Mutex<World>> = LazyLock::new(Mutex::default);

fn hash(v: &[Value]) -> u64 {
    let mut h = DefaultHasher::new();
    v.iter().for_each(|v| v.to_string().hash(&mut h));
    h.finish()
}
fn unmarked(v: &Value) -> Value {
    let mut v = v.clone();
    v.as_object_mut().map(|v| v.remove("cache_control"));
    v
}
fn list(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}
type Answer = Result<Vec<Value>, (u16, String)>;
fn refused(why: impl Into<String>) -> (u16, String) {
    (400, why.into())
}
/// An answer that the last text of the user asks for.
fn on_purpose(last: &str) -> Option<Answer> {
    let e = |status, v: Value| Some(Err((status, v.to_string())));
    match last {
        "too long" => e(400, json!({ "type": "error", "error": { "type": "invalid_request_error", "message": "prompt is too long: 210000 tokens > 200000 maximum" } })),
        "empty" => e(400, json!({ "type": "error", "error": { "type": "invalid_request_error", "message": "Your credit balance is too low to access the Anthropic API." } })),
        "sign in" => e(401, json!({ "type": "error", "error": { "type": "authentication_error", "message": "invalid x-api-key" } })),
        "limit" => e(429, json!({ "type": "error", "error": { "type": "rate_limit_error", "message": "Too many tokens per minute" } })),
        "full" => e(529, json!({ "type": "error", "error": { "type": "overloaded_error", "message": "Overloaded" } })),
        "no model" => e(404, json!({ "type": "error", "error": { "type": "not_found_error", "message": "model: x" } })),
        "wrong" => e(400, json!({ "type": "error", "error": { "type": "invalid_request_error", "message": "tools.0: wrong" } })),
        "full later" => Some(Ok(vec![json!({ "type": "message_start", "message": {} }), json!({ "type": "error", "error": { "type": "overloaded_error", "message": "Overloaded" } })])),
        "limit later" => Some(Ok(vec![json!({ "type": "message_start", "message": {} }), json!({ "type": "error", "error": { "type": "rate_limit_error", "message": "slow down, try again in 9s" } })])),
        "broken" => Some(Ok(vec![json!({ "type": "message_start", "message": {} })])),
        _ => None,
    }
}

/// Signs each thinking with everything before it, as Claude does it, and wants all of it back.
fn claude(w: &mut World, headers: &HeaderMap, b: &Value) -> Answer {
    if headers.get("x-api-key").is_none_or(|k| k != "good") {
        return Err((401, "bad key".into()));
    }
    let messages = list(&b["messages"]);
    let last = messages.last().and_then(|m| m["content"].as_array()?.last()).map(|p| p["text"].as_str().unwrap_or_default().to_string()).unwrap_or_default();
    if let Some(a) = on_purpose(&last) {
        return a;
    }
    let drops = b["thinking"]["block_binding"]["prefix_mismatch_behavior"] == "drop_block";
    if drops && headers.get("anthropic-beta").is_none_or(|v| !v.to_str().unwrap().contains("thinking-binding-controls-2026-08-01")) {
        return Err(refused("thinking.adaptive.block_binding: Extra inputs are not permitted"));
    }
    if b["thinking"]["type"] != "adaptive" {
        return Err(refused("thinking.type: use adaptive"));
    }
    if b.to_string().matches("cache_control").count() > 4 {
        return Err(refused("A maximum of 4 blocks with cache_control may be provided."));
    }
    let mut before: Vec<Value> = list(&b["tools"]).into_iter().chain(list(&b["system"])).collect();
    let (mut read, mut write) = (0, vec![]);
    let mut asked: Vec<String> = vec![];
    for (i, m) in messages.iter().enumerate() {
        let content = list(&m["content"]);
        let of = |kind: &str, id: &str| content.iter().filter(|p| p["type"] == kind).map(|p| p[id].as_str().unwrap().to_string()).collect::<Vec<_>>();
        if of("tool_result", "tool_use_id") != asked {
            return Err(refused(format!("messages.{i}: `tool_use` ids were found without `tool_result` blocks")));
        }
        asked = of("tool_use", "id");
        // As it was written: nothing changed, nothing missing.
        if let Some(wrote) = asked.first().and_then(|id| w.wrote.get(id))
            && !drops && *wrote != content.iter().map(unmarked).collect::<Vec<_>>()
        {
            return Err(refused(format!("messages.{i}: `thinking` blocks cannot be modified")));
        }
        before.push(m["role"].clone());
        for (j, p) in content.iter().enumerate() {
            let signed = p["signature"].as_str().or(p["data"].as_str());
            if signed.is_some_and(|s| s != format!("s{}", hash(&before))) && !drops {
                return Err(refused(format!(
                    "messages.{i}.content.{j}: Invalid `signature` in `thinking` block. The block is bound to a different conversation. Remove the block, or set `thinking.block_binding.prefix_mismatch_behavior` to \"drop_block\"."
                )));
            }
            before.push(unmarked(p));
            if w.cached.contains(&hash(&before)) {
                read = before.len();
            }
            if p.get("cache_control").is_some() {
                write.push(hash(&before));
            }
        }
    }
    w.cached.extend(write);

    let round = messages.iter().filter(|m| m["role"] == "assistant").count();
    before.push("assistant".into());
    let mut content = vec![];
    let mut add = |mut v: Value| {
        let sign = format!("s{}", hash(&before));
        match v["type"].as_str() {
            Some("thinking") => v["signature"] = sign.into(),
            Some("redacted_thinking") => v["data"] = sign.into(),
            _ => {}
        }
        before.push(v.clone());
        content.push(v);
    };
    let thinking = |t: &str| json!({ "type": "thinking", "thinking": t });
    let call = |n: usize, name: &str| json!({ "type": "tool_use", "id": format!("toolu_{}_{n}", hash(&[b["system"].clone(), round.into()])), "name": name, "input": { "n": n } });
    match round {
        0 => {
            add(thinking(""));
            add(json!({ "type": "text", "text": "Ich schaue 🔎 " }));
            add(thinking("two things"));
            add(json!({ "type": "redacted_thinking" }));
            add(call(1, "look"));
            add(thinking("and the other"));
            add(call(2, "photo"));
        }
        1 | 2 => {
            add(thinking("once more"));
            add(call(1, "look"));
        }
        _ => {
            add(thinking("all there"));
            add(json!({ "type": "text", "text": "Done." }));
        }
    }
    if let Some(id) = content.iter().find_map(|p| p["id"].as_str()) {
        w.wrote.insert(id.into(), content.clone());
    }
    let all = before.len() - content.len() - 1;
    let mut out = vec![json!({ "type": "message_start", "message": { "usage": { "input_tokens": all - read, "cache_read_input_tokens": read, "cache_creation_input_tokens": 0 } } })];
    for (i, p) in content.iter().enumerate() {
        let (mut start, mut deltas) = (p.clone(), vec![]);
        match p["type"].as_str().unwrap() {
            "thinking" => {
                (start["thinking"], start["signature"]) = ("".into(), "".into());
                let t = p["thinking"].as_str().unwrap();
                deltas.extend(t.split_inclusive(' ').map(|t| json!({ "type": "thinking_delta", "thinking": t })));
                deltas.push(json!({ "type": "signature_delta", "signature": p["signature"] }));
            }
            "text" => {
                start["text"] = "".into();
                deltas.extend(p["text"].as_str().unwrap().split_inclusive(' ').map(|t| json!({ "type": "text_delta", "text": t })));
            }
            "tool_use" => {
                start["input"] = json!({});
                deltas.push(json!({ "type": "input_json_delta", "partial_json": p["input"].to_string() }));
            }
            _ => {}
        }
        out.push(json!({ "type": "content_block_start", "index": i, "content_block": start }));
        out.extend(deltas.into_iter().map(|d| json!({ "type": "content_block_delta", "index": i, "delta": d })));
        out.push(json!({ "type": "content_block_stop", "index": i }));
    }
    let why = if content.iter().any(|p| p["type"] == "tool_use") { "tool_use" } else { "end_turn" };
    out.push(json!({ "type": "message_delta", "delta": { "stop_reason": why }, "usage": { "output_tokens": 9 } }));
    Ok(out)
}

fn codex(w: &mut World, headers: &HeaderMap, b: &Value) -> Answer {
    let input = list(&b["input"]);
    let key = b["prompt_cache_key"].as_str().unwrap_or_default();
    if key.is_empty() || headers.get("session-id").is_none_or(|v| v != key) || b["store"] != false || b["include"] != json!(["reasoning.encrypted_content"]) {
        return Err(refused("this is not how Codex asks"));
    }
    let of = |kind: &str| input.iter().filter(|i| i["type"] == kind).map(|i| i["call_id"].as_str().unwrap()).collect::<Vec<_>>();
    if of("function_call") != of("function_call_output") {
        return Err(refused("No tool output found"));
    }
    // Everything it wrote must be there in a row. Text comes back in a shorter form.
    for wrote in w.wrote.iter().filter(|(id, _)| of("function_call").contains(&&***id)).map(|(_, all)| all) {
        if !input.windows(wrote.len()).any(|i| i == wrote) {
            return Err(refused("the thinking is not where it was"));
        }
    }
    let round = input.windows(2).filter(|i| i[0]["type"] == "function_call" && i[1]["type"] == "function_call_output").count();
    let own = |n: usize| hash(&[b["prompt_cache_key"].clone(), round.into(), n.into()]);
    let thought = |n: usize| json!({ "type": "reasoning", "id": format!("rs_{}", own(n)), "summary": [{ "type": "summary_text", "text": "hm" }], "encrypted_content": format!("e{}", own(n)) });
    let call = |n: usize, name: &str| json!({ "type": "function_call", "call_id": format!("call_{}", own(n)), "name": name, "arguments": "{\"n\":1}" });
    let say = |t: &str, phase: &str| json!({ "role": "assistant", "content": t, "phase": phase });
    let all = match round {
        0 => vec![thought(1), say("Ich schaue 🔎", "commentary"), thought(2), call(1, "look"), call(2, "photo")],
        1 => vec![thought(1), call(1, "look"), thought(2), call(2, "look")],
        _ => vec![thought(1), say("Done.", "final_answer")],
    };
    if let Some(id) = all.iter().find_map(|i| i["call_id"].as_str()) {
        w.wrote.insert(id.into(), all.clone());
    }
    let mut out = vec![];
    for (at, i) in all.iter().enumerate() {
        let mut i = i.clone();
        if let Some(t) = i["content"].as_str().map(String::from) {
            i = json!({ "type": "message", "role": "assistant", "phase": i["phase"], "content": [] });
            out.push(json!({ "type": "response.output_item.added", "output_index": at, "item": i }));
            out.push(json!({ "type": "response.output_text.delta", "output_index": at, "delta": t }));
        }
        out.push(json!({ "type": "response.output_item.done", "output_index": at, "item": i }));
    }
    out.push(json!({ "type": "response.completed", "response": { "status": "completed", "usage": { "input_tokens": 100, "input_tokens_details": { "cached_tokens": 60 }, "output_tokens": 5 } } }));
    Ok(out)
}

/// Every call must have the signature it came with, as with Gemini 3.
fn gemini(_: &mut World, _: &HeaderMap, b: &Value) -> Answer {
    let contents = list(&b["request"]["contents"]);
    let parts: Vec<_> = contents.iter().flat_map(|c| list(&c["parts"])).collect();
    let calls: Vec<_> = parts.iter().filter(|p| p.get("functionCall").is_some()).collect();
    let given = |id: &str| (!id.ends_with("_b")).then(|| format!("sign of {id}"));
    for p in &calls {
        if p["thoughtSignature"].as_str() != given(p["functionCall"]["id"].as_str().unwrap()).as_deref() {
            return Err(refused("Function call is missing a thought_signature in functionCall parts."));
        }
    }
    let round = contents.iter().filter(|c| c["role"] == "model").count();
    let call = |id: String, name: &str| {
        let mut p = json!({ "functionCall": { "id": id, "name": name, "args": { "n": 1 } } });
        given(&id).map(|s| p["thoughtSignature"] = s.into());
        p
    };
    let parts = match round {
        0 => vec![json!({ "text": "hm", "thought": true }), json!({ "text": "Ich schaue" }), call("g0_a".into(), "look"), call("g0_b".into(), "photo")],
        1 | 2 => vec![call(format!("g{round}_a"), "look")],
        _ => vec![json!({ "text": "Done.", "thoughtSignature": "end" })],
    };
    Ok(vec![json!({ "response": { "candidates": [{ "content": { "parts": parts }, "finishReason": "STOP" }], "usageMetadata": { "promptTokenCount": 10, "candidatesTokenCount": 2 } } })])
}

/// Like many servers with the API of OpenAI, it refuses what it does not know.
fn plain(_: &mut World, _: &HeaderMap, b: &Value) -> Answer {
    let known = |v: &Value, all: &[&str]| v.as_object().unwrap().keys().find(|k| !all.contains(&&***k)).cloned();
    for m in list(&b["messages"]) {
        let calls = list(&m["tool_calls"]);
        let other = calls.iter().find_map(|c| known(c, &["id", "type", "function"]));
        if let Some(k) = known(&m, &["role", "content", "tool_calls", "tool_call_id"]).or(other) {
            return Err(refused(format!("Unrecognized field: {k}")));
        }
    }
    Ok(vec![json!({ "choices": [{ "delta": { "content": "Done." }, "finish_reason": "stop" }] })])
}

async fn provider(r: Request) -> Response {
    let (head, body) = r.into_parts();
    let b: Value = serde_json::from_slice(&axum::body::to_bytes(body, 1 << 24).await.unwrap()).unwrap_or_default();
    let path = head.uri.path().to_string();
    let reply = |status: u16, kind: &str| Response::builder().status(status).header("content-type", kind.to_string()).header("retry-after", "7");
    if path == "/claude/v1/models" {
        let one = |id: &str, sees: bool| json!({ "id": id, "display_name": "Opus", "max_input_tokens": 1_000_000, "max_tokens": 128_000, "capabilities": { "image_input": { "supported": sees } } });
        return reply(200, "application/json").body(json!({ "data": [one("claude-opus-5-6", true), one("claude-blind-5", false)] }).to_string().into()).unwrap();
    }
    let mut w = WORLD.lock().unwrap();
    let answer = match &*path {
        "/claude/v1/messages" => claude(&mut w, &head.headers, &b),
        "/codex/responses" => codex(&mut w, &head.headers, &b),
        "/gemini/v1internal:streamGenerateContent" => gemini(&mut w, &head.headers, &b),
        "/plain/chat/completions" => plain(&mut w, &head.headers, &b),
        _ => Err((404, "nothing here".into())),
    };
    w.seen.push((path, b.clone(), answer.as_ref().err().map_or(200, |e| e.0)));
    match answer {
        Err((status, why)) => {
            let e = serde_json::from_str(&why).unwrap_or_else(|_| json!({ "error": { "type": "invalid_request_error", "message": why } }));
            reply(status, "application/json").body(e.to_string().into()).unwrap()
        }
        Ok(events) => {
            let slow = b.to_string().contains("take your time");
            let all = futures_util::stream::iter(events.into_iter().enumerate()).then(move |(i, e)| async move {
                if slow && i == 1 {
                    tokio::time::sleep(Duration::from_secs(22)).await;
                }
                Ok::<_, std::io::Error>(format!("data: {e}\n\n"))
            });
            reply(200, "text/event-stream").body(Body::from_stream(all)).unwrap()
        }
    }
}

/// Serves something on a port of this computer, and gives the address.
async fn serve(all: Router) -> String {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, all).await.unwrap() });
    url
}
/// The plugin on a real port, with an account of each provider.
async fn router() -> String {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        let of = |id: &'static str, wire: fn() -> Box<dyn Wire>| Provider::new(id, id, "").models_dev(None).wire(Fresh(wire));
        let known = |all: &'static [(&'static str, Option<u64>)]| models::Known(all);
        use_registry(Registry::standard(&Settings::default())
            .with(of("claude", || Box::new(wire::Anthropic::first_party())).auth(auth::XApiKey).list(models::AnthropicList))
            .with(of("codex", || Box::new(wire::Responses)).list(known(&[("gpt-6-sol", Some(272_000))])).public_list())
            .with(of("plain", || Box::new(wire::OpenAi::default())).list(known(&[("some", None)])).public_list().quota(Left))
            .with(of("gemini", || Box::new(wire::CloudCode::default())).list(known(&[("gemini-3-pro", None)])).public_list()));
    });
    let fake = serve(Router::new().fallback(provider)).await;
    let t = Arc::new(TestKernel::start(|k| k.private_hosts(vec!["127.0.0.1".into()]).plugin::<TwoRouter>()).await);
    for id in ["claude", "codex", "gemini", "plain"] {
        let c = CreateConnection {
            name: id.into(),
            provider: id.into(),
            base_url: Some(format!("{fake}/{id}")),
            fields: [("api_key".to_string(), "good".to_string())].into(),
            default_model: None,
        };
        assert_eq!(t.as_user("asha").call(c).await.unwrap().warning, None);
    }
    let plugin = move |r: Request| {
        let t = t.clone();
        async move {
            let (head, body) = r.into_parts();
            let r = HttpRequest {
                method: head.method,
                path: head.uri.path().into(),
                query: head.uri.query().unwrap_or_default().into(),
                headers: head.headers,
                browser_credential: None,
                body: body.into_data_stream().map(|b| b.map_err(|e| twodb_sdk::prelude::Error::new("body", e.to_string()))).boxed(),
            };
            let by = SignedIn::ApiKey { key: Id::derived("key", "1"), user: user("asha") };
            let reply = t.kernel().http_from_outside("tworouter", by, t.workspace().id(), r).await.unwrap();
            let mut out = Response::new(Body::from_stream(reply.body.map(|b| b.map_err(|e| std::io::Error::other(e.message)))));
            (*out.status_mut(), *out.headers_mut()) = (reply.status, reply.headers);
            out
        }
    };
    serve(Router::new().fallback(plugin)).await + "/v1"
}

struct Left;
#[async_trait::async_trait]
impl tworouter_core::quota::ReadQuota for Left {
    async fn read(&self, _: tworouter_core::Live<'_>) -> tworouter_core::Result<Vec<tworouter_core::Quota>> {
        use tworouter_core::{Quota, Unit};
        Ok(vec![
            Quota { name: "Week".into(), unit: Unit::Percent, used: Some(42.0), limit: Some(100.0), left: Some(58.0), resets: Some(9) },
            Quota { name: "Balance".into(), unit: Unit::Usd, used: None, limit: None, left: Some(1.5), resets: None },
        ])
    }
}

struct Look(&'static str);
#[async_trait::async_trait]
impl Tool for Look {
    fn info(&self) -> ToolInfo {
        ToolInfo { name: self.0.into(), description: "Looks.".into(), input: json!({ "type": "object", "properties": { "n": { "type": "integer" } } }) }
    }
    async fn run(&self, cx: ToolCx, _: Value) -> Output {
        let images = if self.0 == "photo" { vec![Image { kind: "image/png".into(), data: "REVG".into() }] } else { vec![] };
        Output { images, ..Output::text(format!("result of {}", cx.call)) }
    }
}
fn settings(model: &str, system: &str) -> Session {
    let mut s = Session::new(model, system).tool(Look("look")).tool(Look("photo"));
    s.effort = Some(Effort::High);
    s
}
fn requests(path: &str, has: &str) -> Vec<(Value, u16)> {
    WORLD.lock().unwrap().seen.iter().filter(|s| s.0.starts_with(path) && s.1.to_string().contains(has)).map(|s| (s.1.clone(), s.2)).collect()
}

/// One long turn, and a second one after the agent was started again too.
async fn works(url: &str, model: &str, system: &str) -> (Vec<Reply>, Agents, String) {
    let store = Arc::new(MemoryStore::new());
    let start = || Agents::builder(store.clone(), Arc::new(OpenAi::new(url, "key").unwrap())).build();
    let agents = start();
    let agent = agents.create("x", settings(model, system)).await.unwrap();
    let id = agent.id().to_string();
    assert_eq!(agent.prompt_text("Look around.").await.unwrap().end().await.unwrap(), Some(End::Done));
    drop((agent, agents));
    let agents = start();
    let agent = agents.open(&id, settings(model, system)).await.unwrap();
    assert_eq!(agent.prompt_text("And again?").await.unwrap().end().await.unwrap(), Some(End::Done));
    let all = store.entries(&id, 0).await.unwrap().into_iter().filter_map(|e| if let Item::Reply(r) = e.item { Some(r) } else { None }).collect();
    (all, agents, id)
}

#[tokio::test(flavor = "multi_thread")]
async fn claude_gets_all_its_thinking_back() {
    let url = router().await;
    let (replies, agents, id) = works(&url, "claude/claude-opus-5-6", "Be the first.").await;
    assert_eq!(replies.iter().map(|r| r.calls.len()).collect::<Vec<_>>(), [2, 1, 1, 0, 0]);
    assert_eq!((&*replies[0].text, &*replies[3].text), ("Ich schaue 🔎 ", "Done."));
    assert_eq!(replies[0].more["thinking_blocks"].as_array().unwrap().len(), 4);
    let all = requests("/claude", "Be the first.");
    assert_eq!(all.iter().map(|r| r.1).collect::<Vec<_>>(), [200; 5], "nothing was refused");
    // Each round finds all of the one before.
    let cached: Vec<_> = replies.iter().map(|r| (r.usage.cached.unwrap_or(0), r.usage.input.unwrap())).collect();
    assert_eq!(cached[0].0, 0);
    for two in cached.windows(2) {
        assert_eq!(two[1].0, two[0].1, "{cached:?}");
    }
    let image = json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "REVG" } });
    assert!(all[1].0["messages"][2]["content"].as_array().unwrap().iter().any(|p| unmarked(p) == image));

    // Now the instructions are other ones, so the signatures do not fit any more.
    let agent = agents.open(&id, settings("claude/claude-opus-5-6", "Be the second.")).await.unwrap();
    assert_eq!(agent.prompt_text("Still there?").await.unwrap().end().await.unwrap(), Some(End::Done));
    let all = requests("/claude", "Be the second.");
    assert_eq!(all.iter().map(|r| r.1).collect::<Vec<_>>(), [400, 200], "{all:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn codex_gets_all_its_thinking_back() {
    let url = router().await;
    let (replies, ..) = works(&url, "codex/gpt-6-sol", "Be a codex.").await;
    assert_eq!(replies.iter().map(|r| r.calls.len()).collect::<Vec<_>>(), [2, 2, 0, 0]);
    assert_eq!(replies[1].usage.cached, Some(60));
    let all = requests("/codex", "Be a codex.");
    assert_eq!(all.iter().map(|r| r.1).collect::<Vec<_>>(), [200; 4], "{all:?}");
    let keys: HashSet<_> = all.iter().map(|r| r.0["prompt_cache_key"].to_string()).collect();
    assert_eq!(keys.len(), 1, "always the same");
    assert_eq!(all[3].0.to_string().matches("encrypted_content\":\"e").count(), 5, "that of the last reply too");
}

#[tokio::test(flavor = "multi_thread")]
async fn gemini_gets_its_signatures_back() {
    let url = router().await;
    let (replies, ..) = works(&url, "gemini/gemini-3-pro", "Be a gem.").await;
    assert_eq!(replies.iter().map(|r| r.calls.len()).collect::<Vec<_>>(), [2, 1, 1, 0, 0]);
    let all = requests("/gemini", "Be a gem.");
    assert_eq!(all.iter().map(|r| r.1).collect::<Vec<_>>(), [200; 5], "{all:?}");
    assert!(all[4].0.to_string().contains(r#""thoughtSignature":"end""#), "that of a text too");
}

fn request(model: &str, system: &str, messages: Vec<Message>) -> ModelRequest {
    ModelRequest { session: "s".into(), model: model.into(), system: system.into(), messages, tools: Arc::new([]), effort: Some(Effort::High), max_output: None }
}
fn says(text: &str) -> Message {
    Message::User(vec![Part::Text { text: text.into() }])
}
async fn ask(m: &OpenAi, r: ModelRequest) -> Result<Vec<ModelEvent>, ModelError> {
    m.stream(r).await?.collect::<Vec<_>>().await.into_iter().collect()
}

/// The same name of a model can lead to another account later. The agent does not see that and sends everything.
#[tokio::test(flavor = "multi_thread")]
async fn thinking_of_others_is_left_out() {
    let url = router().await;
    let m = OpenAi::new(&url, "key").unwrap();
    let (opus, sol, pro) = ("claude/claude-opus-5-6", "codex/gpt-6-sol", "gemini/gemini-3-pro");
    for (from, to) in [(opus, sol), (sol, pro), (pro, opus), (opus, "plain/some"), (sol, "plain/some"), (pro, "plain/some")] {
        let system = format!("From {from} to {to}.");
        let (replies, ..) = works(&url, from, &system).await;
        let mut messages = vec![says("Look around.")];
        for r in replies {
            let results: Vec<_> = r.calls.iter().map(|c| Message::Result { call: c.id.clone(), name: c.name.clone(), text: "ok".into(), images: vec![], failed: false }).collect();
            messages.push(Message::Reply(r));
            messages.extend(results);
        }
        messages.push(says("Go on."));
        // What the other one wrote is not checked by this one.
        WORLD.lock().unwrap().wrote.clear();
        let done = ask(&m, request(to, &system, messages)).await;
        // Gemini wants a signature, and gets the word for "there is none".
        let path = format!("/{}", to.split('/').next().unwrap());
        let sent = requests(&path, &system).pop().unwrap().0.to_string();
        assert!(!["\"signature\"", "encrypted_content\":", "sign of", "redacted", "tworouter\":"].iter().any(|w| sent.contains(w)), "{sent}");
        if path == "/gemini" {
            assert!(sent.contains("skip_thought_signature_validator"));
        } else {
            assert!(done.is_ok(), "{done:?}");
        }
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_agent_understands_what_went_wrong() {
    let url = router().await;
    let m = OpenAi::new(&url, "key").unwrap();
    let wrong = async |model: &str, text: &str| {
        let e = ask(&m, request(model, "x", vec![says(text)])).await.expect_err(text);
        (e.problem, e.retry_after.map(|t| t.as_secs()))
    };
    let opus = "claude/claude-opus-5-6";
    assert_eq!(wrong(opus, "too long").await.0, Problem::TooLong);
    assert_eq!(wrong(opus, "empty").await.0, Problem::Empty);
    assert_eq!(wrong(opus, "limit").await, (Problem::RateLimit, Some(7)));
    assert_eq!(wrong(opus, "full").await, (Problem::Server, Some(7)));
    assert_eq!(wrong(opus, "no model").await.0, Problem::NoModel);
    assert_eq!(wrong(opus, "wrong").await.0, Problem::Request);
    assert_eq!(wrong(opus, "full later").await.0, Problem::Server);
    assert_eq!(wrong(opus, "limit later").await, (Problem::RateLimit, Some(9)));
    assert!(wrong(opus, "broken").await.0.again());
    assert_eq!(wrong("nobody/x", "hi").await.0, Problem::NoModel);
    assert_eq!(wrong(opus, &"x".repeat(33 << 20)).await.0, Problem::TooLong);
    assert_eq!(wrong(opus, "sign in").await.0, Problem::SignIn);
}

#[tokio::test(flavor = "multi_thread")]
async fn the_agent_knows_the_models() {
    let m = OpenAi::new(&router().await, "key").unwrap();
    let info = m.info("claude/claude-opus-5-6").await.unwrap();
    assert_eq!((info.context, info.max_output, info.sees_images), (Some(1_000_000), Some(128_000), true));
    assert!(!m.info("claude/claude-blind-5").await.unwrap().sees_images);
    assert_eq!(m.info("codex/gpt-6-sol").await.unwrap().context, Some(272_000));
    assert_eq!(m.info("gemini/gemini-3-pro").await.unwrap().context, None, "not known is not a guess");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "takes 22 seconds"]
async fn a_long_silence_is_no_silence() {
    let m = OpenAi::new(&router().await, "key").unwrap().silence(Duration::from_secs(18));
    ask(&m, request("claude/claude-opus-5-6", "Slowly.", vec![says("take your time")])).await.unwrap();
}


#[tokio::test(flavor = "multi_thread")]
async fn the_agent_knows_what_is_left() {
    let m = OpenAi::new(&router().await, "").unwrap();
    let q = m.quota("plain/some").await.unwrap().unwrap();
    assert_eq!((q.account.as_str(), q.checked.is_some(), &q.problem), ("plain", true, &None));
    let all: Vec<_> = q.limits.iter().map(|l| (l.name.as_str(), l.unit.as_str(), l.used, l.limit, l.left, l.resets)).collect();
    assert_eq!(all, [("Week", "percent", Some(42.0), Some(100.0), Some(58.0), Some(9)), ("Balance", "usd", None, None, Some(1.5), None)]);
    let none = m.quota("claude/some").await.unwrap().unwrap();
    assert_eq!((none.account.as_str(), none.limits.len(), none.checked, none.problem), ("claude", 0, None, None));
    assert_eq!(m.quota("nobody").await.unwrap(), None);
}
