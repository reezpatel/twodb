//! What the workspace shares. Reading works without a network; changes are made on the server, which checks them.
use crate::{Decode, blocking};
use decode_api::*;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::time::timeout;
use twodb_client::Rows;
use twodb_contract::{Error, Method, Request, Result, Row, SpaceId, WorkspaceId};

/// A change is made already; this is only so that the next reading has it.
const FRESH: Duration = Duration::from_secs(10);

impl Decode {
    /// For screens: a method of Decode or of the server, with these spaces.
    pub async fn call_json(&self, method: &str, params: Value, spaces: &[SpaceId]) -> Result<Value> {
        if let Some(read) = here(method, params.clone(), self.w.home().workspace)? {
            // Before the first sync there is nothing here, and that would look like an empty workspace.
            if self.w.state().last_sync.is_none() {
                self.w.sync_now().await?;
            }
            let w = self.w.clone();
            return blocking(move || w.read(|r| read(&r.in_spaces(&[])))).await;
        }
        let done = self.w.call_json_in(method, params, spaces).await?;
        if method.starts_with("decode.") && method != CreateTicket::NAME {
            let _ = timeout(FRESH, self.w.sync_now()).await;
        }
        Ok(done)
    }
}

type Read = Box<dyn FnOnce(&Rows) -> Result<Value> + Send>;
fn from<M: Method>(params: Value, f: impl FnOnce(&Rows, M) -> Result<M::Output> + Send + 'static) -> Result<Option<Read>> {
    let q: M = serde_json::from_value(params).map_err(|e| Error::new("invalid_params", format!("{}: {e}", M::NAME)))?;
    Ok(Some(Box::new(move |r| serde_json::to_value(f(r, q)?).map_err(Error::internal))))
}
/// How to answer it from the copy on this device.
fn here(method: &str, params: Value, workspace: WorkspaceId) -> Result<Option<Read>> {
    match method {
        Start::NAME => from(params, |r, _: Start| start(r)),
        SkillFiles::NAME => from(params, |r, q: SkillFiles| r.all(SkillFileRow::query().filter(SkillFileRow::SKILL_ID.eq(q.skill)))),
        ListMemories::NAME => from(params, |r, q: ListMemories| list(r, &q.of)),
        ReadMemory::NAME => from(params, |r, q: ReadMemory| read(r, &q)),
        "kernel.me" => Ok(Some(Box::new(move |r| me(r, workspace)))),
        "kernel.members" => Ok(Some(Box::new(|r| Ok(json!(r.members()?))))),
        "kernel.spaces" => Ok(Some(Box::new(|r| Ok(r.spaces()?.into_iter().map(|(id, name)| json!({ "id": id, "name": name })).collect())))),
        _ => Ok(None),
    }
}

fn me(r: &Rows, workspace: WorkspaceId) -> Result<Value> {
    let user = r.user();
    let mine = r.members()?.into_iter().find(|m| m.user == user);
    // Who is a super admin is not on the device, and nothing here depends on it.
    Ok(json!({
        "user": user, "name": mine.as_ref().map(|m| &*m.name).unwrap_or_default(), "super_admin": false, "workspace": workspace,
        "workspace_name": r.workspace()?.map(|w| w.0).unwrap_or_default(), "is_owner": mine.is_some_and(|m| m.is_owner),
    }))
}
fn start(r: &Rows) -> Result<Overview> {
    let mut folders = vec![];
    for folder in r.all(FolderRow::query())? {
        // Without a space it is about to be deleted.
        if let Some(space) = r.spaces_of::<FolderRow>(&folder.id)?.pop() {
            folders.push(FolderInfo { folder, space });
        }
    }
    let user = r.user();
    let id = PreferenceRow::id_of(user);
    Ok(Overview {
        instruction: r.get(&InstructionRow::the_id())?,
        prompts: r.all(PromptRow::query().order(PromptRow::NAME.asc()))?,
        skills: r.all(SkillRow::query().order(SkillRow::NAME.asc()))?,
        mcp_servers: r.all(McpServerRow::query().order(McpServerRow::NAME.asc()))?,
        subagents: r.all(SubagentRow::query().order(SubagentRow::NAME.asc()))?,
        agents: r.all(AgentRow::query().order(AgentRow::TITLE.asc()))?,
        workers: r.all(WorkerRow::query().order(WorkerRow::NAME.asc()))?,
        folders,
        preference: r.get(&id)?.unwrap_or(PreferenceRow { id, user_id: user, away: false }),
    })
}

fn principal(of: &MemoryOf) -> String {
    match of {
        MemoryOf::Principal { name } => name.clone(),
        _ => String::new(),
    }
}
fn list(r: &Rows, wanted: &[MemoryOf]) -> Result<Vec<MemoryInfo>> {
    let info = |m: MemoryRow| MemoryInfo {
        of: if m.principal.is_empty() { MemoryOf::Global } else { MemoryOf::Principal { name: m.principal } },
        title: m.title, edited_by: m.edited_by, edited_at: m.edited_at,
    };
    let mut all: Vec<MemoryInfo> = vec![];
    if wanted.is_empty() {
        all.extend(r.all(MemoryRow::query())?.into_iter().map(info));
    }
    for w in wanted {
        match w {
            MemoryOf::Session { id } => {
                let rows = r.all(SessionMemoryRow::query().filter(SessionMemoryRow::SESSION.eq(id.clone())))?;
                all.extend(rows.into_iter().map(|m| MemoryInfo { of: w.clone(), title: m.title, edited_by: m.user_id, edited_at: m.edited_at }));
            }
            _ => all.extend(r.all(MemoryRow::query().filter(MemoryRow::PRINCIPAL.eq(principal(w))))?.into_iter().map(info)),
        }
    }
    all.sort_by(|a, b| b.edited_at.cmp(&a.edited_at).then_with(|| a.title.cmp(&b.title)));
    Ok(all)
}
fn read(r: &Rows, q: &ReadMemory) -> Result<String> {
    let text = match &q.of {
        MemoryOf::Session { id } => r.get(&SessionMemoryRow::id_of(r.user(), id, &q.title))?.map(|m: SessionMemoryRow| m.text),
        of => r.get(&MemoryRow::id_of(&principal(of), &q.title))?.map(|m: MemoryRow| m.text),
    };
    text.ok_or_else(missing)
}
pub fn missing() -> Error {
    Error::new("not_found", "This does not exist any more.")
}
