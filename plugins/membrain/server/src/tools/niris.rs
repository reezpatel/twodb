//! How Nora starts Niris and looks after them. A Niri has none of these.
use super::Who;
use crate::{missing, niris::is_old, nora_chat, read_text, same, settings, tables::*, text_of, wrong};
use agent_core::Item;
use membrain_api::*;
use membrain_core::{tools::{fits, is_rule}, words::{line, short, tail}};
use schemars::JsonSchema;
use serde::Deserialize;
use twodb_sdk::prelude::*;

const LONGEST: usize = 50_000;

#[derive(Deserialize, JsonSchema)]
pub struct Spawn {
    /// Short and telling, e.g. `Compare plans`. The user finds it by this.
    name: String,
    /// Everything it has to know. It sees nothing of this conversation: name ids, sources, what the result should look like, and when it is done.
    task: String,
    /// `true`: you get its result as a message and it wakes you. `false`: it works by itself, and the user looks at the result.
    reply: bool,
    /// The name of a template.
    template: Option<String>,
    /// How it should work, in addition to the template.
    #[serde(default)]
    instructions: String,
    /// Only these methods, or plugins as `tacktick.*`. Empty: all.
    #[serde(default)]
    tools: Vec<String>,
    /// `false`: it cannot run commands.
    commands: Option<bool>,
}
#[derive(Deserialize, JsonSchema)]
pub struct Find {
    /// A part of the name or the task. Empty: the last ones.
    #[serde(default)]
    search: String,
}
#[derive(Deserialize, JsonSchema)]
pub struct Read {
    id: String,
    /// Also what it did, not only the result.
    #[serde(default)]
    steps: bool,
}
#[derive(Deserialize, JsonSchema)]
pub struct Tell {
    id: String,
    /// An answer to its question, or something more to do. It still knows everything it did.
    text: String,
    /// Whether you want the result. If not given, as it was.
    reply: Option<bool>,
}
#[derive(Deserialize, JsonSchema)]
pub struct Which {
    id: String,
}

fn templates(tx: &crate::Tx) -> Result<Vec<TemplateInfo>> {
    Ok(settings::items::<TemplateInfo>(tx, "template")?.into_iter().filter(|t| t.enabled).collect())
}
/// For the instructions of Nora.
pub fn directory(tx: &crate::Tx) -> Result<String> {
    Ok(templates(tx)?.iter().map(|t| format!("- {}: {}\n", t.name, t.description)).collect())
}

pub async fn spawn(who: Who, q: Spawn) -> Result<String> {
    let name = line(&q.name, 60);
    if name.is_empty() || q.task.trim().is_empty() {
        return Err(wrong("It needs a `name` and a `task`."));
    }
    if q.task.len() + q.instructions.len() > 100_000 {
        return Err(wrong("The task is too long."));
    }
    if let Some(r) = q.tools.iter().find(|r| !is_rule(r)) {
        return Err(wrong(format!("`{r}` is no tool. Write `plugin.*` or the name of a method.")));
    }
    let spaces = who.cx.scope().spaces.clone();
    let id: Id<Niri> = Id::new();
    let said = name.clone();
    who.cx
        .db()
        .tx(move |tx| {
            let p = settings::preference(tx)?;
            let template = match q.template.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
                None => None,
                Some(name) => {
                    let all = templates(tx)?;
                    let names: Vec<_> = all.iter().map(|t| t.name.clone()).collect();
                    Some(all.into_iter().find(|t| t.name.to_lowercase() == name.to_lowercase()).ok_or_else(|| wrong(format!("There is no template \"{name}\", only: {}.", names.join(", "))))?)
                }
            };
            let t = template.as_ref();
            // It can only get fewer.
            let above = t.map_or(&[][..], |t| &t.tools);
            if let Some(r) = q.tools.iter().find(|r| !above.is_empty() && !above.iter().any(|a| a == *r || fits(a, r))) {
                return Err(wrong(format!("The template does not allow `{r}`, only: {}.", above.join(", "))));
            }
            let own = [t.map_or("", |t| &t.instructions), &q.instructions].iter().map(|s| s.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n");
            let config = NiriConfig {
                instructions: own,
                template: t.map(|t| t.name.clone()),
                model: t.map(|t| t.model.clone()).filter(|m| !m.is_empty()).unwrap_or(p.model),
                effort: t.and_then(|t| t.effort).or(p.effort),
                tools: if q.tools.is_empty() { above.to_vec() } else { q.tools },
                closed: p.closed_tools,
                commands: p.commands && t.is_none_or(|t| t.commands) && q.commands.unwrap_or(true),
                machine: p.machine,
                folder: p.folder,
                command_seconds: p.command_seconds,
                rounds: t.and_then(|t| t.rounds),
                minutes: t.and_then(|t| t.minutes),
            };
            let now = tx.now();
            tx.insert(&NiriRow {
                id, user_id: tx.user()?, name: name.clone(), task: q.task.trim().into(), reply: q.reply, config: Json(config), spaces: Json(spaces), status: text_of(Status::New), about: None, result: None,
                question: Json(None), unread: false, done: 0, quiet: false, last: 0, seen: 0, entry: 0, queue: Json(vec![]), input: 0, output: 0, created_at: now, used_at: now,
            })?;
            twodb_agent::create_chat_in(tx, same(id), &name)?;
            twodb_agent::note_in(tx, same(id), "task", q.task.trim().into())
        })
        .await?;
    let then = if q.reply { "You get a message with its result. If you have nothing else to do until then, tell the user that it works on it, and end your turn." } else { "It works by itself." };
    Ok(format!("The Niri \"{said}\" has the id `{id}` (`<@{id}>` links to it). {then}"))
}

