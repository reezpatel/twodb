//! Labels, rules, senders, and the settings of a user.
use super::{contacts, invalid, is_address, plain, preference_id, sender_id, sms, store::{Also, Changes, Rows, delete, save}};
use engage_api::*;
use twodb_contract::prelude::*;

pub fn save_preference(s: &impl Changes, r: SavePreference) -> Result<()> {
    let user = s.user()?;
    // The caller does not have to know the id.
    let new = PreferenceRow { id: preference_id(user), owner_id: user, ..r.preference };
    save(s, new)
}
pub fn save_label(s: &impl Changes, r: SaveLabel) -> Result<()> {
    let new = LabelRow { owner_id: s.user()?, name: r.label.name.trim().into(), ..r.label };
    save(s, new)
}
pub fn delete_label(s: &impl Changes, r: DeleteLabel) -> Result<()> {
    delete::<LabelRow>(s, r.id)
}
/// With all rows. Those inside go up one level, and a job takes it off all conversations.
pub fn label_changed(s: &impl Changes, old: Option<&LabelRow>, new: Option<&LabelRow>) -> Result<()> {
    let (Some(old), None) = (old, new) else { return Ok(()) };
    for l in s.all(LabelRow::query().filter(LabelRow::OWNER_ID.eq(old.owner_id)).filter(LabelRow::INSIDE.eq(old.id)))? {
        s.edit(&l.id, |l: &mut LabelRow| l.inside = old.inside)?;
    }
    s.also(Also::Clear { what: "label", id: &old.id.to_string() })
}

pub fn list_rules(s: &impl Rows, _: ListRules) -> Result<Vec<RuleRow>> {
    s.all(RuleRow::query().order(RuleRow::POSITION.asc()))
}
pub fn save_rule(s: &impl Changes, r: SaveRule) -> Result<()> {
    let new = RuleRow { owner_id: s.user()?, name: r.rule.name.trim().into(), ..r.rule };
    save(s, new)
}
pub fn delete_rule(s: &impl Changes, r: DeleteRule) -> Result<()> {
    delete::<RuleRow>(s, r.id)
}
pub fn suggest(s: &impl Rows, r: SuggestPeople) -> Result<Vec<Person>> {
    let text = r.text.trim().to_string();
    if text.is_empty() {
        return Ok(vec![]);
    }
    let user = s.user()?;
    let q = SenderRow::query().filter(SenderRow::OWNER_ID.eq(user)).filter(SenderRow::BLOCKED.eq(false));
    let q = q.filter(SenderRow::NAME.starts_with(&text).or(SenderRow::ADDRESS.starts_with(&text)));
    let known = s.all(q.order(SenderRow::WRITTEN.desc()).order(SenderRow::LAST_AT.desc()).limit(10))?;
    let mut all = contacts::suggest(s, &text)?;
    for k in known.into_iter().filter(|k| is_address(&k.address)) {
        if !all.iter().any(|p| plain(&p.address) == k.address) {
            all.push(Person { name: k.name, address: k.address });
        }
    }
    all.truncate(10);
    Ok(all)
}
pub fn list_senders(s: &impl Rows, _: ListSenders) -> Result<Vec<SenderRow>> {
    let decided = SenderRow::SHOW_IMAGES.eq(true).or(SenderRow::BLOCKED.eq(true));
    s.all(SenderRow::query().filter(decided).order(SenderRow::ADDRESS.asc()))
}
pub fn save_sender(s: &impl Changes, r: SaveSender) -> Result<()> {
    let (user, address) = (s.user()?, plain(&r.address));
    let change = move |s: &mut SenderRow| {
        s.show_images = r.show_images.unwrap_or(s.show_images);
        s.blocked = r.blocked.unwrap_or(s.blocked);
    };
    if !is_address(&address) && !sms::is_sender(s, &address)? {
        return Err(invalid("This is not a mail address."));
    }
    let id = sender_id(user, &address);
    if s.get::<SenderRow>(&id)?.is_some() {
        return s.edit(&id, change).map(drop);
    }
    let mut new = SenderRow { id, owner_id: user, address, name: String::new(), written: 0, last_at: 0, show_images: false, blocked: false };
    change(&mut new);
    s.insert(&new)
}
