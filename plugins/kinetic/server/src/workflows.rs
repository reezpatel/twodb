//! Projects, folders, workflows, drafts and versions.
use crate::{Cx, Kinetic, Tx, engine::{self, run_info}, error, list::Here, missing, tables::*, triggers, world};
use kinetic_api::*;
use kinetic_core::{check, step, words};
use serde_json::{Value, json};
use twodb_sdk::prelude::*;

const LARGEST: usize = 1 << 20;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.method(start);
    r.method(save_project);
    r.method(delete_project);
    r.method(save_folder);
    r.method(delete_folder);
    r.method(create);
    r.method(async |cx: Cx, q: GetWorkflow| {
        let here = Here::new(&cx);
        cx.db().tx(move |tx| details(tx, &here, &get(tx, q.id)?)).await
    });
    r.method(save);
    r.method(change);
    r.method(copy);
    r.method(delete);
    r.method(async |cx: Cx, q: CheckDraft| {
        let here = Here::new(&cx);
        cx.db().tx(move |tx| {
            let w = get(tx, q.id)?;
            problems(tx, &here, &w.graph.0, &w.rules.0)
        }).await
    });
    r.method(publish);
    r.method(set_active);
    r.method(async |cx: Cx, q: ListVersions| {
        cx.db()
            .tx(move |tx| {
                get(tx, q.workflow)?;
                Ok(tx.all(VersionRow::query().all_spaces().filter(VersionRow::WORKFLOW_ID.eq(q.workflow)).order(VersionRow::NUMBER.desc()))?.iter().map(version_info).collect())
            })
            .await
    });
    r.method(async |cx: Cx, q: GetVersion| {
        let v = cx.db().get::<VersionRow>(q.id).await?.ok_or_else(missing)?;
        Ok(VersionDetails { info: version_info(&v), graph: v.graph.0, rules: v.rules.0 })
    });
    r.method(restore);
    r.method(async |cx: Cx, q: NewWebhook| {
        cx.db()
            .tx(move |tx| {
                let w = get(tx, q.workflow)?;
                let is = |g: &Graph| g.triggers.iter().any(|t| t.id == q.trigger && matches!(t.on, On::Webhook { .. }));
                if !is(&w.graph.0) {
                    return Err(missing());
                }
                triggers::new_address(tx, q.workflow, &q.trigger)
            })
            .await
    });
    r.method(try_expression);
    r.method(pin);
}

