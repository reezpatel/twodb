//! What the user can set. Each thing has a revision, so nobody overwrites what was changed on another device.
use crate::{Cx, DAY, Membrain, Tx, error, niris, tables::*, tools, wrong};
use dispatch_api as dispatch;
use membrain_api::*;
use membrain_core::{tools::is_rule, words::{is_zone, line, time}};
use serde::{Serialize, de::DeserializeOwned};
use twodb_sdk::prelude::*;
use tworouter_api::{AllModels, ListConnections};

const LONGEST: usize = 40_000;
const MOST_ITEMS: u64 = 200;

pub fn register(r: &mut Registrar<Membrain>) {
    r.method(get);
    r.method(save_preference);
    r.method(async |cx: Cx, q: SavePrompt| save(cx, "prompt", q.prompt).await);
    r.method(async |cx: Cx, q: DeletePrompt| delete(cx, crate::same(q.id)).await);
    r.method(async |cx: Cx, q: SaveSkill| save(cx, "skill", q.skill).await);
    r.method(async |cx: Cx, q: DeleteSkill| delete(cx, crate::same(q.id)).await);
    r.method(async |cx: Cx, q: SaveTemplate| save(cx, "template", q.template).await);
    r.method(async |cx: Cx, q: DeleteTemplate| delete(cx, crate::same(q.id)).await);
    r.method(async |cx: Cx, _: ListMachines| machines(&cx).await);
    r.method(async |cx: Cx, _: ListTools| tools::plugins::list(&cx));
    r.method(usage);
}

fn fresh() -> Preference {
    Preference { commands: true, folder: "~/membrain".into(), command_seconds: 120, zone: "UTC".into(), notify_waiting: true, notify_done: true, notify_failed: true, ..Preference::default() }
}
fn preference_id(tx: &Tx) -> Result<Id<PreferenceRow>> {
    Ok(Id::derived("membrain.preference", &tx.user()?.to_string()))
}
pub fn preference(tx: &Tx) -> Result<Preference> {
    Ok(tx.get::<PreferenceRow>(&preference_id(tx)?)?.map_or_else(fresh, |r| r.value.0))
}
fn put(tx: &Tx, p: &Preference) -> Result<()> {
    let (id, user, value) = (preference_id(tx)?, tx.user()?, Json(p.clone()));
    tx.tell([user], News::Settings);
    match tx.get::<PreferenceRow>(&id)? {
        Some(_) => tx.edit(&id, move |r: &mut PreferenceRow| r.value = value).map(drop),
        None => tx.insert(&PreferenceRow { id, user_id: user, value }),
    }
}
/// At the first visit, the time zone is that of the device.
pub fn begin(tx: &Tx, zone: Option<String>) -> Result<()> {
    match zone {
        Some(zone) if tx.get::<PreferenceRow>(&preference_id(tx)?)?.is_none() => put(tx, &Preference { zone, ..fresh() }),
        _ => Ok(()),
    }
}
/// The chosen model, or the first account of TwoRouter that has a usual one.
pub async fn model(cx: &Cx, chosen: &str) -> Result<Option<String>> {
    if !chosen.is_empty() {
        return Ok(Some(chosen.into()));
    }
    let all = cx.call(ListConnections {}).await.map_err(Error::from)?;
    Ok(all.into_iter().find_map(|c| Some(format!("{}/{}", c.name, c.default_model.filter(|m| !m.is_empty())?))))
}

/// Those of one kind, by name.
pub fn items<T: DeserializeOwned>(tx: &Tx, kind: &str) -> Result<Vec<T>> {
    let mut all = tx.all(ItemRow::query().filter(ItemRow::KIND.eq(kind.to_owned())))?;
    all.sort_by_key(|i| i.name.to_lowercase());
    all.into_iter().map(|i| serde_json::from_value(i.value.0).map_err(Error::internal)).collect()
}
async fn get(cx: Cx, _: GetSettings) -> Result<Settings> {
    cx.user()?;
    let models = cx.call(AllModels {}).await.map_err(Error::from)?;
    let models = models.into_iter().filter(|m| m.model.output.is_empty() || m.model.output.iter().any(|o| o == "text"));
    let models = models.map(|m| ModelChoice { name: m.model.name.unwrap_or(m.model.id), thinks: m.model.thinks, id: m.id }).collect();
    cx.db().tx(move |tx| Ok(Settings { preference: preference(tx)?, prompts: items(tx, "prompt")?, skills: items(tx, "skill")?, templates: items(tx, "template")?, models })).await
}

