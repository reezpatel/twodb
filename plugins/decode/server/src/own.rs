//! What only one user has for an agent of theirs, such as Nora. It is in tables that are never synced, and only their own calls reach it.
use crate::{Cx, Decode, Tx, error, missing, shared::place, tables::*};
use decode_api::*;
use decode_core::{Check, fill, in_all_spaces, invalid, same_name};
use std::collections::BTreeMap;
use twodb_sdk::prelude::*;

const MOST: usize = 200;
type Secrets = BTreeMap<String, String>;

pub fn register(r: &mut Registrar<Decode>) {
    r.method(list);
    r.method(save);
    r.method(delete);
    r.method(set_secret);
    r.method(use_shared);
    r.method(for_agent);
    r.method(adopt);
}

fn row_id(id: Id<Own>) -> Result<Id<OwnRow>> {
    id.to_string().parse().map_err(Error::internal)
}
fn secret_place(id: Id<OwnRow>) -> String {
    format!("own/{id}")
}
fn read(row: OwnRow) -> Result<OwnItem> {
    serde_json::from_value(row.item.0).map_err(Error::internal)
}
/// Of the calling user.
fn all(tx: &Tx, agent: &str) -> Result<(Vec<OwnSkill>, Vec<OwnServer>)> {
    let mut rows = tx.all(OwnRow::query().filter(OwnRow::AGENT.eq(agent.to_owned())))?;
    rows.sort_by_key(|r| r.name.to_lowercase());
    let (mut skills, mut servers) = (vec![], vec![]);
    for r in rows {
        match read(r)? {
            OwnItem::Skill { skill } => skills.push(skill),
            OwnItem::Server { server } => servers.push(server),
        }
    }
    Ok((skills, servers))
}

/// As it is typed after `/`, or by a model. Skills that Membrain had before may have such names too.
fn is_word(name: &str) -> bool {
    !name.is_empty() && name.len() <= 60 && name.chars().all(|c| c.is_alphanumeric() || "-_:".contains(c))
}
fn check(item: &mut OwnItem) -> Result<()> {
    match item {
        OwnItem::Skill { skill: s } => {
            s.name = s.name.trim().into();
            if !is_word(&s.name) {
                return Err(invalid("The name can have letters, digits, `-`, `_` and `:`."));
            }
            s.description = s.description.split_whitespace().collect::<Vec<_>>().join(" ");
            if s.description.is_empty() {
                return Err(invalid("Say when it should be used. The agent only sees this until it reads it."));
            }
            if s.description.chars().count() > 1000 || s.text.len() > decode_core::LONGEST_TEXT {
                return Err(invalid("The skill is too long."));
            }
            let good = |p: &str| !p.is_empty() && p.len() <= 200 && !p.starts_with('/') && !p.contains(['\\', '\0']) && p.split('/').all(|x| !x.is_empty() && x != "." && x != "..");
            if s.files.iter().any(|f| !good(&f.path)) {
                return Err(invalid("The path of a file must be like `examples/mail.md`."));
            }
            s.files.sort_by(|a, b| a.path.cmp(&b.path));
            if s.files.windows(2).any(|w| w[0].path == w[1].path) {
                return Err(invalid("Two files have the same path."));
            }
            if s.files.iter().map(|f| f.text.len()).sum::<usize>() > 1_000_000 { Err(invalid("The files of a skill can have at most 1 MB together.")) } else { Ok(()) }
        }
        // The same rules as for a shared one.
        OwnItem::Server { server: s } => McpServerRow {
            id: Id::new(), name: s.name.clone(), command: None, arguments: Json(vec![]), variables: Json(BTreeMap::new()), address: Some(s.address.clone()), headers: Json(s.headers.clone()),
            secrets: Json(vec![]), enabled: true, edited_by: Id::new(), edited_at: 0, scopes: Json(None),
        }
        .check(),
    }
}

