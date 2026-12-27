//! The methods of all plugins, through three tools. A new plugin needs no change here.
use super::{Called, Who, log};
use crate::{Cx, wrong};
use agent_core::{Output, Tool, ToolCx, ToolInfo as Info};
use membrain_core::{tools::{Found, search, things}, words::{head, line}};
use schemars::{JsonSchema, SchemaGenerator, generate::SchemaSettings};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::{BTreeMap, HashMap}, sync::{Arc, LazyLock, Mutex, PoisonError}};
use twodb_contract::{MethodInfo, SpaceId, Spaces, ToolUse};
use twodb_sdk::{Error, Result};

const MOST_FOUND: usize = 20;
/// Of a result, in bytes. More would push the rest of the conversation out.
const LONGEST: usize = 50_000;

pub struct Method {
    pub about: String,
    pub reads: bool,
    input: Value,
    output: Value,
    spaces: Spaces,
}
/// They are always the same while the server runs.
static KNOWN: LazyLock<Mutex<HashMap<&'static str, Arc<Method>>>> = LazyLock::new(Mutex::default);
fn describe(m: &MethodInfo) -> Arc<Method> {
    let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
    known.entry(m.name).or_insert_with(|| Arc::new(read(m))).clone()
}
fn read(m: &MethodInfo) -> Method {
    let how = || SchemaSettings::draft2020_12().with(|s| s.inline_subschemas = true);
    let (mut i, mut o) = (SchemaGenerator::new(how().for_deserialize()), SchemaGenerator::new(how().for_serialize()));
    let s = (m.schemas)(&mut i, &mut o);
    // Types that contain themselves are apart.
    let whole = |mut v: Value, more: serde_json::Map<String, Value>| {
        if let Some(v) = v.as_object_mut().filter(|_| !more.is_empty()) {
            v.insert("$defs".into(), Value::Object(more));
        }
        v
    };
    let mut input = whole(s.request.to_value(), i.take_definitions(true));
    let about = input.as_object_mut().and_then(|i| i.remove("description")).and_then(|d| d.as_str().map(String::from)).unwrap_or_default();
    Method { about, reads: m.tool == ToolUse::Reads, input, output: whole(s.reply.to_value(), o.take_definitions(true)), spaces: m.spaces.unwrap_or(Spaces::None) }
}
fn all(cx: &Cx) -> Result<Vec<(&'static str, Arc<Method>)>> {
    Ok(cx.as_agent()?.methods().iter().map(|m| (m.name, describe(m))).collect())
}
/// Those of an agent.
fn theirs(who: &Who) -> Result<Vec<(&'static str, Arc<Method>)>> {
    Ok(all(&who.cx)?.into_iter().filter(|m| who.may(m.0)).collect())
}
pub fn find(who: &Who, name: &str) -> Result<Arc<Method>> {
    let found = theirs(who)?.into_iter().find(|m| m.0 == name);
    found.map(|m| m.1).ok_or_else(|| wrong(format!("There is no method `{name}`, or you may not use it. Look with `search_tools`.")))
}
/// For the settings of the user.
pub fn list(cx: &Cx) -> Result<Vec<membrain_api::ToolInfo>> {
    Ok(all(cx)?.into_iter().map(|(name, m)| membrain_api::ToolInfo { name: name.into(), about: line(&m.about, 300), reads: m.reads }).collect())
}
/// One line for each plugin, for the instructions.
pub fn directory(who: &Who) -> Result<String> {
    let mut by: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for (name, _) in theirs(who)? {
        by.entry(name.split('.').next().unwrap_or_default()).or_default().push(name);
    }
    Ok(by.into_iter().map(|(plugin, names)| format!("- {plugin}: {}\n", things(names).join(", "))).collect())
}

/// Names or ids of spaces. Only those that the agent has.
pub async fn spaces(who: &Who, wanted: &[String]) -> Result<Vec<SpaceId>> {
    let all = who.cx.db().tx(|tx| tx.spaces()).await?;
    let mine: Vec<_> = all.into_iter().filter(|s| who.cx.scope().spaces.contains(&s.0)).collect();
    let one = |w: &String| {
        let found = mine.iter().find(|(id, name)| id.to_string() == *w || name.to_lowercase() == w.trim().to_lowercase());
        found.map(|s| s.0).ok_or_else(|| wrong(format!("You do not have the space \"{w}\". You have: {}.", mine.iter().map(|s| &*s.1).collect::<Vec<_>>().join(", "))))
    };
    wanted.iter().map(one).collect()
}

