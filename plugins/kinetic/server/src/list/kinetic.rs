use super::*;
use crate::{engine, tables::*};
use decode_api::Scope;
use twodb_contract::data;

#[data]
struct Over {
    run: RunInfo,
    /// Its name.
    workflow: String,
}
pub fn events() -> Vec<Happening> {
    vec![event("Run ended", "Of another workflow in this space. Tests do not count", async |cx: Cx, e: RunEnded| {
        crate::db(&cx)
            .tx(move |tx| {
                let run = tx.get::<RunRow>(&e.run)?.ok_or_else(crate::missing)?;
                let workflow = tx.get::<WorkflowRow>(&e.workflow)?.ok_or_else(crate::missing)?.name;
                let spaces = tx.spaces_of::<WorkflowRow>(&e.workflow)?;
                Ok((Over { run: engine::run_info(&run)?, workflow }, Some(spaces)))
            })
            .await
    })]
}
/// What steps can choose from that is no field of an action.
pub async fn choices(cx: Cx, what: &str) -> Result<Vec<Choice>> {
    // Those of the space. What is only for this workflow it has anyway.
    let spaces = cx.scope().spaces.clone();
    let fits = |scopes: &Option<Vec<Scope>>| scopes.as_ref().is_none_or(|all| all.iter().any(|s| matches!(s, Scope::Space { id } if spaces.contains(id))));
    Ok(match what {
        "kinetic.models" => cx.call(tworouter_api::AllModels).await?.into_iter().map(|m| choice(&m.id, &m.id)).collect(),
        "kinetic.machines" => {
            let all = cx.call(dispatch_api::ListMachines {}).await?;
            all.into_iter().filter(|m| m.commands).map(|m| choice(m.id, if m.online { m.name } else { format!("{} (offline)", m.name) })).collect()
        }
        "kinetic.mcp_servers" => cx.call(decode_api::Start {}).await?.mcp_servers.into_iter().filter(|s| s.enabled && s.address.is_some() && fits(&s.scopes.0)).map(|s| choice(s.id, s.name)).collect(),
        "kinetic.skills" => cx.call(decode_api::Start {}).await?.skills.into_iter().filter(|s| s.enabled && fits(&s.scopes.0)).map(|s| choice(s.id, s.name)).collect(),
        "kinetic.chats" if cx.has_plugin("cord") => super::cord::chats(cx, Value::Null).await?,
        "kinetic.workflows" => {
            let all = cx.db().all(WorkflowRow::query().all_spaces().filter(WorkflowRow::DELETED.eq(false)).order(WorkflowRow::NAME.asc())).await?;
            all.into_iter().filter(|w| w.version_id.is_some()).map(|w| choice(w.id, w.name)).collect()
        }
        _ => vec![],
    })
}