pub fn get(tx: &Tx, id: Id<Workflow>) -> Result<WorkflowRow> {
    tx.get::<WorkflowRow>(&id)?.filter(|w| !w.deleted).ok_or_else(missing)
}
fn named(name: &str) -> Result<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 200 { Err(error("kinetic.wrong", "Give it a name of up to 200 characters.")) } else { Ok(name.into()) }
}
fn space_of(tx: &Tx, spaces: Result<Vec<SpaceId>>) -> Result<SpaceId> {
    let _ = tx;
    spaces?.first().copied().ok_or_else(missing)
}
pub fn info(tx: &Tx, w: &WorkflowRow) -> Result<WorkflowInfo> {
    let version = match w.version_id {
        Some(v) => tx.get::<VersionRow>(&v)?.map(|v| v.number),
        None => None,
    };
    let last = tx.first(engine::runs_of(w.id).filter(RunRow::ONLY_FOR.eq(None)).order(RunRow::CREATED_AT.desc()))?;
    let next = tx.all(TriggerRow::query().all_spaces().filter(TriggerRow::WORKFLOW_ID.eq(w.id)))?.into_iter().filter_map(|t| t.next_at).min();
    Ok(WorkflowInfo {
        id: w.id, project: w.project_id, space: space_of(tx, tx.spaces_of::<WorkflowRow>(&w.id))?, folder: w.folder_id, name: w.name.clone(), description: w.description.clone(), active: w.active, version,
        changed: version.is_some() && w.revision != w.version_revision, runs_as: w.run_as, paused: w.paused.clone(), edited_by: w.edited_by, edited_at: w.edited_at,
        last_run: last.as_ref().map(run_info).transpose()?, next_at: next,
    })
}
pub fn news(tx: &Tx, w: &WorkflowRow) -> Result<WorkflowInfo> {
    let i = info(tx, w)?;
    engine::tell(tx, None, w.id, None, News::Workflow { workflow: i.clone() })?;
    Ok(i)
}
/// Also what only the database knows.
pub fn problems(tx: &Tx, here: &Here, g: &Graph, rules: &Rules) -> Result<Vec<Problem>> {
    let mut all = check::check(g, here);
    let mut add = |id: &str, field: &str, text: String| all.push(Problem { step: Some(id.into()), field: Some(field.into()), text, stops: true });
    let mut credential = |id: &str, field: &str, c: Id<Credential>, plain: bool| -> Result<()> {
        match tx.get::<CredentialRow>(&c)? {
            None => add(id, field, "This credential does not exist here. Choose another one.".into()),
            Some(c) if (c.how.0 == Some(How::Plain)) != plain => {
                let text = if plain { "is for requests. Here only one of the kind \"plain\" can be used." } else { "is only for signatures, code and commands." };
                add(id, field, format!("\"{}\" {text}", c.name));
            }
            Some(_) => {}
        }
        Ok(())
    };
    for t in &g.triggers {
        if let On::Webhook { signed: Some(s), .. } = &t.on {
            credential(&t.id, "signed", s.credential, true)?;
        }
    }
    for s in &g.steps {
        match &s.does {
            Does::Http { credential: Some(c), .. } => credential(&s.id, "credential", *c, false)?,
            Does::Code { secrets, .. } | Does::Command { secrets, .. } => {
                for (k, c) in secrets {
                    credential(&s.id, &format!("secrets.{k}"), *c, true)?;
                }
            }
            _ => {}
        }
    }
    if rules.machine.is_none() {
        for s in &g.steps {
            let field = match &s.does {
                Does::Code { machine: None, .. } | Does::Command { machine: None, .. } => Some("machine"),
                Does::Agent { tools: AgentTools { commands: true, machine: None, .. }, .. } => Some("tools.machine"),
                _ => None,
            };
            if let Some(field) = field {
                all.push(Problem { step: Some(s.id.clone()), field: Some(field.into()), text: "Choose a machine, here or for the whole workflow.".into(), stops: true });
            }
        }
    }
    for s in &g.steps {
        if let Does::Workflow { workflow, .. } = &s.does {
            match tx.get::<WorkflowRow>(workflow)?.filter(|w| !w.deleted) {
                None => all.push(Problem { step: Some(s.id.clone()), field: Some("workflow".into()), text: "The other workflow does not exist here.".into(), stops: true }),
                Some(w) if w.version_id.is_none() => all.push(Problem { step: Some(s.id.clone()), field: Some("workflow".into()), text: format!("\"{}\" was never published.", w.name), stops: false }),
                Some(_) => {}
            }
        }
    }
    Ok(all)
}
pub fn details(tx: &Tx, here: &Here, w: &WorkflowRow) -> Result<WorkflowDetails> {
    let pins = tx.all(PinRow::query().all_spaces().filter(PinRow::WORKFLOW_ID.eq(w.id)))?;
    Ok(WorkflowDetails {
        info: info(tx, w)?, graph: w.graph.0.clone(), rules: w.rules.0.clone(), revision: w.revision, problems: problems(tx, here, &w.graph.0, &w.rules.0)?,
        pins: pins.into_iter().map(|p| Pin { step: p.step, value: p.value, by: p.pinned_by, at: p.pinned_at }).collect(), webhooks: triggers::addresses(tx, w.id, &w.graph.0)?,
    })
}
fn version_info(v: &VersionRow) -> VersionInfo {
    VersionInfo { id: v.id, number: v.number, by: v.published_by, at: v.published_at, note: v.note.clone() }
}

