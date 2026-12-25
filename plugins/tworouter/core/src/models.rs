//! Which models an account has.
use crate::{Kind, Live, Result, RouterError, now, provider::{get, json, post}};
use async_trait::async_trait;
use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::sync::Mutex;
use twodb_http::Http;

/// Prices are in US dollars for a million tokens.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Model {
    pub id: String,
    pub name: Option<String>,
    pub context: Option<u64>,
    pub max_output: Option<u64>,
    pub thinks: bool,
    pub efforts: Vec<String>,
    /// `text`, `image`, `audio`, ..
    pub input: Vec<String>,
    pub output: Vec<String>,
    pub price_input: Option<f64>,
    pub price_output: Option<f64>,
    pub price_cached: Option<f64>,
}
impl Model {
    pub fn named(id: impl Into<String>) -> Self {
        Model { id: id.into(), ..Self::default() }
    }
}

#[async_trait]
pub trait ListModels: Send + Sync {
    async fn list(&self, live: Live<'_>) -> Result<Vec<Model>>;
}

/// `/models`, with what OpenRouter and others add to it.
pub struct OpenAiList;
#[async_trait]
impl ListModels for OpenAiList {
    async fn list(&self, live: Live<'_>) -> Result<Vec<Model>> {
        // A public list may refuse a missing key, but a wrong one is found when it is used.
        read_list(&json(live.signed(get(live.http, &live.account.url("/models"))?)?).await?)
    }
}
pub struct AnthropicList;
#[async_trait]
impl ListModels for AnthropicList {
    async fn list(&self, live: Live<'_>) -> Result<Vec<Model>> {
        let r = get(live.http, &live.account.url("/v1/models?limit=1000"))?.header("anthropic-version", "2023-06-01");
        read_list(&json(live.signed(r)?).await?)
    }
}

/// What is known of models of a provider that gives no list: the id and the size of the context.
pub struct Known(pub &'static [(&'static str, Option<u64>)]);
#[async_trait]
impl ListModels for Known {
    async fn list(&self, _: Live<'_>) -> Result<Vec<Model>> {
        Ok(self.0.iter().map(|(id, context)| Model { context: *context, ..Model::named(*id) }).collect())
    }
}

/// `text` and `image`, if the provider says whether the model sees images.
fn sees(m: &Value) -> Vec<String> {
    let c = &m["capabilities"];
    let all = [&c["image_input"]["supported"], &c["vision"], &m["supports_image_in"], &m["supports_image_input"]];
    match all.into_iter().find_map(Value::as_bool) {
        Some(true) => vec!["text".into(), "image".into()],
        Some(false) => vec!["text".into()],
        None => vec![],
    }
}
fn read_list(v: &Value) -> Result<Vec<Model>> {
    let all = v["data"].as_array().or(v.as_array()).ok_or_else(|| RouterError::provider("The provider sent no list of models."))?;
    let number = |v: &Value| v.as_f64().or_else(|| v.as_str()?.trim().parse().ok());
    let whole = |v: &Value| number(v).filter(|n| *n > 0.0).map(|n| n as u64);
    let first = |m: &Value, all: &[&str]| all.iter().find_map(|k| whole(m.pointer(k)?));
    // -1 stands for "it varies".
    let price = |v: &Value| number(v).filter(|n| *n >= 0.0).map(|n| (n * 1e12).round() / 1e6);
    let texts = |v: &Value| v.as_array().into_iter().flatten().filter_map(|t| t.as_str().map(String::from)).collect::<Vec<_>>();
    let read = |m: &Value| {
        Some(Model {
            // Google puts `models/` in front.
            id: m["id"].as_str().filter(|i| !i.is_empty())?.trim_start_matches("models/").into(),
            name: m["display_name"].as_str().or(m["name"].as_str()).filter(|n| !n.is_empty()).map(String::from),
            context: first(m, &["/top_provider/context_length", "/context_length", "/context_window", "/max_input_tokens", "/max_context_length", "/max_model_len"]),
            max_output: first(m, &["/top_provider/max_completion_tokens", "/per_request_limits/completion_tokens", "/max_output_tokens", "/max_completion_tokens", "/max_tokens"]),
            thinks: m["supported_parameters"].as_array().is_some_and(|p| p.iter().any(|p| p == "reasoning"))
                || ["/capabilities/thinking/supported", "/capabilities/reasoning", "/supports_reasoning", "/thinking"].iter().any(|k| m.pointer(k) == Some(&true.into())),
            efforts: ["low", "medium", "high", "xhigh", "max"].iter().filter(|e| m["capabilities"]["effort"][e]["supported"] == true).map(|e| e.to_string()).collect(),
            input: [texts(&m["architecture"]["input_modalities"]), texts(&m["input_modalities"]), sees(m)].into_iter().find(|i| !i.is_empty()).unwrap_or_default(),
            output: [texts(&m["architecture"]["output_modalities"]), texts(&m["output_modalities"])].into_iter().find(|i| !i.is_empty()).unwrap_or_default(),
            price_input: price(&m["pricing"]["prompt"]),
            price_output: price(&m["pricing"]["completion"]),
            price_cached: price(&m["pricing"]["input_cache_read"]),
        })
    };
    let mut all: Vec<_> = all.iter().filter_map(read).collect();
    all.sort_by(|a, b| a.id.cmp(&b.id));
    all.dedup_by(|a, b| a.id == b.id);
    Ok(all)
}

