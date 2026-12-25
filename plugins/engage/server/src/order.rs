//! Labels, rules, senders, and the settings of a user.
use crate::{Cx, Engage, MINUTE, invalid, is_address, not_found, ours, plain, receive::{self, Effect, sender_id}, sms};
use engage_api::*;
use engage_core::mail::{self, RuleMail};
use std::time::Instant;
use twodb_sdk::prelude::*;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(save_preference);
    r.method(save_label);
    r.method(delete_label);
    r.method(list_rules);
    r.method(save_rule);
    r.method(delete_rule);
    r.method(run_rule);
    r.method(suggest);
    r.method(list_senders);
    r.method(save_sender);
    r.job(apply_rule);
}

pub fn preference_id(user: UserId) -> Id<PreferenceRow> {
    Id::derived("engage.preference", &user.to_string())
}
async fn save_preference(cx: Cx, r: SavePreference) -> Result<()> {
    let user = cx.user()?;
    // The caller does not have to know the id.
    let new = PreferenceRow { id: preference_id(user), owner_id: user, ..r.preference };
    cx.db()
        .tx(move |tx| match tx.get::<PreferenceRow>(&new.id)? {
            Some(_) => tx.edit(&new.id.clone(), |p: &mut PreferenceRow| *p = new).map(drop),
            None => tx.insert(&new),
        })
        .await
}
/// In milliseconds.
pub fn undo_time(tx: &Tx<Engage>, user: UserId) -> Result<i64> {
    Ok(tx.get(&preference_id(user))?.map_or(10, |p: PreferenceRow| p.undo_seconds).clamp(0, 600) * 1000)
}

async fn save_label(cx: Cx, r: SaveLabel) -> Result<()> {
    let new = LabelRow { owner_id: cx.user()?, name: r.label.name.trim().into(), ..r.label };
    cx.db()
        .tx(move |tx| match tx.get::<LabelRow>(&new.id)? {
            Some(_) => tx.edit(&new.id.clone(), |l: &mut LabelRow| *l = new).map(drop),
            None => tx.insert(&new),
        })
        .await
}
async fn delete_label(cx: Cx, r: DeleteLabel) -> Result<()> {
    cx.db().delete::<LabelRow>(r.id).await.map_err(ours)
}
/// With all rows. Those inside go up one level, and a job takes it off all conversations.
pub fn label_deleted(tx: &Tx<Engage>, old: &LabelRow) -> Result<()> {
    for l in tx.all(LabelRow::query().filter(LabelRow::OWNER_ID.eq(old.owner_id)).filter(LabelRow::INSIDE.eq(old.id)))? {
        tx.edit(&l.id, |l: &mut LabelRow| l.inside = old.inside)?;
    }
    tx.enqueue(crate::upkeep::clear_job("label", old.id))
}

async fn list_rules(cx: Cx, _: ListRules) -> Result<Vec<RuleRow>> {
    cx.db().all(RuleRow::query().order(RuleRow::POSITION.asc())).await
}
async fn save_rule(cx: Cx, r: SaveRule) -> Result<()> {
    let new = RuleRow { owner_id: cx.user()?, name: r.rule.name.trim().into(), ..r.rule };
    cx.db()
        .tx(move |tx| match tx.get::<RuleRow>(&new.id)? {
            Some(_) => tx.edit(&new.id.clone(), |x: &mut RuleRow| *x = new).map(drop),
            None => tx.insert(&new),
        })
        .await
}
async fn delete_rule(cx: Cx, r: DeleteRule) -> Result<()> {
    cx.db().delete::<RuleRow>(r.id).await.map_err(ours)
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
    let Some(t) = tx.get::<ThreadRow>(&m.thread_id)?.filter(|t| !receive::is_bin(&t.place)) else { return Ok(()) };
    let conditions = receive::conditions(rule);
    let text = if conditions.iter().any(|c| c.field == mail::Field::Text) { tx.get::<MessageBodyRow>(&m.id)?.map(|b| b.text).unwrap_or_default() } else { String::new() };
    let files = if conditions.iter().any(|c| c.field == mail::Field::HasFile) && receive::has_files(tx, m.id)? {
        tx.all(AttachmentRow::query().filter(AttachmentRow::MESSAGE_ID.eq(m.id)))?
    } else {
        vec![]
    };
    let (sender, to): (_, Vec<_>) = (crate::to_core(&m.sender.0), m.recipients.0.iter().chain(&m.cc.0).map(crate::to_core).collect());
    let look = RuleMail { sender: Some(&sender), recipients: to.iter().collect(), subject: &m.subject, text: &text, files: files.iter().map(|f| &*f.name).collect() };
    if !mail::matches(&conditions, &look) {
        return Ok(());
    }
    let mut effect = Effect::default();
    effect.add(&rule.actions.0);
    effect.apply(tx, t.id)?;
    let place = effect.place.unwrap_or(&t.place).to_string();
    receive::bin(tx, "thread", t.id, receive::is_bin(&place))?;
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

async fn suggest(cx: Cx, r: SuggestPeople) -> Result<Vec<Person>> {
    let text = r.text.trim().to_string();
    if text.is_empty() {
        return Ok(vec![]);
    }
    cx.db()
        .tx(move |tx| {
            let user = tx.user()?;
            let q = SenderRow::query().filter(SenderRow::OWNER_ID.eq(user)).filter(SenderRow::BLOCKED.eq(false));
            let q = q.filter(SenderRow::NAME.starts_with(&text).or(SenderRow::ADDRESS.starts_with(&text)));
            let known = tx.all(q.order(SenderRow::WRITTEN.desc()).order(SenderRow::LAST_AT.desc()).limit(10))?;
            let mut all = crate::contacts::suggest(tx, &text)?;
            for s in known.into_iter().filter(|s| is_address(&s.address)) {
                if !all.iter().any(|p| plain(&p.address) == s.address) {
                    all.push(Person { name: s.name, address: s.address });
                }
            }
            all.truncate(10);
            Ok(all)
        })
        .await
}
async fn list_senders(cx: Cx, _: ListSenders) -> Result<Vec<SenderRow>> {
    let decided = SenderRow::SHOW_IMAGES.eq(true).or(SenderRow::BLOCKED.eq(true));
    cx.db().all(SenderRow::query().filter(decided).order(SenderRow::ADDRESS.asc())).await
}
async fn save_sender(cx: Cx, r: SaveSender) -> Result<()> {
    let (user, address) = (cx.user()?, plain(&r.address));
    let change = move |s: &mut SenderRow| {
        s.show_images = r.show_images.unwrap_or(s.show_images);
        s.blocked = r.blocked.unwrap_or(s.blocked);
    };
    cx.db()
        .tx(move |tx| {
            if !is_address(&address) && !sms::is_sender(tx, &address)? {
                return Err(invalid("This is not a mail address."));
            }
            let id = sender_id(user, &address);
            if tx.get::<SenderRow>(&id)?.is_some() {
                return tx.edit(&id, change).map(drop);
            }
            let mut s = SenderRow { id, owner_id: user, address, name: String::new(), written: 0, last_at: 0, show_images: false, blocked: false };
            change(&mut s);
            tx.insert(&s)
        })
        .await
}