async fn start(cx: Cx, _: Start) -> Result<Overview> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let projects = tx.all(ProjectRow::query().order(ProjectRow::NAME.asc()))?.into_iter().map(|p| project_info(tx, p)).collect::<Result<_>>()?;
            let folders = tx.all(FolderRow::query().order(FolderRow::NAME.asc()))?.into_iter().map(folder_info).collect();
            let workflows = tx.all(WorkflowRow::query().filter(WorkflowRow::DELETED.eq(false)).order(WorkflowRow::NAME.asc()))?.iter().map(|w| info(tx, w)).collect::<Result<_>>()?;
            let mine = ApprovalRow::ONLY_FOR.eq(None).or(ApprovalRow::ONLY_FOR.eq(user));
            let approvals = tx.count(ApprovalRow::query().filter(ApprovalRow::ANSWERED_AT.eq(None)).filter(mine))? as u32;
            Ok(Overview { projects, folders, workflows, approvals })
        })
        .await
}
fn project_info(tx: &Tx, p: ProjectRow) -> Result<ProjectInfo> {
    Ok(ProjectInfo { id: p.id, space: space_of(tx, tx.spaces_of::<ProjectRow>(&p.id))?, name: p.name })
}
fn folder_info(f: FolderRow) -> FolderInfo {
    FolderInfo { id: f.id, project: f.project_id, parent: f.parent_id, name: f.name }
}
/// The space of a project, which is also that of all in it.
fn space_in(tx: &Tx, project: Id<Project>) -> Result<SpaceId> {
    tx.get::<ProjectRow>(&project)?.ok_or_else(|| error("kinetic.wrong", "This project does not exist any more."))?;
    space_of(tx, tx.spaces_of::<ProjectRow>(&project))
}
fn check_folder(tx: &Tx, folder: Option<Id<Folder>>, project: Id<Project>) -> Result<()> {
    match folder {
        Some(f) if tx.get::<FolderRow>(&f)?.is_none_or(|f| f.project_id != project) => Err(error("kinetic.wrong", "This folder is not in this project.")),
        _ => Ok(()),
    }
}
async fn save_project(cx: Cx, q: SaveProject) -> Result<ProjectInfo> {
    let name = named(&q.name)?;
    cx.db()
        .tx(move |tx| {
            let row = ProjectRow { id: q.id, name };
            if tx.get::<ProjectRow>(&q.id)?.is_none() {
                tx.insert_in(&row, &[q.space])?;
                return project_info(tx, row);
            }
            tx.edit(&q.id, |p: &mut ProjectRow| *p = row.clone())?;
            if tx.spaces_of::<ProjectRow>(&q.id)? != [q.space] {
                tx.set_spaces::<ProjectRow>(&q.id, &[q.space])?;
                for f in tx.all(FolderRow::query().all_spaces().filter(FolderRow::PROJECT_ID.eq(q.id)))? {
                    tx.set_spaces::<FolderRow>(&f.id, &[q.space])?;
                }
                for w in tx.all(WorkflowRow::query().all_spaces().filter(WorkflowRow::PROJECT_ID.eq(q.id)))? {
                    tx.set_spaces::<WorkflowRow>(&w.id, &[q.space])?;
                    if !w.deleted {
                        news(tx, &w)?;
                    }
                }
            }
            project_info(tx, row)
        })
        .await
}
async fn delete_project(cx: Cx, q: DeleteProject) -> Result<()> {
    crate::db(&cx)
        .tx(move |tx| {
            tx.get::<ProjectRow>(&q.id)?.ok_or_else(missing)?;
            for w in tx.all(WorkflowRow::query().all_spaces().filter(WorkflowRow::PROJECT_ID.eq(q.id)).filter(WorkflowRow::DELETED.eq(false)))? {
                begin_delete(tx, w.id)?;
            }
            for f in tx.all(FolderRow::query().all_spaces().filter(FolderRow::PROJECT_ID.eq(q.id)))? {
                tx.delete::<FolderRow>(&f.id)?;
            }
            tx.delete::<ProjectRow>(&q.id)?;
            tx.enqueue(TellDecode {}).map(drop)
        })
        .await
}
async fn save_folder(cx: Cx, q: SaveFolder) -> Result<FolderInfo> {
    let name = named(&q.name)?;
    cx.db()
        .tx(move |tx| {
            let space = space_in(tx, q.project)?;
            let old = tx.get::<FolderRow>(&q.id)?;
            if old.as_ref().is_some_and(|f| f.project_id != q.project) {
                return Err(error("kinetic.wrong", "A folder stays in its project."));
            }
            check_folder(tx, q.parent, q.project)?;
            let mut above = q.parent;
            for _ in 0..20 {
                match above {
                    None => break,
                    Some(p) if p == q.id => return Err(error("kinetic.wrong", "A folder cannot be inside of itself.")),
                    Some(p) => above = tx.get::<FolderRow>(&p)?.and_then(|f| f.parent_id),
                }
            }
            if above.is_some() {
                return Err(error("kinetic.wrong", "Folders can be 20 levels deep."));
            }
            let row = FolderRow { id: q.id, project_id: q.project, parent_id: q.parent, name };
            match old {
                Some(_) => drop(tx.edit(&q.id, |f: &mut FolderRow| *f = row.clone())?),
                None => tx.insert_in(&row, &[space])?,
            }
            Ok(folder_info(row))
        })
        .await
}
async fn delete_folder(cx: Cx, q: DeleteFolder) -> Result<()> {
    cx.db()
        .tx(move |tx| {
            let f = tx.get::<FolderRow>(&q.id)?.ok_or_else(missing)?;
            for c in tx.all(FolderRow::query().all_spaces().filter(FolderRow::PARENT_ID.eq(f.id)))? {
                tx.edit(&c.id, |c: &mut FolderRow| c.parent_id = f.parent_id)?;
            }
            for w in tx.all(WorkflowRow::query().all_spaces().filter(WorkflowRow::FOLDER_ID.eq(f.id)))? {
                tx.edit(&w.id, |w: &mut WorkflowRow| w.folder_id = f.parent_id)?;
            }
            tx.delete::<FolderRow>(&f.id)
        })
        .await
}

