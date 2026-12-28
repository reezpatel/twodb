//! What may be changed, by a method or in an app or worker that was offline, and what follows from it.
use crate::{Decode, Tx, error, key, missing, now, shared::place};
use decode_api::*;
use decode_core::{Check, Scoped, invalid, overlap, same_name};
use twodb_sdk::{Row, prelude::*};

/// Shared by the workspace, with a name that only one has among those for the same folders and agents.
pub trait Named: Row<Contract = Contract> + Scoped + Check + PartialEq {
    const WHAT: &'static str;
    fn edited(&mut self) -> (&mut UserId, &mut i64);
}
macro_rules! named {
    ($($row:ty: $what:literal;)*) => {$(
        impl Named for $row {
            const WHAT: &'static str = $what;
            fn edited(&mut self) -> (&mut UserId, &mut i64) {
                (&mut self.edited_by, &mut self.edited_at)
            }
        }
    )*};
}
named! {
    PromptRow: "prompt";
    SkillRow: "skill";
    McpServerRow: "MCP server";
    SubagentRow: "sub-agent";
}

pub fn register(r: &mut Registrar<Decode>) {
    r.check(|_, c: &Change<InstructionRow>| c.new.as_ref().map_or(Ok(()), Check::check));
    r.check(named::<PromptRow>);
    r.check(named::<SkillRow>);
    r.check(named::<SubagentRow>);
    r.check(|tx, c: &Change<McpServerRow>| {
        let before = c.old.as_ref().map(|o| o.secrets.0.clone()).unwrap_or_default();
        match &c.new {
            Some(new) if new.secrets.0 != before => Err(invalid("Which secrets there are is filled in by the server.")),
            _ => named(tx, c),
        }
    });
    r.check(|_, c: &Change<SkillFileRow>| c.new.as_ref().map_or(Ok(()), Check::check));
    r.check(|_, c: &Change<MemoryRow>| c.new.as_ref().map_or(Ok(()), Check::check));
    r.check(|_, c: &Change<SessionMemoryRow>| c.new.as_ref().map_or(Ok(()), Check::check));
    r.check(|_, _: &Change<AgentRow>| Err(error("forbidden", "Only the plugin itself says which agents it has.")));
    r.check(folder);
    r.check(worker);
    r.check(|tx, c: &Change<PreferenceRow>| match &c.new {
        Some(new) if new.id != PreferenceRow::id_of(tx.user()?) => Err(invalid("The id of the choices comes from their user.")),
        _ => Ok(()),
    });

    r.on_change(|tx, c: &Change<InstructionRow>| {
        log(tx, "instructions", "", c)?;
        stamp(tx, c, |r| (&mut r.edited_by, &mut r.edited_at))
    });
    r.on_change(changed::<PromptRow>);
    r.on_change(changed::<SkillRow>);
    r.on_change(changed::<SubagentRow>);
    r.on_change(|tx, c: &Change<McpServerRow>| {
        if let (Some(old), None) = (&c.old, &c.new) {
            tx.encrypted_kv().delete(&place(old.id))?;
        }
        changed(tx, c)
    });
    r.on_change(|tx, c: &Change<SkillFileRow>| {
        let path = c.new.as_ref().or(c.old.as_ref()).map(|f| f.path.clone()).unwrap_or_default();
        log(tx, "file of a skill", &path, c)
    });
    r.on_change(|tx, c: &Change<MemoryRow>| stamp(tx, c, |r| (&mut r.edited_by, &mut r.edited_at)));
}