/// Antigravity's.
pub struct CloudCodeList;
#[async_trait]
impl ListModels for CloudCodeList {
    async fn list(&self, live: Live<'_>) -> Result<Vec<Model>> {
        Ok(read_cloudcode(&available(live).await?))
    }
}
pub(crate) async fn available(live: Live<'_>) -> Result<Value> {
    let project = live.account.account_id.as_deref().ok_or_else(|| RouterError::new(Kind::SignIn, "The Google project of this account is not known. Sign in again."))?;
    let r = live.signed(post(live.http, &live.account.url("/v1internal:fetchAvailableModels"))?)?;
    json(r.json(&serde_json::json!({ "project": project }))).await
}
fn read_cloudcode(v: &Value) -> Vec<Model> {
    // Only what Antigravity itself shows, if it says so.
    let sorts = v["agentModelSorts"].as_array().into_iter().flatten().flat_map(|s| s["groups"].as_array().into_iter().flatten()).flat_map(|g| g["modelIds"].as_array());
    let tiers = v["tieredModelIds"].as_object().into_iter().flatten().filter_map(|(_, ids)| ids.as_array());
    let shown: Vec<_> = sorts.chain(tiers).flatten().filter_map(Value::as_str).collect();
    let mut all: Vec<_> = v["models"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(id, m)| m["disabled"] != true && (shown.is_empty() || shown.contains(&&***id)))
        .map(|(id, m)| Model {
            id: id.clone(),
            name: m["displayName"].as_str().map(String::from),
            context: m["maxTokens"].as_u64(),
            max_output: m["maxOutputTokens"].as_u64(),
            thinks: m["supportsThinking"] == true,
            input: if m["supportsImages"] == true { vec!["text".into(), "image".into()] } else { vec!["text".into()] },
            output: vec!["text".into()],
            ..Model::default()
        })
        .collect();
    all.sort_by(|a, b| a.id.cmp(&b.id));
    all
}

/// Sizes and prices from <https://models.dev>. A copy shares what was loaded.
#[derive(Clone, Default)]
pub struct ModelsDev(Arc<Mutex<Option<(i64, Arc<Catalog>)>>>);
type Catalog = HashMap<String, DevProvider>;