pub struct NewWorkflow {
    pub id: Id<Workflow>,
    pub name: String,
    pub description: String,
    pub project: Id<Project>,
    pub folder: Option<Id<Folder>>,
    pub graph: Graph,
    pub rules: Rules,
}
pub fn add(tx: &Tx, user: UserId, n: NewWorkflow) -> Result<WorkflowRow> {
    if let Some(old) = tx.get::<WorkflowRow>(&n.id)? {
        return if old.deleted { Err(missing()) } else { Ok(old) };
    }
    let space = space_in(tx, n.project)?;
    check_folder(tx, n.folder, n.project)?;
    let row = WorkflowRow {
        id: n.id, project_id: n.project, folder_id: n.folder, name: named(&n.name)?, description: n.description, graph: Json(good(n.graph)?), rules: Json(tidy(n.rules)), revision: 1, edited_by: user, edited_at: tx.now(),
        version_id: None, version_revision: 0, run_as: None, active: false, paused: None, failures: 0, told_at: None, deleted: false,
    };
    tx.insert_in(&row, &[space])?;
    triggers::addresses(tx, row.id, &row.graph.0)?;
    tx.enqueue(TellDecode {})?;
    news(tx, &row)?;
    Ok(row)
}
fn good(g: Graph) -> Result<Graph> {
    let size = serde_json::to_vec(&g).map_err(Error::internal)?.len();
    let long = g.triggers.iter().map(|t| &t.id).chain(g.steps.iter().map(|s| &s.id)).any(|id| id.is_empty() || id.len() > 64 || id.contains(['/', '\u{1f}']));
    if size > LARGEST {
        return Err(error("kinetic.too_large", "A workflow can have 1 MB."));
    }
    if long { Err(error("kinetic.wrong", "An id has up to 64 characters.")) } else { Ok(g) }
}
fn tidy(r: Rules) -> Rules {
    Rules { machine_wait: r.machine_wait.min(7 * 24 * 3600), at_once: r.at_once.clamp(1, 20), time_limit: r.time_limit.clamp(1, 90 * 24 * 3600), keep: r.keep.clamp(1, 365), ..r }
}
async fn create(cx: Cx, q: CreateWorkflow) -> Result<WorkflowDetails> {
    let (user, here) = (cx.user()?, Here::new(&cx));
    cx.db()
        .tx(move |tx| {
            let (graph, rules, description) = match q.template {
                Some(t) => {
                    let p = crate::packages::template(tx, t)?.workflows.into_iter().next().ok_or_else(missing)?;
                    (p.graph, p.rules, p.description)
                }
                None => Default::default(),
            };
            let w = add(tx, user, NewWorkflow { id: q.id, name: q.name, description, project: q.project, folder: q.folder, graph, rules })?;
            details(tx, &here, &w)
        })
        .await
}
fn draft(tx: &Tx, user: UserId, id: Id<Workflow>, revision: u32, graph: Graph, rules: Rules) -> Result<WorkflowRow> {
    let w = get(tx, id)?;
    let (graph, rules) = (good(graph)?, tidy(rules));
    if w.graph.0 == graph && w.rules.0 == rules {
        return Ok(w);
    }
    if w.revision != revision {
        let by = json!({ "by": w.edited_by, "at": w.edited_at, "revision": w.revision });
        return Err(Error { data: Some(by), ..error("kinetic.changed_meanwhile", "Somebody has changed this workflow meanwhile.") });
    }
    let now = tx.now();
    let w = tx.edit(&id, |w: &mut WorkflowRow| (w.graph, w.rules, w.revision, w.edited_by, w.edited_at) = (Json(graph), Json(rules), revision + 1, user, now))?;
    triggers::addresses(tx, id, &w.graph.0)?;
    news(tx, &w)?;
    Ok(w)
}
async fn save(cx: Cx, q: SaveDraft) -> Result<Saved> {
    let (user, here) = (cx.user()?, Here::new(&cx));
    cx.db()
        .tx(move |tx| {
            let w = draft(tx, user, q.id, q.revision, q.graph, q.rules)?;
            Ok(Saved { revision: w.revision, problems: problems(tx, &here, &w.graph.0, &w.rules.0)? })
        })
        .await
}
async fn restore(cx: Cx, q: RestoreVersion) -> Result<Saved> {
    let (user, here) = (cx.user()?, Here::new(&cx));
    cx.db()
        .tx(move |tx| {
            let v = tx.get::<VersionRow>(&q.id)?.ok_or_else(missing)?;
            let w = draft(tx, user, v.workflow_id, q.revision, v.graph.0, v.rules.0)?;
            // The draft is what is published again.
            let same = w.version_id == Some(v.id);
            if same {
                tx.edit(&w.id, |w: &mut WorkflowRow| w.version_revision = w.revision)?;
            }
            Ok(Saved { revision: w.revision, problems: problems(tx, &here, &w.graph.0, &w.rules.0)? })
        })
        .await
}
async fn change(cx: Cx, q: ChangeWorkflow) -> Result<WorkflowInfo> {
    let name = named(&q.name)?;
    if q.description.chars().count() > 5000 {
        return Err(error("kinetic.wrong", "The description can have 5,000 characters."));
    }
    cx.db()
        .tx(move |tx| {
            get(tx, q.id)?;
            let space = space_in(tx, q.project)?;
            check_folder(tx, q.folder, q.project)?;
            if tx.spaces_of::<WorkflowRow>(&q.id)? != [space] {
                tx.set_spaces::<WorkflowRow>(&q.id, &[space])?;
            }
            tx.enqueue(TellDecode {})?;
            let w = tx.edit(&q.id, |w: &mut WorkflowRow| (w.name, w.description, w.project_id, w.folder_id) = (name, q.description, q.project, q.folder))?;
            news(tx, &w)
        })
        .await
}
async fn copy(cx: Cx, q: CopyWorkflow) -> Result<WorkflowDetails> {
    let (user, here) = (cx.user()?, Here::new(&cx));
    cx.db()
        .tx(move |tx| {
            let w = get(tx, q.id)?;
            let name = format!("{} (copy)", crate::short(&w.name, 190));
            let new = add(tx, user, NewWorkflow { id: q.to, name, description: w.description, project: w.project_id, folder: w.folder_id, graph: w.graph.0, rules: w.rules.0 })?;
            details(tx, &here, &new)
        })
        .await
}
async fn delete(cx: Cx, q: DeleteWorkflow) -> Result<()> {
    crate::db(&cx)
        .tx(move |tx| {
            get(tx, q.id)?;
            begin_delete(tx, q.id)?;
            tx.enqueue(TellDecode {}).map(drop)
        })
        .await
}
/// `Clear` does the rest.
fn begin_delete(tx: &Tx, id: Id<Workflow>) -> Result<()> {
    let w = tx.edit(&id, |w: &mut WorkflowRow| (w.deleted, w.active) = (true, false))?;
    triggers::rebuild(tx, &w)?;
    triggers::forget_addresses(tx, id)?;
    tx.enqueue(Clear { workflow: id })?;
    news(tx, &w).map(drop)
}

