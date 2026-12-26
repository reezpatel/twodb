//! Workflows as JSON, and templates.
use crate::{Cx, Kinetic, Tx, error, missing, tables::*, workflows::{self, NewWorkflow}};
use kinetic_api::*;
use std::collections::HashMap;
use twodb_sdk::prelude::*;

const FORMAT: u32 = 1;
const MOST: usize = 50;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.method(export);
    r.method(import);
    r.method(async |cx: Cx, _: ListTemplates| {
        let rows = cx.db().all(TemplateRow::query().order(TemplateRow::NAME.asc())).await?;
        let ours = built_in().into_iter().map(|(id, p)| info(id, p.name.clone(), p.description.clone(), None, &p));
        Ok(rows.into_iter().filter_map(|t| t.package.0.workflows.first().map(|p| info(t.id, t.name.clone(), t.description.clone(), Some(t.saved_by), p))).chain(ours).collect())
    });
    r.method(save_template);
    r.method(async |cx: Cx, q: DeleteTemplate| cx.db().delete::<TemplateRow>(q.id).await.map_err(|_| missing()));
}
fn info(id: Id<Template>, name: String, description: String, by: Option<UserId>, p: &Packed) -> TemplateInfo {
    TemplateInfo { id, name, description, by, needs: p.needs.clone() }
}
fn built_in() -> Vec<(Id<Template>, Packed)> {
    let all: Vec<Packed> = serde_json::from_str(include_str!("templates.json")).unwrap_or_default();
    all.into_iter().map(|p| (Id::derived("kinetic.template", &p.id), p)).collect()
}
pub fn template(tx: &Tx, id: Id<Template>) -> Result<Package> {
    if let Some((_, p)) = built_in().into_iter().find(|(i, _)| *i == id) {
        return Ok(Package { kinetic: FORMAT, workflows: vec![p] });
    }
    Ok(tx.get::<TemplateRow>(&id)?.ok_or_else(missing)?.package.0)
}

/// What only exists in this workspace. Ids are no secret, so they stay in the graph; elsewhere the check says what has to be chosen.
fn needs(tx: &Tx, g: &Graph, rules: &Rules) -> Result<Vec<Need>> {
    let mut all = vec![];
    let credential = |step: &str, id: &Id<Credential>| -> Result<Need> {
        Ok(Need { step: Some(step.into()), what: "credential".into(), name: tx.get::<CredentialRow>(id)?.map(|c| c.name).unwrap_or_default() })
    };
    for t in &g.triggers {
        if let On::Webhook { signed: Some(s), .. } = &t.on {
            all.push(credential(&t.id, &s.credential)?);
        }
    }
    for s in &g.steps {
        let need = |what: &str, name: String| Need { step: Some(s.id.clone()), what: what.into(), name };
        match &s.does {
            Does::Http { credential: Some(c), .. } => all.push(credential(&s.id, c)?),
            Does::Workflow { workflow, .. } => all.push(need("workflow", tx.get::<WorkflowRow>(workflow)?.map(|w| w.name).unwrap_or_default())),
            Does::Ask { model, .. } => all.push(need("model", model.clone())),
            Does::Agent { model, tools, .. } => {
                all.push(need("model", model.clone()));
                if !tools.mcp_servers.is_empty() {
                    all.push(need("mcp_servers", String::new()));
                }
            }
            Does::Code { secrets, machine, .. } | Does::Command { secrets, machine, .. } => {
                for c in secrets.values() {
                    all.push(credential(&s.id, c)?);
                }
                if machine.is_none() && rules.machine.is_none() || machine.is_some() {
                    all.push(need("machine", String::new()));
                }
            }
            _ => {}
        }
    }
    if rules.machine.is_some() {
        all.push(Need { step: None, what: "machine".into(), name: String::new() });
    }
    Ok(all)
}
fn pack(tx: &Tx, w: &WorkflowRow) -> Result<Packed> {
    Ok(Packed { id: w.id.to_string(), name: w.name.clone(), description: w.description.clone(), graph: w.graph.0.clone(), rules: w.rules.0.clone(), needs: needs(tx, &w.graph.0, &w.rules.0)? })
}
async fn export(cx: Cx, q: Export) -> Result<Package> {
    if q.workflows.len() > MOST {
        return Err(error("kinetic.wrong", format!("At most {MOST} at once.")));
    }
    cx.db()
        .tx(move |tx| {
            let workflows = q.workflows.iter().map(|id| pack(tx, &workflows::get(tx, *id)?)).collect::<Result<_>>()?;
            Ok(Package { kinetic: FORMAT, workflows })
        })
        .await
}
async fn import(cx: Cx, q: Import) -> Result<Vec<WorkflowInfo>> {
    let user = cx.user()?;
    let space = cx.scope().spaces.first().copied().ok_or_else(missing)?;
    if q.package.kinetic != FORMAT {
        return Err(error("kinetic.wrong", "This file was made by another version of Kinetic."));
    }
    if q.package.workflows.is_empty() || q.package.workflows.len() > MOST {
        return Err(error("kinetic.wrong", format!("A file has from 1 to {MOST} workflows.")));
    }
    cx.db()
        .tx(move |tx| {
            // Those that call each other still do.
            let ids: HashMap<String, Id<Workflow>> = q.package.workflows.iter().map(|p| (p.id.clone(), Id::new())).collect();
            let mut all = vec![];
            for mut p in q.package.workflows {
                for s in &mut p.graph.steps {
                    if let Does::Workflow { workflow, .. } = &mut s.does
                        && let Some(new) = ids.get(&workflow.to_string())
                    {
                        *workflow = *new;
                    }
                }
                let w = workflows::add(tx, user, space, NewWorkflow { id: ids[&p.id], name: p.name, description: p.description, folder: q.folder, graph: p.graph, rules: p.rules })?;
                all.push(workflows::info(tx, &w)?);
            }
            Ok(all)
        })
        .await
}
async fn save_template(cx: Cx, q: SaveTemplate) -> Result<TemplateInfo> {
    let user = cx.user()?;
    let name = q.name.trim().to_string();
    if name.is_empty() || name.chars().count() > 200 || q.description.chars().count() > 5000 {
        return Err(error("kinetic.wrong", "Give it a name of up to 200 characters."));
    }
    cx.db()
        .tx(move |tx| {
            let mut p = pack(tx, &workflows::get(tx, q.from)?)?;
            (p.name, p.description) = (name.clone(), q.description.clone());
            let row = TemplateRow { id: q.id, name, description: q.description, package: Json(Package { kinetic: FORMAT, workflows: vec![p.clone()] }), saved_by: user, saved_at: tx.now() };
            match tx.get::<TemplateRow>(&q.id)? {
                Some(_) => drop(tx.edit(&q.id, |t: &mut TemplateRow| *t = row.clone())?),
                None => tx.insert(&row)?,
            }
            Ok(info(row.id, row.name, row.description, Some(user), &p))
        })
        .await
}