fn about(n: &NiriRow) -> String {
    let more = n.about.as_ref().map(|a| format!(": {}", short(a, 200))).unwrap_or_default();
    format!("- \"{}\" `{}`, {}{more}. {}Task: {}\n", n.name, n.id, n.status, if n.reply { "" } else { "Without a result for you. " }, line(&n.task, 150))
}
pub async fn list(who: Who, q: Find) -> Result<String> {
    let text = q.search.trim().to_lowercase();
    let now = who.cx.now();
    let all = who.cx.db().all(NiriRow::query().order(NiriRow::USED_AT.desc()).limit(1000)).await?;
    let fits = |n: &&NiriRow| if text.is_empty() { !is_old(&n.status, n.used_at, now) } else { n.name.to_lowercase().contains(&text) || n.task.to_lowercase().contains(&text) };
    let out: String = all.iter().filter(fits).take(30).map(about).collect();
    Ok(if out.is_empty() { "There are none.".into() } else { out })
}
async fn get(who: &Who, id: &str) -> Result<NiriRow> {
    who.cx.db().get::<NiriRow>(id.trim().parse().map_err(|_| wrong("This is no id of a Niri."))?).await?.ok_or_else(missing)
}
pub async fn read(who: Who, q: Read) -> Result<String> {
    let n = get(&who, &q.id).await?;
    let mut out = about(&n);
    if let Some(q) = &n.question.0 {
        out += &format!("\nIt asks the user: {}\n", q.text);
    }
    if q.steps {
        out += "\nWhat it did last:\n";
        let last = n.entry as u64;
        for e in twodb_agent::entries_of(&who.cx, same(n.id), last.saturating_sub(60), last).await? {
            out += &match e.item {
                Item::User { parts, .. } => format!("> {}\n", parts.iter().find_map(|p| if let agent_core::Part::Text { text } = p { Some(short(text, 2000)) } else { None }).unwrap_or_default()),
                Item::Reply(r) => {
                    let calls: String = r.calls.iter().map(|c| format!("[{} {}]\n", c.name, short(&c.input, 300))).collect();
                    format!("{}\n{calls}", short(r.text.trim(), 3000))
                }
                Item::Result { output, .. } => format!("= {}\n", short(output.text.trim(), 500)),
                Item::End { .. } => "---\n".into(),
                _ => String::new(),
            };
        }
        out = format!("{}{}", if out.len() > LONGEST { "[Only the end is shown.]\n" } else { "" }, tail(&out, LONGEST));
    }
    if let Some(r) = &n.result {
        out += &format!("\n{}:\n{}", if n.status == text_of(Status::Done) { "Its result" } else { "Its last words" }, short(r, LONGEST));
    }
    Ok(out)
}
pub async fn tell(who: Who, q: Tell) -> Result<String> {
    let n = get(&who, &q.id).await?;
    if q.text.trim().is_empty() || q.text.len() > 100_000 {
        return Err(wrong("The `text` is empty or too long."));
    }
    let chat: Id<Chat> = same(n.id);
    let waits = read_text::<Status>(&n.status)? == Status::Waiting;
    who.cx
        .db()
        .tx(move |tx| {
            if let Some(reply) = q.reply {
                tx.edit(&n.id, |n: &mut NiriRow| n.reply = reply)?;
            }
            let (id, text) = (format!("nora/{}", Id::<()>::new()), q.text.trim().to_owned());
            if waits {
                // In place of an answer of the user.
                twodb_agent::prompt_in(tx, chat, Queued { id, parts: vec![PromptPart::Text { text: format!("[From Nora:] {text}") }] }).map(drop)
            } else {
                twodb_agent::note_in(tx, chat, &id, text)
            }
        })
        .await?;
    twodb_agent::told(&who.cx, chat);
    Ok("It has the message, and begins with it as soon as it is free.".into())
}
pub async fn stop(who: Who, q: Which) -> Result<String> {
    let n = get(&who, &q.id).await?;
    if ![Status::Working, Status::Waiting].map(text_of).contains(&n.status) {
        return Ok("It was not working.".into());
    }
    let chat: Id<Chat> = same(n.id);
    debug_assert_ne!(chat, nora_chat(who.user));
    who.cx
        .db()
        .tx(move |tx| {
            // She knows it already.
            tx.edit(&n.id, |n: &mut NiriRow| n.quiet = true)?;
            twodb_agent::stop_in(tx, chat, true)
        })
        .await?;
    twodb_agent::told(&who.cx, chat);
    Ok("It is stopped. With `send_to_niri` it goes on.".into())
}