async fn publish(cx: Cx, q: Publish) -> Result<WorkflowInfo> {
    let (user, here) = (cx.user()?, Here::new(&cx));
    if q.note.chars().count() > 1000 {
        return Err(error("kinetic.wrong", "The note can have 1,000 characters."));
    }
    let name = cx.user_name(user).await;
    crate::db(&cx)
        .tx(move |tx| {
            let w = get(tx, q.id)?;
            if w.revision != q.revision {
                let by = json!({ "by": w.edited_by, "at": w.edited_at, "revision": w.revision });
                return Err(Error { data: Some(by), ..error("kinetic.changed_meanwhile", "Somebody has changed this workflow meanwhile.") });
            }
            let stops: Vec<_> = problems(tx, &here, &w.graph.0, &w.rules.0)?.into_iter().filter(|p| p.stops).collect();
            if !stops.is_empty() {
                return Err(Error { data: Some(json!({ "problems": stops })), ..error("kinetic.has_problems", "This workflow has problems that have to be solved first.") });
            }
            let last = tx.first(VersionRow::query().all_spaces().filter(VersionRow::WORKFLOW_ID.eq(w.id)).order(VersionRow::NUMBER.desc()))?;
            let v = VersionRow {
                id: Id::new(), workflow_id: w.id, number: last.map_or(1, |v| v.number + 1), graph: w.graph.clone(), rules: w.rules.clone(), note: q.note.trim().into(), published_by: user,
                published_at: tx.now(),
            };
            tx.insert(&v)?;
            if let Some(before) = w.run_as.filter(|u| *u != user) {
                let body = format!("{name} has published it. From now on it runs with the access of {name}.");
                tx.enqueue(Tell { to: vec![before], title: w.name.clone(), body, page: format!("/w/{}", w.id) })?;
            }
            let w = tx.edit(&w.id, |w: &mut WorkflowRow| {
                (w.version_id, w.version_revision, w.run_as, w.active, w.paused, w.failures) = (Some(v.id), w.revision, Some(user), true, None, 0);
            })?;
            triggers::rebuild(tx, &w)?;
            info!(workflow = %w.id, version = v.number, %user, "a workflow is published and runs with the access of this user");
            news(tx, &w)
        })
        .await
}
async fn set_active(cx: Cx, q: SetActive) -> Result<WorkflowInfo> {
    let user = cx.user()?;
    crate::db(&cx)
        .tx(move |tx| {
            let w = get(tx, q.id)?;
            if q.active {
                match w.run_as {
                    None => return Err(error("kinetic.not_published", "Publish it first.")),
                    Some(u) if u != user => return Err(error("kinetic.not_yours", "It runs with the access of somebody else. Publish it to let it run with yours.")),
                    Some(_) => {}
                }
            }
            let w = tx.edit(&q.id, |w: &mut WorkflowRow| (w.active, w.paused, w.failures) = (q.active, None, 0))?;
            triggers::rebuild(tx, &w)?;
            news(tx, &w)
        })
        .await
}
/// By itself. Runs that have begun go on.
pub fn switch_off(tx: &Tx, id: Id<Workflow>, why: Option<String>) -> Result<()> {
    let w = tx.edit(&id, |w: &mut WorkflowRow| (w.active, w.paused) = (false, why.clone()))?;
    triggers::rebuild(tx, &w)?;
    if let (Some(why), Some(user)) = (why, w.run_as) {
        tx.enqueue(Tell { to: vec![user], title: w.name.clone(), body: format!("It was switched off. {why}"), page: format!("/w/{id}") })?;
    }
    news(tx, &w).map(drop)
}

