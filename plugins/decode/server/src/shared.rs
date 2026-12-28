//! What all members share, and the choices of one.
use crate::{Cx, Decode, Tx, error, key, missing, now};
use decode_api::*;
use decode_core::Check;
use std::collections::BTreeMap;
use twodb_sdk::{Row, prelude::*};

/// Of all secrets of a server together, as they are one value in the store.
const MOST_SECRETS: usize = 60_000;

pub fn register(r: &mut Registrar<Decode>) {
    r.method(start);
    r.method(save);
    r.method(delete);
    r.method(skill_files);
    r.method(async |cx: Cx, q: SaveSkillFile| cx.db().tx(move |tx| put(tx, q.file)).await);
    r.method(async |cx: Cx, q: DeleteSkillFile| cx.db().delete::<SkillFileRow>((q.skill, q.path)).await);
    r.method(set_secret);
    r.method(secrets);
    r.method(secrets_for_plugin);
    r.method(set_agents);
    r.method(save_preference);
}

async fn start(cx: Cx, _: Start) -> Result<Overview> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let mut folders = vec![];
            for folder in tx.all(FolderRow::query())? {
                // Without a space it is about to be deleted.
                if let Some(space) = tx.spaces_of::<FolderRow>(&folder.id)?.pop() {
                    folders.push(FolderInfo { folder, space });
                }
            }
            Ok(Overview {
                instruction: tx.get(&InstructionRow::the_id())?,
                prompts: tx.all(PromptRow::query().order(PromptRow::NAME.asc()))?,
                skills: tx.all(SkillRow::query().order(SkillRow::NAME.asc()))?,
                mcp_servers: tx.all(McpServerRow::query().order(McpServerRow::NAME.asc()))?,
                subagents: tx.all(SubagentRow::query().order(SubagentRow::NAME.asc()))?,
                agents: tx.all(AgentRow::query().order(AgentRow::TITLE.asc()))?,
                workers: tx.all(WorkerRow::query().order(WorkerRow::NAME.asc()))?,
                folders,
                preference: preference(tx, user)?,
            })
        })
        .await
}
fn preference(tx: &Tx, user: UserId) -> Result<PreferenceRow> {
    let id = PreferenceRow::id_of(user);
    Ok(tx.get(&id)?.unwrap_or(PreferenceRow { id, user_id: user, away: false }))
}
async fn save_preference(cx: Cx, q: SavePreference) -> Result<PreferenceRow> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let row = PreferenceRow { away: q.away, ..preference(tx, user)? };
            put(tx, row.clone()).map(|_| row)
        })
        .await
}

/// Adds the row, or changes the one with its id.
pub fn put<R: Row<Contract = Contract> + PartialEq>(tx: &Tx, row: R) -> Result<()> {
    match tx.get::<R>(&row.key())? {
        Some(old) if old == row => Ok(()),
        Some(_) => tx.edit(&row.key(), |r: &mut R| *r = row).map(drop),
        None => tx.insert(&row),
    }
}
async fn save(cx: Cx, q: SaveShared) -> Result<()> {
    cx.db()
        .tx(move |tx| match q.item {
            Shared::Instruction { row } => put(tx, row),
            Shared::Prompt { row } => put(tx, row),
            Shared::Skill { row } => put(tx, row),
            Shared::Subagent { row } => put(tx, row),
            // The screen may not know yet about a secret that was just added.
            Shared::McpServer { mut row } => {
                row.secrets = Json(tx.get::<McpServerRow>(&row.id)?.map(|o| o.secrets.0).unwrap_or_default());
                put(tx, row)
            }
        })
        .await
}
async fn delete(cx: Cx, q: DeleteShared) -> Result<()> {
    match q.item {
        SharedId::Prompt { id } => cx.db().delete::<PromptRow>(id).await,
        SharedId::Skill { id } => cx.db().delete::<SkillRow>(id).await,
        SharedId::McpServer { id } => cx.db().delete::<McpServerRow>(id).await,
        SharedId::Subagent { id } => cx.db().delete::<SubagentRow>(id).await,
    }
}
async fn skill_files(cx: Cx, q: SkillFiles) -> Result<Vec<SkillFileRow>> {
    cx.db().all(SkillFileRow::query().filter(SkillFileRow::SKILL_ID.eq(q.skill))).await
}

