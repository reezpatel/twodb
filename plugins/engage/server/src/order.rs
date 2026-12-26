//! Uses a rule for mail that is here already.
use crate::{Cx, Engage, receive::{self, Effect}, store::Store};
use engage_api::*;
use engage_core::{mail::{self, RuleMail}, rules::{MINUTE, is_bin, not_found, threads::has_files, to_core}};
use std::time::Instant;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(run_rule);
    r.job(apply_rule);
}

async fn run_rule(cx: Cx, r: RunRule) -> Result<()> {
    cx.db().get::<RuleRow>(r.id).await?.ok_or_else(not_found)?;
    cx.enqueue(ApplyRule { rule: r.id, after: None }.once(format!("rule/{}", r.id)).low_priority()).await
}
/// Goes through all mails that came in, some at a time.
async fn apply_rule(cx: Cx, job: ApplyRule) -> Result<()> {
    let (began, mut after) = (Instant::now(), job.after);
    loop {
        let last = cx
            .db()
            .unfiltered("a rule for mail that is here already")
            .tx(move |tx| {
                let Some(rule) = tx.get::<RuleRow>(&job.rule)? else { return Ok(None) };
                let mut q = MessageRow::query().filter(MessageRow::OWNER_ID.eq(rule.owner_id));
                if let Some(a) = after {
                    q = q.filter(MessageRow::ID.gt(a));
                }
                let mails = tx.all(q.order(MessageRow::ID.asc()).limit(200))?;
                for m in &mails {
                    if m.direction == "in" && rule.account_id.is_none_or(|a| a == m.account_id) {
                        apply(tx, &rule, m)?;
                    }
                }
                Ok::<_, Error>(mails.last().filter(|_| mails.len() == 200).map(|m| m.id))
            })
            .await?;
        after = last;
        if last.is_none() {
            return Ok(());
        }
        if began.elapsed().as_millis() as i64 > 4 * MINUTE {
            return cx.enqueue(ApplyRule { rule: job.rule, after }.key(format!("rule/{}", job.rule)).low_priority()).await;
        }
    }
}
fn apply(tx: &Tx<Engage>, rule: &RuleRow, m: &MessageRow) -> Result<()> {
    let Some(t) = tx.get::<ThreadRow>(&m.thread_id)?.filter(|t| !is_bin(&t.place)) else { return Ok(()) };
    let conditions = receive::conditions(rule);
    let text = if conditions.iter().any(|c| c.field == mail::Field::Text) { tx.get::<MessageBodyRow>(&m.id)?.map(|b| b.text).unwrap_or_default() } else { String::new() };
    let files = if conditions.iter().any(|c| c.field == mail::Field::HasFile) && has_files(&Store(tx), m.id)? {
        tx.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)))?
    } else {
        vec![]
    };
    let (sender, to): (_, Vec<_>) = (to_core(&m.sender.0), m.recipients.0.iter().chain(&m.cc.0).map(to_core).collect());
    let look = RuleMail { sender: Some(&sender), recipients: to.iter().collect(), subject: &m.subject, text: &text, files: files.iter().map(|f| &*f.name).collect() };
    if !mail::matches(&conditions, &look) {
        return Ok(());
    }
    let mut effect = Effect::default();
    effect.add(&rule.actions.0);
    effect.apply(tx, t.id)?;
    let place = effect.place.unwrap_or(&t.place).to_string();
    receive::bin(tx, "thread", t.id, is_bin(&place))?;
    tx.edit(&t.id, |t: &mut ThreadRow| {
        if t.place != place {
            (t.place, t.placed_for) = (place, t.last_at);
        }
        if effect.read {
            t.seen_at = t.seen_at.max(m.at);
        }
    })?;
    Ok(())
}