#[derive(Deserialize, Default)]
#[serde(default)]
struct DevProvider {
    models: HashMap<String, DevModel>,
}
#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct DevModel {
    name: Option<String>,
    limit: DevLimit,
    cost: DevCost,
    reasoning: bool,
    reasoning_options: Vec<Value>,
    modalities: DevKinds,
}
#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct DevLimit {
    context: Option<f64>,
    output: Option<f64>,
}
#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct DevCost {
    input: Option<f64>,
    output: Option<f64>,
    cache_read: Option<f64>,
}
#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct DevKinds {
    input: Vec<String>,
    output: Vec<String>,
}

impl ModelsDev {
    async fn catalog(&self, http: &Http) -> Option<Arc<Catalog>> {
        let mut kept = self.0.lock().await;
        if let Some((_, c)) = kept.as_ref().filter(|(at, _)| now() - at < 6 * 3_600_000) {
            return Some(c.clone());
        }
        let load = async {
            let r = get(http, "https://models.dev/api.json")?.timeout(Duration::from_secs(20)).send().await?;
            let text = crate::error::limited_text(r).await?;
            // One entry that is odd must not spoil the others.
            let all: HashMap<String, Value> = serde_json::from_str(&text).map_err(|_| RouterError::provider("models.dev sent something else"))?;
            let provider = |mut v: Value| {
                let models: HashMap<String, Value> = serde_json::from_value(v["models"].take()).unwrap_or_default();
                DevProvider { models: models.into_iter().filter_map(|(id, m)| Some((id, serde_json::from_value(m).ok()?))).collect() }
            };
            Ok::<_, RouterError>(all.into_iter().map(|(id, v)| (id, provider(v))).collect::<Catalog>())
        };
        match load.await {
            Ok(c) => *kept = Some((now(), Arc::new(c))),
            // An old one is better than none.
            Err(e) => tracing::warn!("models.dev cannot be read: {e}"),
        }
        kept.as_ref().map(|(_, c)| c.clone())
    }