/// For all or for spaces, and whether the user wants it. Only servers with an address: there is no machine here.
struct Offered {
    skills: Vec<SkillRow>,
    servers: Vec<McpServerRow>,
    off: Vec<String>,
}
fn offered(tx: &Tx, agent: &str) -> Result<Offered> {
    let fits = |s: &Option<Vec<Scope>>| s.as_ref().is_none_or(|s| s.iter().any(|s| matches!(s, Scope::Space { .. })));
    Ok(Offered {
        skills: tx.all(SkillRow::query().filter(SkillRow::ENABLED.eq(true)).order(SkillRow::NAME.asc()))?.into_iter().filter(|s| fits(&s.scopes.0)).collect(),
        servers: tx.all(McpServerRow::query().filter(McpServerRow::ENABLED.eq(true)).order(McpServerRow::NAME.asc()))?.into_iter().filter(|s| s.address.is_some() && fits(&s.scopes.0)).collect(),
        off: tx.all(NotUsedRow::query().filter(NotUsedRow::AGENT.eq(agent.to_owned())))?.into_iter().map(|n| n.item).collect(),
    })
}
async fn list(cx: Cx, q: ListOwn) -> Result<OwnList> {
    cx.user()?;
    cx.db()
        .tx(move |tx| {
            let (skills, servers) = all(tx, &q.agent)?;
            let o = offered(tx, &q.agent)?;
            let spaces = |s: &Option<Vec<Scope>>| s.iter().flatten().filter_map(|s| if let Scope::Space { id } = s { Some(*id) } else { None }).collect();
            let mut shared: Vec<SharedItem> = o.skills.iter().map(|s| SharedItem { id: s.id.to_string(), skill: true, name: s.name.clone(), about: s.description.clone(), spaces: spaces(&s.scopes.0), on: true }).collect();
            shared.extend(o.servers.iter().map(|s| SharedItem { id: s.id.to_string(), skill: false, name: s.name.clone(), about: s.address.clone().unwrap_or_default(), spaces: spaces(&s.scopes.0), on: true }));
            shared.iter_mut().for_each(|s| s.on = !o.off.contains(&s.id));
            Ok(OwnList { skills, servers, shared })
        })
        .await
}
async fn save(cx: Cx, q: SaveOwn) -> Result<()> {
    let user = cx.user()?;
    if q.agent.is_empty() || q.agent.len() > 50 || !q.agent.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return Err(invalid("The id of an agent is that of its plugin."));
    }
    let mut item = q.item;
    check(&mut item)?;
    cx.db()
        .tx(move |tx| {
            let (id, name, revision, skill) = match &item {
                OwnItem::Skill { skill: s } => (s.id, s.name.clone(), s.revision, true),
                OwnItem::Server { server: s } => (s.id, s.name.clone(), s.revision, false),
            };
            let id = row_id(id)?;
            let there = tx.get::<OwnRow>(&id)?;
            if there.as_ref().is_some_and(|t| t.agent != q.agent) || there.as_ref().map_or(0, |t| t.revision) != revision {
                return Err(error("decode.changed", "This was changed on another device meanwhile. Load it again."));
            }
            let (skills, servers) = all(tx, &q.agent)?;
            let taken = if skill { skills.iter().any(|s| row_id(s.id).ok() != Some(id) && same_name(&s.name, &name)) } else { servers.iter().any(|s| row_id(s.id).ok() != Some(id) && same_name(&s.name, &name)) };
            if taken {
                return Err(error("decode.name_taken", "There is already one with this name."));
            }
            if there.is_none() && skills.len() + servers.len() >= MOST {
                return Err(invalid("There are too many already."));
            }
            match &mut item {
                OwnItem::Skill { skill: s } => s.revision += 1,
                OwnItem::Server { server: s } => {
                    s.revision += 1;
                    // The screen may not know yet about one that was just added.
                    s.secrets = tx.encrypted_kv().get::<Secrets>(&secret_place(id))?.map(Secret::into_revealed).unwrap_or_default().into_keys().collect();
                }
            }
            let row = OwnRow { id, user_id: user, agent: q.agent, name, revision: revision + 1, item: Json(serde_json::to_value(&item).map_err(Error::internal)?) };
            if there.is_some() { tx.edit(&id, move |r: &mut OwnRow| *r = row).map(drop) } else { tx.insert(&row) }
        })
        .await
}
async fn delete(cx: Cx, q: DeleteOwn) -> Result<()> {
    cx.user()?;
    cx.db().tx(move |tx| remove(tx, row_id(q.id)?)).await
}
/// With its secrets.
fn remove(tx: &Tx, id: Id<OwnRow>) -> Result<()> {
    if tx.get::<OwnRow>(&id)?.is_some() {
        tx.delete::<OwnRow>(&id)?;
        tx.encrypted_kv().delete(&secret_place(id))?;
    }
    Ok(())
}
/// Somebody left.
pub fn forget(tx: &Tx, user: UserId) -> Result<()> {
    for r in tx.all(OwnRow::query().filter(OwnRow::USER_ID.eq(user)))? {
        remove(tx, r.id)?;
    }
    for n in tx.all(NotUsedRow::query().filter(NotUsedRow::USER_ID.eq(user)))? {
        tx.delete::<NotUsedRow>(&n.id)?;
    }
    Ok(())
}
async fn set_secret(cx: Cx, q: SetOwnSecret) -> Result<()> {
    let user = cx.user()?;
    decode_core::variable(&q.name)?;
    if q.value.as_ref().is_some_and(|v| v.is_empty() || v.len() > 10_000 || v.contains(['\n', '\r', '\0'])) {
        return Err(invalid("A secret is one line."));
    }
    cx.db()
        .tx(move |tx| {
            let id = row_id(q.server)?;
            let row = tx.get::<OwnRow>(&id)?.ok_or_else(missing)?;
            let OwnItem::Server { mut server } = read(row)? else { return Err(missing()) };
            let mut all = tx.encrypted_kv().get::<Secrets>(&secret_place(id))?.map(Secret::into_revealed).unwrap_or_default();
            info!(%user, server = %id, name = %q.name, deleted = q.value.is_none(), "secret changed");
            match q.value {
                Some(v) => drop(all.insert(q.name, v)),
                None => drop(all.remove(&q.name)),
            }
            if all.len() > 50 {
                return Err(invalid("These are too many secrets for one server."));
            }
            tx.encrypted_kv().set(&secret_place(id), &all)?;
            // Not a new revision: a form that is open can still be saved.
            server.secrets = all.into_keys().collect();
            let item = Json(serde_json::to_value(OwnItem::Server { server }).map_err(Error::internal)?);
            tx.edit(&id, move |r: &mut OwnRow| r.item = item).map(drop)
        })
        .await
}
async fn use_shared(cx: Cx, q: UseShared) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let id = Id::derived("decode.not_used", &format!("{user}/{}/{}", q.agent, q.id));
            match (tx.get::<NotUsedRow>(&id)?, q.on) {
                (Some(_), true) => tx.delete::<NotUsedRow>(&id).map(drop),
                (None, false) => {
                    let o = offered(tx, &q.agent)?;
                    if !o.skills.iter().any(|s| s.id.to_string() == q.id) && !o.servers.iter().any(|s| s.id.to_string() == q.id) {
                        return Err(missing());
                    }
                    tx.insert(&NotUsedRow { id, user_id: user, agent: q.agent, item: q.id })
                }
                _ => Ok(()),
            }
        })
        .await
}