type Secrets = BTreeMap<String, String>;
pub fn place(server: Id<McpServerRow>) -> String {
    format!("mcp/{server}")
}
async fn set_secret(cx: Cx, q: SetSecret) -> Result<()> {
    decode_core::variable(&q.name)?;
    if q.value.as_ref().is_some_and(|v| v.is_empty() || v.contains(['\n', '\r', '\0'])) {
        return Err(decode_core::invalid("A secret is one line."));
    }
    let user = cx.user()?;
    // Not checked, as only the server may change the list of names.
    cx.db()
        .unfiltered("the names of the secrets")
        .tx(move |tx| {
            tx.get::<McpServerRow>(&q.server)?.ok_or_else(missing)?;
            let mut all = tx.encrypted_kv().get::<Secrets>(&place(q.server))?.map(Secret::into_revealed).unwrap_or_default();
            info!(%user, server = %q.server, name = %q.name, deleted = q.value.is_none(), "secret changed");
            match q.value {
                Some(v) => drop(all.insert(q.name, v)),
                None => drop(all.remove(&q.name)),
            }
            if all.len() > 50 || all.iter().map(|(n, v)| n.len() + v.len()).sum::<usize>() > MOST_SECRETS {
                return Err(decode_core::invalid("These are too many secrets for one server."));
            }
            tx.encrypted_kv().set(&place(q.server), &all)?;
            let names = all.into_keys().collect();
            // Also with the same names: workers ask again when the time has changed.
            tx.edit(&q.server, |s: &mut McpServerRow| (s.secrets, s.edited_by, s.edited_at) = (Json(names), user, now().max(s.edited_at + 1))).map(drop)
        })
        .await
}
async fn secrets_for_plugin(cx: Cx, q: SecretsForPlugin) -> Result<Secrets> {
    let (Principal::Plugin(plugin), user) = (cx.caller(), cx.user()?) else { return Err(error("forbidden", "Only a plugin can read secrets this way.")) };
    info!(plugin, %user, server = %q.server, "a plugin reads the secrets of an MCP server");
    cx.db()
        .tx(move |tx| {
            tx.get::<McpServerRow>(&q.server)?.ok_or_else(missing)?;
            Ok(tx.encrypted_kv().get::<Secrets>(&place(q.server))?.map(Secret::into_revealed).unwrap_or_default())
        })
        .await
}
async fn set_agents(cx: Cx, q: SetAgents) -> Result<()> {
    let Principal::Plugin(plugin) = cx.caller() else { return Err(error("forbidden", "Only a plugin says which agents it has.")) };
    let mine = format!("{plugin}/");
    if q.agents.iter().any(|a| !a.name.starts_with(&mine)) {
        return Err(decode_core::invalid("The name of an agent begins with its plugin."));
    }
    cx.db()
        .unfiltered("which agents a plugin has")
        .tx(move |tx| {
            for old in tx.all(AgentRow::query())?.iter().filter(|a| a.name.starts_with(&mine) && !q.agents.iter().any(|n| n.name == a.name)) {
                tx.delete::<AgentRow>(&old.id)?;
            }
            for a in q.agents {
                let row = AgentRow { id: AgentRow::id_of(&a.name), name: a.name, title: a.title };
                row.check()?;
                put(tx, row)?;
            }
            Ok(())
        })
        .await
}
/// Only for a worker that is in the list. Nobody else has a reason to see them.
async fn secrets(cx: Cx, q: ServerSecrets) -> Result<Secrets> {
    let (user, by) = (cx.user()?, key(cx.caller()));
    cx.db()
        .tx(move |tx| {
            let mine = tx.all(WorkerRow::query().filter(WorkerRow::USER_ID.eq(user)))?;
            if !mine.iter().any(|w| Some(&w.key) == by.as_ref()) {
                return Err(error("forbidden", "Only a worker can read secrets."));
            }
            tx.get::<McpServerRow>(&q.server)?.ok_or_else(missing)?;
            Ok(tx.encrypted_kv().get::<Secrets>(&place(q.server))?.map(Secret::into_revealed).unwrap_or_default())
        })
        .await
}