pub fn visible_run(tx: &Tx, id: Id<Run>, user: UserId) -> Result<RunRow> {
    tx.get::<RunRow>(&id)?.filter(|r| r.only_for.is_none_or(|u| u == user)).ok_or_else(missing)
}
async fn try_expression(cx: Cx, q: TryExpression) -> Result<Json<Value>> {
    let user = cx.user()?;
    let world = cx
        .db()
        .tx(move |tx| {
            let w = get(tx, q.workflow)?;
            let run = q.run.map(|r| visible_run(tx, r, user)).transpose()?.filter(|r| r.workflow_id == w.id);
            let now = tx.now();
            let base = world::base(run.as_ref().map_or(Id::from_bytes([0; 16]), |r| r.id), &w, run.as_ref().map_or(now, |r| r.created_at), now);
            let wrong = |e: String| error("kinetic.expression", e);
            // The condition of a trigger.
            if w.graph.0.triggers.iter().any(|t| t.id == q.step) {
                let pin = tx.get::<PinRow>(&(w.id, q.step.clone()))?.map(|p| p.value.0);
                let v = match (pin, &run) {
                    (Some(v), _) => Some(v),
                    (None, Some(r)) => world::value(tx, engine::step_id(r.id, &r.trigger, ""), "output")?,
                    _ => None,
                };
                return Ok(base.with("trigger", v.unwrap_or_default()));
            }
            let s = step(&w.graph.0, &q.step).ok_or_else(missing)?;
            let mut sample = world::sample(tx, &w.graph.0, w.id, run.as_ref(), s)?;
            let mut world = sample.world(&w.graph.0, s, base).map_err(wrong)?;
            // The result of a loop is made of the steps in it.
            if let (Does::ForEach { list, .. }, Some(run)) = (&s.does, &run) {
                let outer = "0.".repeat(kinetic_core::around(&w.graph.0, s).len()).trim_end_matches('.').to_string();
                let all = match world::value(tx, engine::step_id(run.id, &s.id, &outer), "list")? {
                    Some(v) => v,
                    None => words::fill(list, &world.clone().ready()).unwrap_or_default(),
                };
                world.in_loop(&s.name, &all, 0);
                let round = if outer.is_empty() { "0".to_string() } else { format!("{outer}.0") };
                for i in w.graph.0.steps.iter().filter(|i| i.inside.as_ref() == Some(&s.id)) {
                    if let Some(v) = world::value(tx, engine::step_id(run.id, &i.id, &round), "output")? {
                        world.0["steps"][&i.name] = v;
                    }
                }
            }
            Ok::<_, Error>(world)
        })
        .await?;
    words::fill(&q.text, &world.ready()).map(Json).map_err(|e| error("kinetic.expression", e))
}
async fn pin(cx: Cx, q: SavePin) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let w = get(tx, q.workflow)?;
            let key = (w.id, q.step.clone());
            let old = tx.get::<PinRow>(&key)?;
            match q.value {
                None => {
                    if old.is_some() {
                        tx.delete::<PinRow>(&key)?;
                    }
                }
                Some(value) => {
                    if step(&w.graph.0, &q.step).is_none() && !w.graph.0.triggers.iter().any(|t| t.id == q.step) {
                        return Err(missing());
                    }
                    if serde_json::to_vec(&value).map_err(Error::internal)?.len() > kinetic_core::MOST_VALUE {
                        return Err(error("kinetic.too_large", "A value can have 1 MB."));
                    }
                    let row = PinRow { workflow_id: w.id, step: q.step, value, pinned_by: user, pinned_at: tx.now() };
                    match old {
                        Some(_) => drop(tx.edit(&key, |p: &mut PinRow| *p = row)?),
                        None => tx.insert(&row)?,
                    }
                }
            }
            Ok(())
        })
        .await
}