fn named<R: Named>(tx: &Tx, c: &Change<R>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    new.check()?;
    let old = c.old.as_ref();
    if old.is_some_and(|o| o.name() == new.name() && o.scopes() == new.scopes()) {
        return Ok(());
    }
    // One that is gone may stay in the list, as may a folder of somebody else.
    for s in new.scopes().unwrap_or_default().iter().filter(|s| !old.and_then(Scoped::scopes).unwrap_or_default().contains(s)) {
        let there = match s {
            Scope::Space { id } => tx.spaces()?.iter().any(|(s, _)| s == id),
            Scope::Folder { id } => tx.get::<FolderRow>(id)?.is_some(),
            Scope::Subagent { id } => tx.get::<SubagentRow>(id)?.is_some(),
            Scope::Agent { name } => tx.get::<AgentRow>(&AgentRow::id_of(name))?.is_some(),
        };
        if !there {
            return Err(invalid("Something that it is for does not exist any more."));
        }
    }
    // There are few of them. The new row is in the table already.
    if tx.all(R::query())?.iter().filter(|o| same_name(o.name(), new.name()) && overlap(o.scopes(), new.scopes())).count() < 2 {
        return Ok(());
    }
    let whom = if new.scopes().is_none() { "" } else { " for the same space, folder or agent" };
    Err(Error::new("decode.name_taken", format!("There is already a {} with this name{whom}.", R::WHAT)))
}
fn changed<R: Named>(tx: &Tx, c: &Change<R>) -> Result<()> {
    let name = c.new.as_ref().or(c.old.as_ref()).map(|r| r.name().to_string()).unwrap_or_default();
    log(tx, R::WHAT, &name, c)?;
    stamp(tx, c, R::edited)
}
/// They reach the machines of everybody, so it should be known who changed them.
fn log<R>(tx: &Tx, what: &str, name: &str, c: &Change<R>) -> Result<()> {
    let did = if c.old.is_none() { "added" } else if c.new.is_none() { "deleted" } else { "changed" };
    info!(user = %tx.user()?, what, name, did, "shared settings changed");
    Ok(())
}
/// Who changed it and when, whatever the app says.
fn stamp<R: Row<Contract = Contract> + Clone>(tx: &Tx, c: &Change<R>, edited: impl Fn(&mut R) -> (&mut UserId, &mut i64)) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    let (user, mut row) = (tx.user()?, new.clone());
    let (by, at) = edited(&mut row);
    let old = c.old.clone().map(|mut o| *edited(&mut o).1);
    // An edit made offline keeps its time.
    if *by == user && *at <= now() && old.is_none_or(|o| o < *at) {
        return Ok(());
    }
    tx.edit(&new.key(), |r: &mut R| {
        let (by, at) = edited(r);
        (*by, *at) = (user, now());
    })
    .map(drop)
}

/// The entry of the worker belongs to the key it signed in with.
fn folder(tx: &Tx, c: &Change<FolderRow>) -> Result<()> {
    let Some(row) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let w = tx.get::<WorkerRow>(&row.worker_id)?;
    if let Some(key) = key(tx.caller())
        && w.as_ref().is_some_and(|w| w.key != key)
    {
        return Err(error("forbidden", "This folder is on another machine."));
    }
    let Some(new) = &c.new else { return Ok(()) };
    if w.ok_or_else(missing)?.user_id != tx.user()? {
        return Err(error("forbidden", "This worker belongs to somebody else."));
    }
    if tx.spaces_of::<FolderRow>(&new.id)?.len() > 1 {
        return Err(invalid("A folder can only be in one space."));
    }
    if c.old.as_ref().is_some_and(|o| (o.worker_id, &o.path, o.added_at) != (new.worker_id, &new.path, new.added_at)) {
        return Err(invalid("Only the names of a folder can change."));
    }
    new.check()
}
/// Everything else comes from the worker itself, see `workers`.
fn worker(tx: &Tx, c: &Change<WorkerRow>) -> Result<()> {
    let (Some(old), Some(new)) = (&c.old, &c.new) else { return Err(error("forbidden", "Only a worker adds itself.")) };
    if old.user_id != tx.user()? || key(tx.caller()).is_some() {
        return Err(error("forbidden", "This worker belongs to somebody else."));
    }
    if (WorkerRow { name: new.name.clone(), ..old.clone() }) != *new {
        return Err(invalid("Only the name of a worker can change."));
    }
    new.check()
}
