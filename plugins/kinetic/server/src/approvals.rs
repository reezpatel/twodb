//! Questions to people. Anybody may answer, and the first answer counts.
use crate::{Cx, Kinetic, engine::{self, Outcome}, error, iso, missing, tables::*};
use kinetic_api::*;
use serde_json::json;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Kinetic>) {
    r.method(list);
    r.method(answer);
}
fn info(a: ApprovalRow) -> ApprovalInfo {
    ApprovalInfo { id: a.id, run: a.run_id, workflow: a.workflow_id, name: a.name, text: a.text, asked: a.asked_at, until: a.until, yes: a.yes, note: a.note, by: a.answered_by, at: a.answered_at }
}
async fn list(cx: Cx, q: ListApprovals) -> Result<Vec<ApprovalInfo>> {
    let user = cx.user()?;
    let mut all = ApprovalRow::query().filter(ApprovalRow::ONLY_FOR.eq(None).or(ApprovalRow::ONLY_FOR.eq(user))).order(ApprovalRow::ASKED_AT.desc()).limit(100);
    if q.open {
        all = all.filter(ApprovalRow::ANSWERED_AT.eq(None));
    }
    cx.db().tx(move |tx| {
            if let Some(b) = q.before {
                let b = tx.get::<ApprovalRow>(&b)?.ok_or_else(missing)?;
                all = all.filter(ApprovalRow::ASKED_AT.lt(b.asked_at));
            }
            Ok(tx.all(all)?.into_iter().map(info).collect())
        })
        .await
}
async fn answer(cx: Cx, q: AnswerApproval) -> Result<ApprovalInfo> {
    let user = cx.user()?;
    if q.note.chars().count() > 5000 {
        return Err(error("kinetic.wrong", "The note can have 5,000 characters."));
    }
    let name = cx.user_name(user).await;
    crate::db(&cx).tx(move |tx| {
            let a = tx.get::<ApprovalRow>(&q.id)?.filter(|a| a.only_for.is_none_or(|u| u == user)).ok_or_else(missing)?;
            if let Some(at) = a.answered_at {
                return Err(Error { data: Some(json!({ "yes": a.yes, "by": a.answered_by, "at": at })), ..error("kinetic.answered", "This does not wait for an answer any more.") });
            }
            let now = tx.now();
            let a = tx.edit(&q.id, |a: &mut ApprovalRow| (a.yes, a.note, a.answered_by, a.answered_at) = (Some(q.yes), q.note.clone(), Some(user), Some(now)))?;
            let output = json!({ "yes": q.yes, "note": q.note, "by": { "id": user, "name": name }, "at": iso(now) });
            engine::finish(tx, a.step_id, None, Outcome::Done { way: (!q.yes).then(|| "rejected".into()), output })?;
            engine::tell(tx, a.only_for, a.workflow_id, None, News::Approvals)?;
            Ok(info(a))
        })
        .await
}
