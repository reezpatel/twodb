//! Tools of a plugin.
use crate::{ChatAgent, Cx};
use agent_core::{Output, Settings, Tool, ToolCx, ToolInfo};
use async_trait::async_trait;
use decode_api::{DeleteMemory, ListMemories, MemoryOf, ReadMemory, SaveMemory};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::{future::Future, marker::PhantomData};
use twodb_sdk::{Error, Requires, Result};

/// Longer results are cut, in bytes.
const LONGEST: usize = 100_000;

struct CxTool<P, I, F> {
    cx: Cx<P>,
    name: &'static str,
    about: &'static str,
    reads: bool,
    run: F,
    input: PhantomData<fn(I)>,
}
/// A tool that only looks. Several can run at the same time, and again if the server stopped meanwhile.
///
/// It gets the `cx` of the user who chats, so it sees what this user may see. The comments at the fields of `I` are for the model. A text is given
/// to the model as it is, everything else as JSON.
pub fn look<P, I, O, F, R>(cx: &Cx<P>, name: &'static str, about: &'static str, run: F) -> impl Tool + use<P, I, O, F, R>
where
    P: ChatAgent,
    I: DeserializeOwned + JsonSchema + Send + 'static,
    O: Serialize,
    F: Fn(Cx<P>, I) -> R + Send + Sync + 'static,
    R: Future<Output = Result<O>> + Send + 'static,
{
    Typed(CxTool { cx: cx.clone(), name, about, reads: true, run, input: PhantomData })
}
/// A tool that changes something. It runs alone, and never twice for the same call. **Nobody is asked before it runs.**
pub fn act<P, I, O, F, R>(cx: &Cx<P>, name: &'static str, about: &'static str, run: F) -> impl Tool + use<P, I, O, F, R>
where
    P: ChatAgent,
    I: DeserializeOwned + JsonSchema + Send + 'static,
    O: Serialize,
    F: Fn(Cx<P>, I) -> R + Send + Sync + 'static,
    R: Future<Output = Result<O>> + Send + 'static,
{
    Typed(CxTool { cx: cx.clone(), name, about, reads: false, run, input: PhantomData })
}
struct Typed<P, I, F>(CxTool<P, I, F>);

#[async_trait]
impl<P, I, O, F, R> Tool for Typed<P, I, F>
where
    P: ChatAgent,
    I: DeserializeOwned + JsonSchema + Send + 'static,
    O: Serialize,
    F: Fn(Cx<P>, I) -> R + Send + Sync + 'static,
    R: Future<Output = Result<O>> + Send + 'static,
{
    fn info(&self) -> ToolInfo {
        let mut input = schemars::generate::SchemaSettings::draft2020_12().with(|s| s.inline_subschemas = true).into_generator().into_root_schema_for::<I>().to_value();
        if let Some(o) = input.as_object_mut() {
            o.remove("$schema");
            o.remove("title");
            o.entry("properties").or_insert_with(|| serde_json::json!({}));
        }
        ToolInfo { name: self.0.name.into(), description: self.0.about.into(), input }
    }
    fn reads_only(&self) -> bool {
        self.0.reads
    }
    async fn run(&self, t: ToolCx, input: Value) -> Output {
        let input = match serde_json::from_value(input) {
            Ok(i) => i,
            Err(e) => return Output::failed(format!("The input is wrong: {e}.")),
        };
        let work = (self.0.run)(self.0.cx.clone(), input);
        let done = tokio::select! {
            r = work => r,
            // One that changes something is not cut off in the middle.
            _ = t.cancel.cancelled(), if self.0.reads => return Output::failed("Stopped by the user."),
        };
        match done.and_then(|o| serde_json::to_value(o).map_err(Error::internal)) {
            Ok(Value::String(s)) => Output::text(cut(s)),
            Ok(Value::Null) => Output::text("Done."),
            Ok(v) => Output::text(cut(v.to_string())),
            Err(e) => {
                if let Some(d) = &e.detail {
                    tracing::warn!(tool = self.0.name, code = %e.code, "a tool failed: {d}");
                }
                Output::failed(e.message.to_string())
            }
        }
    }
}
fn cut(mut s: String) -> String {
    if s.len() > LONGEST {
        let all = s.len();
        s.truncate(s.floor_char_boundary(LONGEST));
        s += &format!("\n[Cut: this is the beginning of {all} bytes. Ask for less.]");
    }
    s
}

#[derive(Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum Level {
    /// Every agent in the workspace.
    Global,
    /// Only you, in all chats.
    Agent,
}
#[derive(Deserialize, JsonSchema)]
struct Nothing {}
#[derive(Deserialize, JsonSchema)]
struct Which {
    level: Level,
    title: String,
}
#[derive(Deserialize, JsonSchema)]
struct New {
    level: Level,
    /// At most 120 characters. One with the same title is replaced.
    title: String,
    text: String,
}
/// Gives an agent the memory that those of Decode have, as `agent/<name>`, and tells it the titles. **All members of the workspace can read it,** so
/// not for an agent that sees private things.
pub async fn remember<P: ChatAgent + Requires<decode_api::Contract>>(cx: &Cx<P>, name: &str, mut s: Settings) -> Result<Settings> {
    let mine = MemoryOf::Principal { name: format!("agent/{name}") };
    let of = {
        let mine = mine.clone();
        move |l: Level| if let Level::Global = l { MemoryOf::Global } else { mine.clone() }
    };
    let titles = {
        let mine = mine.clone();
        move |cx: Cx<P>| {
            let of = vec![MemoryOf::Global, mine.clone()];
            async move {
                let all = cx.call(ListMemories { of }).await?;
                let line = |m: &decode_api::MemoryInfo| format!("- {} (`{}`)", m.title, if m.of == MemoryOf::Global { "global" } else { "agent" });
                Ok::<_, Error>(all.iter().take(200).map(line).collect::<Vec<_>>().join("\n"))
            }
        }
    };
    let now = titles(cx.clone()).await?;
    s.instructions += &format!(
        "\n\nMemories from earlier chats. Only their titles are here; read one with `read_memory` when it may matter. Save with `save_memory` what will be useful later: decisions of \
         the user, facts that were hard to find. Never passwords or private things: everybody in the workspace can read them.\n\n{}",
        if now.is_empty() { "There are none yet." } else { &now }
    );
    let (read, save, delete) = (of.clone(), of.clone(), of);
    Ok(s.tool(look(cx, "list_memories", "Lists the titles of all memories.", move |cx, _: Nothing| titles(cx)))
        .tool(look(cx, "read_memory", "Reads a memory.", move |cx, q: Which| {
            let q = ReadMemory { of: read(q.level), title: q.title };
            async move { Ok(cx.call(q).await?) }
        }))
        .tool(act(cx, "save_memory", "Saves a memory for later chats.", move |cx, q: New| {
            let q = SaveMemory { of: save(q.level), title: q.title, text: q.text, was: None };
            async move { Ok(cx.call(q).await?) }
        }))
        .tool(act(cx, "delete_memory", "Deletes a memory that is wrong or not needed any more.", move |cx, q: Which| {
            let q = DeleteMemory { of: delete(q.level), title: q.title };
            async move { Ok(cx.call(q).await?) }
        })))
}