fn old() -> Error {
    error("membrain.changed", "This was changed on another device meanwhile. Load it again.")
}
fn text(t: &str, what: &str, most: usize) -> Result<()> {
    if t.len() > most { Err(wrong(format!("{what} is too long. At most {} KB fit.", most / 1000))) } else { Ok(()) }
}
fn rules(all: &mut Vec<String>) -> Result<()> {
    all.sort();
    all.dedup();
    match all.iter().find(|r| !is_rule(r)) {
        Some(r) => Err(wrong(format!("`{r}` is no tool. Write `plugin.*` or the name of a method."))),
        None if all.len() > 1000 => Err(wrong("These are too many tools.")),
        None => Ok(()),
    }
}
async fn save_preference(cx: Cx, q: SavePreference) -> Result<Preference> {
    let mut p = q.preference;
    text(&p.instructions, "The text", LONGEST)?;
    rules(&mut p.closed_tools)?;
    if !is_zone(&p.zone) {
        return Err(wrong("This time zone does not exist."));
    }
    p.folder = p.folder.trim().trim_end_matches('/').into();
    tools::commands::check_folder(&p.folder)?;
    p.command_seconds = p.command_seconds.clamp(5, tools::commands::LONGEST);
    (p.language, p.model) = (line(&p.language, 60), line(&p.model, 300));
    if let Some(m) = p.machine
        && !machines(&cx).await?.iter().any(|x| x.id == m)
    {
        return Err(wrong("This machine does not exist any more."));
    }
    cx.db()
        .tx(move |tx| {
            if preference(tx)?.revision != p.revision {
                return Err(old());
            }
            p.revision += 1;
            put(tx, &p)?;
            Ok(p)
        })
        .await
}

trait Item: Serialize + DeserializeOwned + Send + 'static {
    fn id(&self) -> Id<ItemRow>;
    fn revision(&mut self) -> &mut i64;
    fn name(&mut self) -> &mut String;
    fn check(&mut self) -> Result<()>;
}
/// `shorten` or `writing:shorten`, as it is typed after `/` or by a model.
fn is_word(name: &str) -> bool {
    !name.is_empty() && name.len() <= 60 && name.chars().all(|c| c.is_alphanumeric() || "-_:".contains(c))
}
macro_rules! item {
    ($ty:ident, |$i:ident| $check:block) => {
        impl Item for $ty {
            fn id(&self) -> Id<ItemRow> { crate::same(self.id) }
            fn revision(&mut self) -> &mut i64 { &mut self.revision }
            fn name(&mut self) -> &mut String { &mut self.name }
            fn check(&mut self) -> Result<()> { let $i = self; $check }
        }
    };
}
item!(PromptInfo, |p| {
    if !is_word(&p.name) || p.name == "compact" {
        return Err(wrong("The name can have letters, digits, `-`, `_` and `:`."));
    }
    p.description = line(&p.description, 200);
    text(&p.text, "The prompt", LONGEST)?;
    if p.text.trim().is_empty() { Err(wrong("The prompt is empty.")) } else { Ok(()) }
});
item!(SkillInfo, |s| {
    if !is_word(&s.name) {
        return Err(wrong("The name can have letters, digits, `-`, `_` and `:`."));
    }
    s.description = line(&s.description, 1000);
    if s.description.is_empty() {
        return Err(wrong("Say when it should be used. The agents only see this until they read it."));
    }
    text(&s.text, "The skill", LONGEST)?;
    let good = |p: &str| !p.is_empty() && p.len() <= 200 && !p.starts_with('/') && !p.contains(['\\', '\0']) && p.split('/').all(|x| !x.is_empty() && x != "." && x != "..");
    if s.files.iter().any(|f| !good(&f.path)) {
        return Err(wrong("The path of a file must be like `examples/mail.md`."));
    }
    s.files.sort_by(|a, b| a.path.cmp(&b.path));
    if s.files.windows(2).any(|w| w[0].path == w[1].path) {
        return Err(wrong("Two files have the same path."));
    }
    s.files.iter().try_for_each(|f| text(&f.text, "A file", 256_000))?;
    if s.files.iter().map(|f| f.text.len()).sum::<usize>() > 1_000_000 { Err(wrong("A skill can have at most 1 MB.")) } else { Ok(()) }
});
item!(TemplateInfo, |t| {
    t.description = line(&t.description, 500);
    text(&t.instructions, "The text", LONGEST)?;
    t.model = line(&t.model, 300);
    t.rounds = t.rounds.map(|r| r.clamp(1, 100));
    t.minutes = t.minutes.map(|m| m.clamp(1, 24 * 60));
    rules(&mut t.tools)
});

