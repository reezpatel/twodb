//! Events and actions of the other plugins. All plugins are in one program, so they are called with their types. Forms are made from the
//! types here, which have only what a workflow needs.
mod cord;
mod engage;
mod kinetic;
mod tacktick;
mod tworouter;

use crate::{Cx, Kinetic, engine::Fail, error, triggers};
use futures_util::future::BoxFuture;
use kinetic_api::*;
use kinetic_core::check::Known;
use schemars::JsonSchema;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{collections::BTreeMap, future::Future, sync::LazyLock};
use twodb_sdk::prelude::*;

/// The last text is always the same if a step is repeated.
type Run = Box<dyn Fn(Cx, Value, String) -> BoxFuture<'static, Result<Value, Fail>> + Send + Sync>;
type Pick = Box<dyn Fn(Cx, Value) -> BoxFuture<'static, Result<Vec<Choice>>> + Send + Sync>;
pub struct Action {
    pub name: &'static str,
    pub plugin: &'static str,
    pub title: &'static str,
    pub about: &'static str,
    pub input: Value,
    pub gives: Value,
    pub reads_only: bool,
    /// Done twice, it still happens once.
    pub safe: bool,
    choices: BTreeMap<&'static str, Pick>,
    pub run: Run,
}
pub struct Loaded {
    pub value: Value,
    /// Where it happened. Without, it is for workflows of all spaces.
    pub spaces: Option<Vec<SpaceId>>,
}
type Load = Box<dyn Fn(Cx, Value) -> BoxFuture<'static, Result<Loaded>> + Send + Sync>;
pub struct Happening {
    pub name: &'static str,
    pub plugin: &'static str,
    pub title: &'static str,
    pub about: &'static str,
    pub gives: Value,
    /// What expressions get, with the access of the user of `Cx`.
    pub load: Load,
}

