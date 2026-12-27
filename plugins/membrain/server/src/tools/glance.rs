//! How an agent makes surfaces. It can read all of the user's, and change only its own.
use super::{Who, plugins};
use crate::{glance, missing, tables::*, wrong};
use membrain_api::*;
use membrain_core::{surface::{Bound, Surface as Body, Update}, words::line};
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Map, Value};
use twodb_sdk::prelude::*;

const MOST: u64 = 500;

/// What a control does at once, without you: it calls a method of a plugin.
#[derive(Deserialize, JsonSchema)]
pub struct Action {
    /// The `name` in the `action` of the control.
    name: String,
    /// The method, e.g. `tacktick.ticket.change`.
    tool: String,
    /// Its input. `{"@context": "id"}` takes a value that the control sends in its `context`, `{"@path": "/x"}` one from the saved data.
    #[serde(default)]
    input: Map<String, Value>,
    /// A path in the data where the result goes, e.g. `/tickets` for a button that loads a list again.
    result: Option<String>,
    /// Names of spaces, if not all of yours are meant.
    #[serde(default)]
    spaces: Vec<String>,
}
#[derive(Deserialize, JsonSchema)]
pub struct Create {
    title: String,
    /// In one sentence, for the list.
    #[serde(default)]
    summary: String,
    components: Vec<Map<String, Value>>,
    #[serde(default)]
    data: Map<String, Value>,
    /// For controls that do something without you. All others send you a message.
    #[serde(default)]
    actions: Vec<Action>,
}
#[derive(Deserialize, JsonSchema)]
pub struct Change {
    id: String,
    title: Option<String>,
    summary: Option<String>,
    /// New ones, or instead of those with the same ids. The others stay.
    #[serde(default)]
    components: Vec<Map<String, Value>>,
    /// Ids of components that go.
    #[serde(default)]
    remove: Vec<String>,
    /// New values by their paths, e.g. `{"/tickets/0/done": true}`. `null` removes one, `/tickets/-` adds to a list.
    #[serde(default)]
    data: Map<String, Value>,
    /// If given, instead of all old ones.
    actions: Option<Vec<Action>>,
}
#[derive(Deserialize, JsonSchema)]
pub struct Find {
    /// In the title. Empty: the last ones.
    #[serde(default)]
    search: String,
}
#[derive(Deserialize, JsonSchema)]
pub struct Which {
    id: String,
}

async fn bound(who: &Who, all: Vec<Action>) -> Result<Vec<Bound>> {
    let mut out = vec![];
    for a in all {
        plugins::find(who, &a.tool)?;
        let spaces = plugins::spaces(who, &a.spaces).await?;
        out.push(Bound { name: a.name, tool: a.tool, input: Value::Object(a.input), result: a.result, spaces: spaces.iter().map(|s| s.to_string()).collect() });
    }
    Ok(out)
}
fn list_of(all: Vec<Map<String, Value>>) -> Vec<Value> {
    all.into_iter().map(Value::Object).collect()
}
pub async fn create(who: Who, q: Create) -> Result<String> {
    let title = line(&q.title, 100);
    if title.is_empty() {
        return Err(wrong("It needs a `title`."));
    }
    let actions = bound(&who, q.actions).await?;
    let mut body = Body { data: Value::Object(q.data), ..Body::default() };
    body.update(Update { components: list_of(q.components), actions: Some(actions), ..Update::default() }).map_err(wrong)?;
    let (id, niri, spaces) = (Id::<Surface>::new(), who.niri, who.cx.scope().spaces.clone());
    let summary = line(&q.summary, 300);
    who.cx
        .db()
        .tx(move |tx| {
            let mine = SurfaceRow::query();
            let mine = match niri {
                Some(n) => mine.filter(SurfaceRow::NIRI_ID.eq(Some(n))),
                None => mine.filter(SurfaceRow::NIRI_ID.is_null()),
            };
            if tx.count(mine)? >= MOST {
                return Err(wrong(format!("You have {MOST} surfaces already. Change one, or delete old ones.")));
            }
            let (user, now) = (tx.user()?, tx.now());
            tx.insert(&SurfaceRow { id, user_id: user, niri_id: niri, title, summary, revision: 1, spaces: Json(spaces), pinned: false, archived: false, created_at: now, changed_at: now })?;
            tx.insert(&BodyRow { id, user_id: user, body: Json(body) })?;
            tx.tell([user], News::Surfaces);
            Ok(())
        })
        .await?;
    Ok(format!("The user sees it in Glance. Its id is `{id}`; `<@{id}>` in a text links to it."))
}
fn id_of(id: &str) -> Result<Id<Surface>> {
    id.trim().parse().map_err(|_| wrong("This is no id of a surface."))
}
fn own(who: &Who, s: Option<SurfaceRow>) -> Result<SurfaceRow> {
    let s = s.ok_or_else(missing)?;
    if s.niri_id == who.niri { Ok(s) } else { Err(wrong("Somebody else made this surface. Make your own.")) }
}
pub async fn change(who: Who, q: Change) -> Result<String> {
    let id = id_of(&q.id)?;
    own(&who, who.cx.db().get(id).await?)?;
    let actions = match q.actions {
        Some(a) => Some(bound(&who, a).await?),
        None => None,
    };
    let u = Update { components: list_of(q.components), remove: q.remove, data: q.data.into_iter().collect(), actions };
    let (title, summary) = (q.title.map(|t| line(&t, 100)).filter(|t| !t.is_empty()), q.summary.map(|s| line(&s, 300)));
    who.cx
        .db()
        .tx(move |tx| {
            glance::edit(tx, id, u)?;
            tx.edit(&id, |s: &mut SurfaceRow| {
                s.title = title.unwrap_or(std::mem::take(&mut s.title));
                s.summary = summary.unwrap_or(std::mem::take(&mut s.summary));
            })
            .map(drop)
        })
        .await?;
    Ok("Changed.".into())
}
pub async fn list(who: Who, q: Find) -> Result<String> {
    let text = q.search.trim().to_lowercase();
    let all = who.cx.db().all(SurfaceRow::query().order(SurfaceRow::CHANGED_AT.desc()).limit(2000)).await?;
    let one = |s: &SurfaceRow| {
        let whose = if s.niri_id == who.niri { "yours" } else { "of another agent" };
        format!("- \"{}\" `{}`, {whose}{}. {}\n", s.title, s.id, if s.archived { ", archived by the user" } else { "" }, s.summary)
    };
    let out: String = all.iter().filter(|s| s.title.to_lowercase().contains(&text)).take(50).map(one).collect();
    Ok(if out.is_empty() { "There are none.".into() } else { out })
}
pub async fn read(who: Who, q: Which) -> Result<Value> {
    let id = id_of(&q.id)?;
    let s = who.cx.db().get::<SurfaceRow>(id).await?.ok_or_else(missing)?;
    let b = who.cx.db().get::<BodyRow>(id).await?.ok_or_else(missing)?.body.0;
    Ok(serde_json::json!({ "title": s.title, "summary": s.summary, "components": b.list(), "data": b.data, "actions": b.actions }))
}
pub async fn delete(who: Who, q: Which) -> Result<()> {
    let id = id_of(&q.id)?;
    own(&who, who.cx.db().get(id).await?)?;
    who.cx.db().tx(move |tx| glance::delete(tx, id)).await
}