fn agent(cx: &Cx) -> Result<&'static str> {
    match cx.caller() {
        Principal::Plugin(p) => Ok(p),
        _ => Err(error("forbidden", "Only a plugin can ask for this.")),
    }
}
async fn for_agent(cx: Cx, _: ForAgent) -> Result<AgentHas> {
    let agent = agent(&cx)?;
    cx.user()?;
    cx.db()
        .tx(move |tx| {
            let (mut skills, servers) = all(tx, agent)?;
            let (o, spaces) = (offered(tx, agent)?, tx.spaces()?);
            skills.retain(|s| s.enabled);
            let names: Vec<String> = skills.iter().map(|s| s.name.clone()).collect();
            let names: Vec<&str> = names.iter().map(|n| &**n).collect();
            for (name, s) in in_all_spaces(o.skills.iter().filter(|s| !o.off.contains(&s.id.to_string())), &spaces, &names) {
                let files = tx.all(SkillFileRow::query().filter(SkillFileRow::SKILL_ID.eq(s.id)))?;
                // The agent reads them with a tool, so only texts.
                let files = files.into_iter().filter(|f| !f.base64).map(|f| OwnFile { path: f.path, text: f.data }).collect();
                let id = s.id.to_string().parse().map_err(Error::internal)?;
                skills.push(OwnSkill { id, revision: 0, name, description: s.description.clone(), text: s.text.clone(), files, enabled: true });
            }
            let mut has = AgentHas { skills, servers: vec![], problems: vec![] };
            let secrets = |place: String| Ok::<_, Error>(tx.encrypted_kv().get::<Secrets>(&place)?.map(Secret::into_revealed).unwrap_or_default());
            let own: Vec<&OwnServer> = servers.iter().filter(|s| s.enabled).collect();
            for s in &own {
                add(&mut has, s.name.clone(), &s.address, &s.headers, secrets(secret_place(row_id(s.id)?))?);
            }
            let names: Vec<&str> = own.iter().map(|s| &*s.name).collect();
            for (name, s) in in_all_spaces(o.servers.iter().filter(|s| !o.off.contains(&s.id.to_string())), &spaces, &names) {
                add(&mut has, name, s.address.as_deref().unwrap_or_default(), &s.headers.0, secrets(place(s.id))?);
            }
            Ok(has)
        })
        .await
}
fn add(has: &mut AgentHas, name: String, address: &str, headers: &BTreeMap<String, String>, secrets: Secrets) {
    let ready = || {
        let headers = headers.iter().map(|(k, v)| Ok((k.clone(), fill(v, &secrets)?))).collect::<std::result::Result<_, String>>()?;
        Ok::<_, String>((fill(address, &secrets)?, headers))
    };
    match ready() {
        Ok((address, headers)) => has.servers.push(ReadyServer { name, address, headers, secrets: secrets.into_values().collect() }),
        Err(missing) => has.problems.push(format!("The MCP server `{name}` is missing, as its secret {missing} has no value.")),
    }
}
async fn adopt(cx: Cx, q: AdoptSkills) -> Result<()> {
    let (agent, user) = (agent(&cx)?, cx.user()?);
    cx.db()
        .tx(move |tx| {
            for mut s in q.skills {
                let id = row_id(s.id)?;
                if tx.get::<OwnRow>(&id)?.is_some() {
                    continue;
                }
                let (there, _) = all(tx, agent)?;
                let base = s.name.clone();
                let mut n = 1;
                while there.iter().any(|t| same_name(&t.name, &s.name)) {
                    n += 1;
                    s.name = format!("{base}-{n}");
                }
                s.revision = s.revision.max(1);
                let (name, revision) = (s.name.clone(), s.revision);
                let item = Json(serde_json::to_value(OwnItem::Skill { skill: s }).map_err(Error::internal)?);
                tx.insert(&OwnRow { id, user_id: user, agent: agent.into(), name, revision, item })?;
            }
            Ok(())
        })
        .await
}