/// As the agent, with the access of the user at this moment. Also writes it down.
pub async fn call(who: &Who, name: &str, input: Value, spaces: &[SpaceId]) -> Result<Value> {
    let m = find(who, name)?;
    let agent = who.cx.as_agent()?;
    let agent = if spaces.is_empty() { agent } else { agent.in_spaces(spaces)? };
    let called = Called { niri: who.niri, method: name.into(), input: input.to_string(), began: who.cx.now() };
    let done = agent.call(name, input).await.map_err(|e| match m.spaces {
        Spaces::Single if agent.spaces().len() != 1 => Error { message: format!("{} Give exactly one in `spaces`.", e.message).into(), ..e },
        _ => e,
    });
    let seen = match &done {
        Ok(v) => Ok(v.to_string()),
        Err(e) => Err(format!("{} ({})", e.message, e.code)),
    };
    who.cx.db().tx(move |tx| log(tx, called, seen.as_deref().map_err(|e| &**e))).await?;
    done
}

#[derive(Deserialize, JsonSchema)]
pub struct SearchFor {
    /// In a few words what you want to do, e.g. `create ticket`. Empty: all, by name.
    query: String,
    /// Only of this plugin, e.g. `tacktick`.
    plugin: Option<String>,
}
#[derive(Deserialize, JsonSchema)]
pub struct Names {
    /// At most 10.
    names: Vec<String>,
}
pub async fn look_for(who: Who, q: SearchFor) -> Result<String> {
    let all = theirs(&who)?;
    let some = all.iter().filter(|m| q.plugin.as_ref().is_none_or(|p| m.0.split('.').next() == Some(p.trim())));
    let found = search(some.map(|(name, m)| Found { name, about: &m.about }), &q.query);
    if found.is_empty() {
        return Ok(format!("Nothing found. Use other words, or only `plugin`. The plugins:\n{}", directory(&who)?));
    }
    let more = found.len().saturating_sub(MOST_FOUND);
    // By name alone, a list of all is still short enough.
    let most = if q.query.trim().is_empty() { 100 } else { MOST_FOUND };
    let mut out: String = found.iter().take(most).map(|f| format!("- `{}`: {}\n", f.name, line(f.about, 200))).collect();
    if more > 0 && found.len() > most {
        out += &format!("[{} more. Say more about what you want.]", found.len() - most);
    }
    Ok(out)
}
pub async fn info(who: Who, q: Names) -> Result<Value> {
    let one = |name: &String| match find(&who, name) {
        Ok(m) => {
            let spaces = match m.spaces {
                Spaces::None => "not needed",
                Spaces::Single => "exactly one",
                Spaces::Multi => "all of yours, or fewer",
            };
            json!({ "name": name, "about": m.about, "changes_something": !m.reads, "spaces": spaces, "input": m.input, "result": m.output })
        }
        Err(e) => json!({ "name": name, "error": e.message }),
    };
    Ok(Value::Array(q.names.iter().take(10).map(one).collect()))
}

pub struct CallTool(pub Who);
#[agent_core::async_trait]
impl Tool for CallTool {
    fn info(&self) -> Info {
        Info {
            name: "call_tool".into(),
            description: "Calls a method of a plugin with the rights of the user. It happens at once; nobody confirms it. Read `get_tool_info` before you call a method for the first time.".into(),
            input: json!({ "type": "object", "required": ["name", "input"], "properties": {
                "name": { "type": "string", "description": "Like `tacktick.ticket.create`" },
                "input": { "type": "object", "description": "As `get_tool_info` describes it. `{}` if it needs nothing" },
                "spaces": { "type": "array", "items": { "type": "string" }, "description": "Names of spaces, if not all of yours are meant" }
            } }),
        }
    }
    /// Then it can run again after a crash, and at the same time as others.
    fn only_reads(&self, input: &Value) -> bool {
        input["name"].as_str().is_some_and(|n| find(&self.0, n).is_ok_and(|m| m.reads))
    }
    async fn run(&self, t: ToolCx, v: Value) -> Output {
        let Some(name) = v["name"].as_str() else { return Output::failed("`name` is missing.") };
        let reads = self.only_reads(&v);
        // Some models write the input as a text.
        let input = match &v["input"] {
            Value::Null => json!({}),
            Value::String(s) => serde_json::from_str(s).unwrap_or(Value::Null),
            v => v.clone(),
        };
        let wanted: Vec<String> = v["spaces"].as_array().into_iter().flatten().filter_map(|s| s.as_str().map(String::from)).collect();
        let work = async {
            let spaces = spaces(&self.0, &wanted).await?;
            call(&self.0, name, input, &spaces).await
        };
        let done = tokio::select! {
            r = work => r,
            _ = t.cancel.cancelled(), if reads => return Output::failed("Stopped by the user."),
        };
        match done {
            Ok(Value::Null) => Output::text("Done."),
            Ok(v) => Output::text(cut(v.to_string())),
            Err(e) => Output::failed(format!("{} ({})", e.message, e.code)),
        }
    }
}
pub fn cut(s: String) -> String {
    if s.len() > LONGEST { format!("{}\n[Cut: this is the beginning of {} bytes. Ask for less, e.g. with a limit or a filter.]", head(&s, LONGEST), s.len()) } else { s }
}