async fn save<T: Item>(cx: Cx, kind: &'static str, mut i: T) -> Result<T> {
    let user = cx.user()?;
    *i.name() = line(i.name(), 60);
    if i.name().is_empty() {
        return Err(wrong("The name is missing."));
    }
    i.check()?;
    cx.db()
        .tx(move |tx| {
            let id = i.id();
            let name = i.name().clone();
            let all = tx.all(ItemRow::query().filter(ItemRow::KIND.eq(kind.to_owned())))?;
            let there = all.iter().find(|x| x.id == id);
            if there.map_or(0, |x| x.revision) != *i.revision() {
                return Err(old());
            }
            if all.iter().any(|x| x.id != id && x.name.to_lowercase() == name.to_lowercase()) {
                return Err(wrong(format!("There is another one with the name \"{name}\".")));
            }
            *i.revision() += 1;
            let row = ItemRow { id, user_id: user, kind: kind.into(), name, revision: *i.revision(), value: Json(serde_json::to_value(&i).map_err(Error::internal)?) };
            match there {
                Some(_) => drop(tx.edit(&id, move |r: &mut ItemRow| *r = row)?),
                None if all.len() as u64 >= MOST_ITEMS => return Err(wrong("There are too many already.")),
                None => tx.insert(&row)?,
            }
            tx.tell([user], News::Settings);
            Ok(i)
        })
        .await
}
async fn delete(cx: Cx, id: Id<ItemRow>) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            if tx.get::<ItemRow>(&id)?.is_some() {
                tx.delete::<ItemRow>(&id)?;
                tx.tell([user], News::Settings);
            }
            Ok(())
        })
        .await
}

pub async fn machines(cx: &Cx) -> Result<Vec<MachineInfo>> {
    let me = cx.user()?;
    let people = cx.members().await?;
    let all = cx.call(dispatch::ListMachines {}).await.map_err(Error::from)?;
    let one = |m: dispatch::Machine| MachineInfo {
        id: m.id, name: m.name, system: m.system, online: m.online, commands: m.commands, mine: m.user == me,
        owner: people.iter().find(|p| p.user == m.user).map(|p| p.name.clone()).unwrap_or_default(),
    };
    Ok(all.into_iter().map(one).collect())
}

async fn usage(cx: Cx, q: ListUsage) -> Result<Usage> {
    cx.user()?;
    let days = i64::from(q.days.clamp(1, 90));
    cx.db()
        .tx(move |tx| {
            let from = time(tx.now() - (days - 1) * DAY, &preference(tx)?.zone, "%Y-%m-%d");
            let tokens = tx.all(TokensRow::query().filter(TokensRow::DAY.ge(from)).order(TokensRow::DAY.desc()))?;
            let tokens = tokens.into_iter().map(|t| TokensUsed { day: t.day, model: t.model, nora: t.nora, requests: t.requests, input: t.input, cached: t.cached, output: t.output }).collect();
            let calls = tx.all(CallRow::query().filter(CallRow::AT.gt(tx.now() - days * DAY)).order(CallRow::AT.desc()).limit(200))?;
            let calls = calls.into_iter().map(|c| Ok(CallInfo { at: c.at, niri: niris::name_of(tx, c.niri_id)?, method: c.method, error: c.error, milliseconds: c.milliseconds })).collect::<Result<_>>()?;
            Ok(Usage { tokens, calls })
        })
        .await
}