pub fn schema<T: JsonSchema>() -> Value {
    let g = schemars::generate::SchemaSettings::draft2020_12().with(|s| (s.inline_subschemas, s.meta_schema) = (true, None)).into_generator();
    g.into_root_schema_for::<T>().to_value()
}
fn plugin_of(name: &'static str) -> &'static str {
    name.split('.').next().unwrap_or(name)
}

fn action<I, O, F, R>(name: &'static str, title: &'static str, about: &'static str, run: F) -> Action
where
    I: DeserializeOwned + JsonSchema + Send + 'static,
    O: Serialize + JsonSchema + 'static,
    F: Fn(Cx, I, String) -> R + Send + Sync + 'static,
    R: Future<Output = Result<O>> + Send + 'static,
{
    let input = schema::<I>();
    let wants = input.clone();
    let run = Box::new(move |cx: Cx, v: Value, seed: String| {
        let request = serde_json::from_value::<I>(fit(v, &wants)).map_err(|e| Fail::for_good(format!("The input does not fit: {e}")));
        let work = request.map(|i| run(cx, i, seed));
        Box::pin(async move { serde_json::to_value(work?.await?).map_err(|e| Fail::for_good(e.to_string())) }) as BoxFuture<'static, _>
    });
    Action { name, plugin: plugin_of(name), title, about, input, gives: schema::<O>(), reads_only: false, safe: false, choices: BTreeMap::new(), run }
}
impl Action {
    /// Those with a list to choose from.
    pub fn fields(&self) -> Vec<&'static str> {
        self.choices.keys().copied().collect()
    }
    fn reads_only(self) -> Self {
        Action { reads_only: true, safe: true, ..self }
    }
    fn safe(self) -> Self {
        Action { safe: true, ..self }
    }
    fn choices<F, R>(mut self, field: &'static str, f: F) -> Self
    where
        F: Fn(Cx, Value) -> R + Send + Sync + 'static,
        R: Future<Output = Result<Vec<Choice>>> + Send + 'static,
    {
        self.choices.insert(field, Box::new(move |cx, v| Box::pin(f(cx, v))));
        self
    }
}
fn event<E, O, F, R>(title: &'static str, about: &'static str, load: F) -> Happening
where
    E: twodb_sdk::Event,
    O: Serialize + JsonSchema + 'static,
    F: Fn(Cx, E) -> R + Send + Sync + 'static,
    R: Future<Output = Result<(O, Option<Vec<SpaceId>>)>> + Send + 'static,
{
    let load = Box::new(move |cx: Cx, v: Value| {
        let work = serde_json::from_value::<E>(v).map(|e| load(cx, e));
        Box::pin(async move {
            let (value, spaces) = work.map_err(Error::internal)?.await?;
            Ok(Loaded { value: serde_json::to_value(value).map_err(Error::internal)?, spaces })
        }) as BoxFuture<'static, _>
    });
    Happening { name: E::NAME, plugin: plugin_of(E::NAME), title, about, gives: schema::<O>(), load }
}

/// Expressions and forms often give a text for a number, or an empty text for nothing.
fn fit(v: Value, schema: &Value) -> Value {
    let is = |k: &str| schema["type"] == k || schema["type"].as_array().is_some_and(|t| t.iter().any(|t| t == k));
    match v {
        Value::String(s) if !is("string") => {
            let t = s.trim();
            match () {
                _ if t.is_empty() && is("null") => Value::Null,
                _ if is("integer") && t.parse::<i64>().is_ok() => t.parse::<i64>().unwrap_or_default().into(),
                _ if is("number") && t.parse::<f64>().is_ok() => t.parse::<f64>().unwrap_or_default().into(),
                _ if is("boolean") && ["true", "false"].contains(&t) => (t == "true").into(),
                // One instead of a list, or several with commas.
                _ if is("array") => t.split(',').map(str::trim).filter(|s| !s.is_empty()).map(|s| fit(s.into(), &schema["items"])).collect(),
                _ => Value::String(s),
            }
        }
        Value::String(s) if s.trim().is_empty() && is("null") => Value::Null,
        Value::Number(n) if is("string") && !is("number") && !is("integer") => n.to_string().into(),
        Value::Number(n) if is("integer") && !n.is_i64() && n.as_f64().is_some_and(|f| f.fract() == 0.0) => (n.as_f64().unwrap_or_default() as i64).into(),
        Value::Array(all) => all.into_iter().map(|v| fit(v, &schema["items"])).collect(),
        Value::Object(o) => o
            .into_iter()
            .map(|(k, v)| {
                let v = fit(v, &schema["properties"][&k]);
                (k, v)
            })
            // Then the default counts, also for a list.
            .filter(|(k, v)| !v.is_null() || schema["properties"][k]["type"].as_array().is_some_and(|t| t.iter().any(|t| t == "null")))
            .collect(),
        v => v,
    }
}

static ACTIONS: LazyLock<Vec<Action>> = LazyLock::new(|| [tacktick::actions(), engage::actions(), cord::actions()].into_iter().flatten().collect());
static EVENTS: LazyLock<Vec<Happening>> = LazyLock::new(|| [tacktick::events(), engage::events(), cord::events(), tworouter::events(), kinetic::events()].into_iter().flatten().collect());
pub fn action_of(name: &str) -> Option<&'static Action> {
    ACTIONS.iter().find(|a| a.name == name)
}
pub fn event_of(name: &str) -> Option<&'static Happening> {
    EVENTS.iter().find(|e| e.name == name)
}