    /// Fills in what the provider did not say. `provider` is its name there.
    pub async fn complete(&self, http: &Http, provider: Option<&str>, models: &mut [Model]) {
        let Some(provider) = provider else { return };
        let Some(all) = self.catalog(http).await else { return };
        let Some(known) = all.get(provider) else { return };
        for m in models {
            // `gpt-oss:120b` may only be there as `gpt-oss`.
            let other_case = || known.models.iter().find(|(id, _)| id.eq_ignore_ascii_case(&m.id)).map(|(_, d)| d);
            if let Some(d) = known.models.get(&m.id).or_else(|| known.models.get(m.id.split_once(':')?.0)).or_else(other_case) {
                complete(m, d);
            }
        }
    }
}
fn complete(m: &mut Model, d: &DevModel) {
    let whole = |n: Option<f64>| n.filter(|n| *n > 0.0).map(|n| n as u64);
    m.name = m.name.take().or(d.name.clone());
    m.context = m.context.or(whole(d.limit.context));
    m.max_output = m.max_output.or(whole(d.limit.output));
    let said = !m.efforts.is_empty();
    let efforts = d.reasoning_options.iter().filter(|_| !said).flat_map(|o| o["values"].as_array()).flatten().filter_map(Value::as_str);
    m.efforts.extend(efforts.map(String::from));
    m.efforts.dedup();
    m.thinks |= d.reasoning || !m.efforts.is_empty();
    if m.input.is_empty() {
        m.input = d.modalities.input.clone();
    }
    if m.output.is_empty() {
        m.output = d.modalities.output.clone();
    }
    m.price_input = m.price_input.or(d.cost.input);
    m.price_output = m.price_output.or(d.cost.output);
    m.price_cached = m.price_cached.or(d.cost.cache_read);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn lists() {
        let all = read_list(&json!({ "data": [
            { "id": "b", "name": "B", "context_length": 1000, "pricing": { "prompt": "0.0000016", "completion": "-1", "input_cache_read": 0 }, "architecture": { "input_modalities": ["text", "image"] } },
            { "id": "models/a" }, { "id": "b" }, { "id": "" }, {},
        ] })).unwrap();
        assert_eq!(all.iter().map(|m| &*m.id).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!((all[1].price_input, all[1].price_output, all[1].price_cached), (Some(1.6), None, Some(0.0)));
        assert_eq!((all[1].context, all[1].input.len()), (Some(1000), 2));
        assert!(read_list(&json!({ "error": "no" })).is_err());
    }

    /// As the documentation of each provider shows it.
    #[test]
    fn sizes_and_eyes() {
        let one = |v: Value| read_list(&json!([v])).unwrap().remove(0);
        let yes = json!({ "supported": true });
        let m = one(json!({ "id": "claude", "max_input_tokens": 1_000_000, "max_tokens": 128_000, "capabilities": { "image_input": yes, "thinking": yes, "effort": { "low": yes, "max": yes, "xhigh": null } } }));
        assert_eq!((m.context, m.max_output, m.thinks, m.input.join(","), m.efforts.join(",")), (Some(1_000_000), Some(128_000), true, "text,image".into(), "low,max".into()));
        let m = one(json!({ "id": "mistral", "max_context_length": 9, "capabilities": { "vision": false, "reasoning": true } }));
        assert_eq!((m.context, m.input.join(","), m.thinks), (Some(9), "text".into(), true));
        let m = one(json!({ "id": "kimi", "context_length": 9, "supports_image_in": true }));
        assert_eq!((m.context, m.input.join(",")), (Some(9), "text,image".into()));
        let m = one(json!({ "id": "groq", "context_window": 9, "max_completion_tokens": 4 }));
        assert_eq!((m.context, m.max_output, m.input.len()), (Some(9), Some(4), 0));
        assert_eq!(one(json!({ "id": "vllm", "max_model_len": 9 })).context, Some(9));
        // The one that is used counts, not the largest.
        assert_eq!(one(json!({ "id": "x", "context_length": 9, "top_provider": { "context_length": 5 } })).context, Some(5));
        // Another TwoRouter.
        let m = one(json!({ "id": "a/b", "context_window": 9, "max_output_tokens": 4, "thinking": true, "input_modalities": ["text"], "output_modalities": ["text"] }));
        assert_eq!((m.context, m.max_output, m.thinks, m.input.len(), m.output.len()), (Some(9), Some(4), true, 1, 1));
    }

    #[test]
    fn only_what_antigravity_shows() {
        let mut v = json!({ "models": { "claude": {}, "gemini": { "supportsImages": true, "maxTokens": 5 }, "off": { "disabled": true }, "hidden": {} },
            "agentModelSorts": [{ "groups": [{ "modelIds": ["claude", "off"] }] }], "tieredModelIds": { "x": ["gemini"] } });
        let ids = |v: &Value| read_cloudcode(v).into_iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(ids(&v), ["claude", "gemini"]);
        v["agentModelSorts"] = json!([]);
        v["tieredModelIds"] = json!({});
        assert_eq!(ids(&v), ["claude", "gemini", "hidden"]);
    }

    #[test]
    fn the_provider_knows_better() {
        let d: DevModel = serde_json::from_value(json!({ "name": "Dev", "limit": { "context": 5 }, "cost": { "input": 3, "output": 15 }, "reasoning_options": [{ "values": ["low", "high"] }], "modalities": { "input": ["text"] } })).unwrap();
        let mut m = Model { context: Some(9), price_input: Some(0.0), ..Model::named("x") };
        complete(&mut m, &d);
        assert_eq!(m, Model { id: "x".into(), name: Some("Dev".into()), context: Some(9), thinks: true, efforts: vec!["low".into(), "high".into()], input: vec!["text".into()], price_input: Some(0.0), price_output: Some(15.0), ..Model::default() });
    }
}