/// What this server has, for the check of a graph.
#[derive(Clone)]
pub struct Here(Vec<&'static str>);
impl Here {
    pub fn new(cx: &Cx) -> Self {
        Here(["tacktick", "engage", "cord", "tworouter", "kinetic"].into_iter().filter(|p| cx.has_plugin(p)).collect())
    }
}
impl Known for Here {
    fn event(&self, name: &str) -> bool {
        event_of(name).is_some_and(|e| self.0.contains(&e.plugin))
    }
    fn action(&self, name: &str) -> Option<Vec<String>> {
        let a = action_of(name).filter(|a| self.0.contains(&a.plugin))?;
        Some(a.input["required"].as_array().into_iter().flatten().filter_map(|f| f.as_str().map(Into::into)).collect())
    }
}

pub fn register(r: &mut Registrar<Kinetic>) {
    fn on<E: twodb_sdk::Event>(r: &mut Registrar<Kinetic>)
    where
        Kinetic: twodb_sdk::Requires<E::Contract>,
    {
        r.on(async |cx: Cx, e: E| triggers::happened(cx, E::NAME, serde_json::to_value(e).map_err(Error::internal)?).await);
    }
    on::<tacktick_api::TicketCreated>(r);
    on::<tacktick_api::TicketChanged>(r);
    on::<tacktick_api::TicketClosed>(r);
    on::<tacktick_api::CommentAdded>(r);
    on::<engage_api::MailReceived>(r);
    on::<engage_api::MailSent>(r);
    on::<engage_api::SmsReceived>(r);
    on::<engage_api::EventSoon>(r);
    on::<engage_api::AccountFailed>(r);
    on::<cord_api::MessageSent>(r);
    on::<cord_api::CallEnded>(r);
    on::<tworouter_api::SignInNeeded>(r);
    on::<RunEnded>(r);
    r.method(catalog);
    r.method(choices);
}

async fn catalog(cx: Cx, _: Catalog) -> Result<CatalogInfo> {
    let events = EVENTS.iter().map(|e| EventInfo { name: e.name.into(), plugin: e.plugin.into(), title: e.title.into(), about: e.about.into(), gives: Json(e.gives.clone()), enabled: cx.has_plugin(e.plugin) });
    let actions = ACTIONS.iter().map(|a| ActionInfo {
        name: a.name.into(), plugin: a.plugin.into(), title: a.title.into(), about: a.about.into(), input: Json(a.input.clone()), gives: Json(a.gives.clone()),
        choices: a.choices.keys().map(|k| k.to_string()).collect(), reads_only: a.reads_only, safe: a.safe, enabled: cx.has_plugin(a.plugin),
    });
    Ok(CatalogInfo { events: events.collect(), actions: actions.collect() })
}

pub async fn choices(cx: Cx, q: Choices) -> Result<Vec<Choice>> {
    let mut all = match action_of(&q.action) {
        Some(a) if cx.has_plugin(a.plugin) => match a.choices.get(&*q.field) {
            Some(pick) => pick(cx, q.input.0).await?,
            None => vec![],
        },
        _ if q.action.starts_with("kinetic.") => kinetic::choices(cx, &q.action).await?,
        _ => return Err(error("kinetic.missing", "This action does not exist on this server.")),
    };
    let search = q.search.trim().to_lowercase();
    all.retain(|c| search.is_empty() || c.name.to_lowercase().contains(&search));
    // The website groups the models itself, so it needs all of them.
    all.truncate(if q.action == "kinetic.models" { 10_000 } else { 500 });
    Ok(all)
}
fn choice(value: impl Serialize, name: impl Into<String>) -> Choice {
    Choice { value: Json(serde_json::to_value(value).unwrap_or_default()), name: name.into() }
}
/// Everybody in the workspace.
async fn people(cx: Cx, _: Value) -> Result<Vec<Choice>> {
    Ok(cx.members().await?.into_iter().map(|m| choice(m.user, m.name)).collect())
}
fn fixed(all: &'static [&'static str]) -> impl Fn(Cx, Value) -> std::future::Ready<Result<Vec<Choice>>> {
    move |_, _| std::future::ready(Ok(all.iter().map(|v| choice(v, *v)).collect()))
}

#[test]
fn values_are_fitted() {
    use serde_json::json;
    let s = json!({ "properties": { "n": { "type": "integer" }, "t": { "type": "string" }, "o": { "type": ["string", "null"] }, "l": { "type": "array", "items": { "type": "string" } }, "b": { "type": "boolean" } } });
    let v = json!({ "n": "5", "t": 7, "o": " ", "l": "a@x.example, b@x.example", "b": "true" });
    assert_eq!(fit(v, &s), json!({ "n": 5, "t": "7", "o": null, "l": ["a@x.example", "b@x.example"], "b": true }));
    assert_eq!(fit(json!({ "n": 5.0, "t": "", "l": null }), &s), json!({ "n": 5, "t": "" }));
}
