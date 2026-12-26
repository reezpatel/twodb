//! Contacts, with their values and groups in rows of their own.
use super::{checks::{line, name}, edited, invalid, is_address, not_found, now, ours, plain, read_only, starts_of_words, store::{Also, Changes, Rows, delete as remove, save as put}};
use crate::mail;
use engage_api::*;
use std::collections::BTreeSet;
use twodb_contract::prelude::*;

const KINDS: [&str; 4] = ["email", "phone", "address", "web"];
const MOST_VALUES: usize = 200;

// ---- Reading ----

/// For `engage.start`.
pub fn groups(s: &impl Rows) -> Result<Vec<ContactGroupRow>> {
    let mut all = s.all(ContactGroupRow::query())?;
    all.sort_by_key(|g| g.name.to_lowercase());
    Ok(all)
}
pub fn values_of(s: &impl Rows, id: Id<ContactRow>) -> Result<Vec<ContactValueRow>> {
    let mut all = s.all(ContactValueRow::query().filter(ContactValueRow::CONTACT_ID.eq(id)))?;
    all.sort_by_key(|v| (KINDS.iter().position(|k| *k == v.kind), v.id));
    Ok(all)
}
pub fn groups_of(s: &impl Rows, id: Id<ContactRow>) -> Result<Vec<Id<ContactGroupRow>>> {
    Ok(s.all(ContactInGroupRow::query().filter(ContactInGroupRow::CONTACT_ID.eq(id)))?.into_iter().map(|g| g.group_id).collect())
}
pub fn whole(s: &impl Rows, contact: ContactRow) -> Result<Contact> {
    Ok(Contact { values: values_of(s, contact.id)?, groups: groups_of(s, contact.id)?, contact })
}
/// Those with these words, or with an address or a number that starts like this.
pub fn found(s: &impl Rows, text: &str) -> Result<BTreeSet<Id<ContactRow>>> {
    let mut all: BTreeSet<_> = s.all(ContactRow::query().search(starts_of_words(text)))?.into_iter().map(|c| c.id).collect();
    let mut starts = vec![plain(text)];
    if is_number(text) {
        starts.push(number(s, s.user()?, text)?);
        // Somebody may leave out the country.
        starts.push(format!("+{}", text.chars().filter(char::is_ascii_digit).collect::<String>()));
    }
    for start in starts.into_iter().filter(|t| t.chars().count() > 1) {
        all.extend(s.all(ContactValueRow::query().filter(ContactValueRow::PLAIN.starts_with(&start)))?.into_iter().map(|v| v.contact_id));
    }
    Ok(all)
}
fn is_number(text: &str) -> bool {
    text.chars().filter(char::is_ascii_digit).count() > 2 && text.chars().all(|c| c.is_ascii_digit() || " +-()/.".contains(c))
}
/// The names of capitals and small letters together. What is wanted in a list, and the order in it.
fn place(c: &ContactRow) -> (String, String) {
    (c.name.to_lowercase(), c.id.to_string())
}

pub fn list(s: &impl Rows, r: ListContacts) -> Result<ContactPage> {
    let count = r.count.clamp(1, 500) as usize;
    let after = r.after.map(|a| a.split_once('\n').map(|(id, name)| (name.to_string(), id.to_string())).ok_or_else(|| invalid("`after` is not from the last reply."))).transpose()?;
    let mut q = ContactRow::query();
    if r.starred_only {
        q = q.filter(ContactRow::STARRED.eq(true));
    }
    let mut all = s.all(q)?;
    if let Some(text) = r.text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
        let some = found(s, text)?;
        all.retain(|c| some.contains(&c.id));
    }
    if let Some(g) = r.group {
        let some: BTreeSet<_> = s.all(ContactInGroupRow::query().filter(ContactInGroupRow::GROUP_ID.eq(g)))?.into_iter().map(|m| m.contact_id).collect();
        all.retain(|c| some.contains(&c.id));
    }
    let mut all: Vec<_> = all.into_iter().map(|c| (place(&c), c)).filter(|(p, _)| after.as_ref().is_none_or(|a| p > a)).collect();
    all.sort_by(|a, b| a.0.cmp(&b.0));
    let more = all.len() > count;
    all.truncate(count);
    let next = all.last().filter(|_| more).map(|((name, id), _)| format!("{id}\n{name}"));
    Ok(ContactPage { contacts: all.into_iter().map(|(_, c)| whole(s, c)).collect::<Result<_>>()?, next })
}
pub fn get(s: &impl Rows, r: GetContact) -> Result<Contact> {
    whole(s, s.get(&r.id)?.ok_or_else(not_found)?)
}
/// Those whose name or address starts with this, for suggestions.
pub fn suggest(s: &impl Rows, text: &str) -> Result<Vec<Person>> {
    let mut all: Vec<Person> = vec![];
    for c in some_found(s, text, 10)? {
        for v in values_of(s, c.id)?.into_iter().filter(|v| v.kind == "email" && is_address(&v.value)) {
            if !all.iter().any(|p| plain(&p.address) == v.plain) {
                all.push(Person { name: c.name.clone(), address: v.value });
            }
        }
    }
    all.truncate(10);
    Ok(all)
}
pub fn some_found(s: &impl Rows, text: &str, count: usize) -> Result<Vec<ContactRow>> {
    let mut all = found(s, text)?.into_iter().filter_map(|id| s.get::<ContactRow>(&id).transpose()).collect::<Result<Vec<_>>>()?;
    all.sort_by_key(|c| (!c.starred, place(c)));
    all.truncate(count);
    Ok(all)
}
pub fn search(s: &impl Rows, text: &str, count: u32) -> Result<Vec<ContactRow>> {
    if text.trim().is_empty() { Ok(vec![]) } else { some_found(s, text.trim(), count as usize) }
}

// ---- Changing ----

/// A phone puts its own contacts here. Whoever else changes them would lose that at the next time.
fn writable(c: &ContactRow) -> Result<()> {
    if c.source == "phone" { Err(read_only()) } else { Ok(()) }
}
/// The country for numbers without one: that of the user's phone.
pub fn country(s: &impl Rows, user: UserId) -> Result<String> {
    let lines = s.all(SmsLineRow::query().all_spaces().filter(SmsLineRow::OWNER_ID.eq(user)))?;
    Ok(lines.iter().find_map(|l| mail::country_of(&l.number)).unwrap_or_default())
}
pub fn number(s: &impl Rows, user: UserId, text: &str) -> Result<String> {
    Ok(mail::plain_number(text, &country(s, user)?))
}
/// For comparing.
pub fn plain_value(s: &impl Rows, user: UserId, kind: &str, value: &str) -> Result<String> {
    if kind == "phone" { number(s, user, value) } else { Ok(plain(value)) }
}
/// Without spaces around the texts, and with a name.
pub fn tidied(c: ContactRow, values: &[ContactValueRow]) -> ContactRow {
    let t = |s: String| s.trim().to_string();
    let mut c = ContactRow { name: t(c.name), first_name: t(c.first_name), last_name: t(c.last_name), company: t(c.company), job: t(c.job), birthday: c.birthday.map(t).filter(|b| !b.is_empty()), ..c };
    if c.name.is_empty() {
        let parts = format!("{} {}", c.first_name, c.last_name);
        let more = [parts.trim(), &c.company, values.first().map_or("", |v| v.value.trim())];
        c.name = more.into_iter().find(|n| !n.is_empty()).unwrap_or_default().into();
    }
    c
}

pub fn save(s: &impl Changes, r: SaveContact) -> Result<()> {
    save_it(s, r).map_err(ours)
}
fn save_it(s: &impl Changes, r: SaveContact) -> Result<()> {
    let user = s.user()?;
    let Contact { contact, mut values, groups } = r.contact;
    values.retain(|v| !v.value.trim().is_empty());
    values.iter_mut().for_each(|v| (v.value, v.label) = (v.value.trim().into(), v.label.trim().into()));
    if values.len() > MOST_VALUES {
        return Err(invalid("A contact can have up to 200 addresses and numbers."));
    }
    let id = contact.id;
    let new = ContactRow { owner_id: user, edited_at: now(), ..tidied(contact, &values) };
    match s.get::<ContactRow>(&id)? {
        Some(old) => {
            writable(&old)?;
            // Where it is kept is not for the caller to say.
            s.edit(&id, |c: &mut ContactRow| *c = ContactRow { account_id: old.account_id, source: old.source, ..new })?;
        }
        None => {
            let source = if new.account_id.is_some() { "account" } else { "twodb" };
            s.insert(&ContactRow { source: source.into(), ..new })?;
        }
    }
    for v in values_of(s, id)? {
        if !values.iter().any(|n| n.id == v.id) {
            s.delete::<ContactValueRow>(&(id, v.id))?;
        }
    }
    for v in values {
        let v = ContactValueRow { contact_id: id, plain: plain_value(s, user, &v.kind, &v.value)?, ..v };
        match s.get::<ContactValueRow>(&(id, v.id))? {
            Some(_) => drop(s.edit(&(id, v.id), |x: &mut ContactValueRow| *x = v)?),
            None => s.insert(&v)?,
        }
    }
    touch_groups(s, id, &groups)
}
/// The ones to merge, each once. The first one stays.
pub fn to_merge(s: &impl Rows, r: &MergeContacts) -> Result<Vec<ContactRow>> {
    let mut done = BTreeSet::new();
    let ids: Vec<_> = r.ids.iter().filter(|i| done.insert(**i)).collect();
    if ids.len() < 2 || ids.len() > 50 {
        return Err(invalid("Choose 2 to 50 contacts."));
    }
    let all = ids.into_iter().map(|id| s.get(id)?.ok_or_else(not_found)).collect::<Result<Vec<_>>>()?;
    all.iter().try_for_each(writable)?;
    Ok(all)
}
pub fn delete(s: &impl Changes, r: DeleteContact) -> Result<()> {
    writable(&s.get(&r.id)?.ok_or_else(not_found)?)?;
    remove::<ContactRow>(s, r.id)
}
pub fn delete_group(s: &impl Changes, r: DeleteGroup) -> Result<()> {
    remove::<ContactGroupRow>(s, r.id)
}
/// Exactly these groups.
pub fn touch_groups(s: &impl Changes, contact_id: Id<ContactRow>, groups: &[Id<ContactGroupRow>]) -> Result<()> {
    let now = groups_of(s, contact_id)?;
    for g in now.iter().filter(|g| !groups.contains(g)) {
        s.delete::<ContactInGroupRow>(&(contact_id, *g))?;
    }
    let mut done = now;
    for g in groups {
        if !done.contains(g) {
            s.insert(&ContactInGroupRow { contact_id, group_id: *g })?;
            done.push(*g);
        }
    }
    Ok(())
}
/// Exactly these values: kind, label and value. Those that are the same keep their rows.
pub fn write_values(s: &impl Changes, user: UserId, contact_id: Id<ContactRow>, mut wanted: Vec<(String, String, String)>) -> Result<()> {
    for v in values_of(s, contact_id)? {
        match wanted.iter().position(|w| (&w.0, &w.1, &w.2) == (&v.kind, &v.label, &v.value)) {
            Some(i) => drop(wanted.remove(i)),
            None => s.delete::<ContactValueRow>(&(contact_id, v.id))?,
        }
    }
    for (kind, label, value) in wanted {
        let plain = plain_value(s, user, &kind, &value)?;
        s.insert(&ContactValueRow { contact_id, id: Id::new(), kind, label, value, plain })?;
    }
    Ok(())
}
pub fn save_group(s: &impl Changes, r: SaveGroup) -> Result<()> {
    let new = ContactGroupRow { owner_id: s.user()?, name: r.group.name.trim().into(), ..r.group };
    put(s, new)
}

// ---- What a user may change ----

fn is_birthday(b: &str) -> bool {
    let numbers = |t: &str, n: usize| t.len() == n && t.bytes().all(|b| b.is_ascii_digit());
    let day = b.strip_prefix("--").or(b.split_once('-').filter(|(y, _)| numbers(y, 4)).map(|(_, d)| d));
    day.and_then(|d| d.split_once('-')).is_some_and(|(m, d)| numbers(m, 2) && numbers(d, 2) && ("01"..="12").contains(&m) && ("01"..="31").contains(&d))
}
pub fn check(s: &impl Rows, old: Option<&ContactRow>, new: Option<&ContactRow>) -> Result<()> {
    let Some(new) = new else { return Ok(()) };
    name(&new.name, "The name")?;
    for (t, what) in [(&new.first_name, "The first name"), (&new.last_name, "The last name"), (&new.company, "The company"), (&new.job, "The job")] {
        line(t, what)?;
    }
    if new.notes.len() > 100_000 {
        return Err(invalid("The notes are too long."));
    }
    if new.birthday.as_ref().is_some_and(|b| !is_birthday(b)) {
        return Err(invalid("A birthday looks like 1990-05-31, or --05-31 without a year."));
    }
    if let Some(old) = old {
        return if (old.account_id, &old.source) == (new.account_id, &new.source) { Ok(()) } else { Err(invalid("A contact stays where it is.")) };
    }
    match (&*new.source, new.account_id) {
        ("twodb" | "phone", None) => Ok(()),
        ("account", Some(a)) if s.get(&a)?.is_some_and(|a: AccountRow| a.contacts && a.state != "removing") => Ok(()),
        ("account", Some(_)) => Err(invalid("The contacts of this account are switched off.")),
        _ => Err(invalid("A contact belongs to twodb, to an account or to the phone.")),
    }
}
pub fn check_value(_: &impl Rows, _: Option<&ContactValueRow>, new: Option<&ContactValueRow>) -> Result<()> {
    let Some(new) = new else { return Ok(()) };
    if !KINDS.contains(&&*new.kind) {
        return Err(invalid("It can be an email, phone, address or web."));
    }
    if new.value.trim().is_empty() || new.value.len() > 5000 {
        return Err(invalid("An address or number is empty, or too long."));
    }
    line(&new.label, "The label")
}

pub fn check_group(_: &impl Rows, _: Option<&ContactGroupRow>, new: Option<&ContactGroupRow>) -> Result<()> {
    new.map_or(Ok(()), |g| name(&g.name, "The name"))
}
pub fn check_in_group(s: &impl Rows, _: Option<&ContactInGroupRow>, new: Option<&ContactInGroupRow>) -> Result<()> {
    match new {
        Some(new) if s.get::<ContactGroupRow>(&new.group_id)?.is_none() => Err(not_found()),
        _ => Ok(()),
    }
}

// ---- What follows ----

pub fn group_changed(s: &impl Changes, old: Option<&ContactGroupRow>, new: Option<&ContactGroupRow>) -> Result<()> {
    let (Some(old), None) = (old, new) else { return Ok(()) };
    for m in s.all(ContactInGroupRow::query().filter(ContactInGroupRow::GROUP_ID.eq(old.id)))? {
        s.delete::<ContactInGroupRow>(&(m.contact_id, m.group_id))?;
        touched(s, m.contact_id)?;
    }
    Ok(())
}
pub fn in_group_changed(s: &impl Changes, old: Option<&ContactInGroupRow>, new: Option<&ContactInGroupRow>) -> Result<()> {
    new.or(old).map_or(Ok(()), |g| touched(s, g.contact_id))
}

pub fn changed(s: &impl Changes, old: Option<&ContactRow>, new: Option<&ContactRow>) -> Result<()> {
    match (old, new) {
        (old, Some(new)) => {
            let mut now = new.clone();
            now.edited_at = edited(old.as_ref().map(|o| o.edited_at), new.edited_at);
            if now != *new {
                s.edit(&new.id, |c: &mut ContactRow| *c = now.clone())?;
            }
            s.also(Also::ContactSaved(&now))
        }
        (Some(old), None) => s.also(Also::ContactGone(old)),
        _ => Ok(()),
    }
}
pub fn value_changed(s: &impl Changes, old: Option<&ContactValueRow>, new: Option<&ContactValueRow>) -> Result<()> {
    let Some(v) = new.or(old) else { return Ok(()) };
    let Some(owner) = s.get::<ContactRow>(&v.contact_id)?.map(|c| c.owner_id) else { return Ok(()) };
    if let Some(new) = new {
        let plain = plain_value(s, owner, &new.kind, &new.value)?;
        if plain != new.plain {
            s.edit(&(new.contact_id, new.id), |v: &mut ContactValueRow| v.plain = plain)?;
        }
    }
    touched(s, v.contact_id)
}
/// Something that belongs to it was changed.
pub fn touched(s: &impl Changes, id: Id<ContactRow>) -> Result<()> {
    // It was deleted just before, or its phone keeps it.
    if s.get::<ContactRow>(&id)?.is_none_or(|c| c.account_id.is_none()) {
        return Ok(());
    }
    let c = s.edit(&id, |c: &mut ContactRow| c.edited_at = now())?;
    s.also(Also::ContactSaved(&c))
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn birthdays_and_numbers() {
        assert!(["1990-05-31", "--05-31", "0000-12-01"].iter().all(|b| is_birthday(b)));
        assert!(!["", "90-05-31", "1990-13-31", "1990-05-32", "1990-5-31", "--05", "1990-05-31-1", "-05-31"].iter().any(|b| is_birthday(b)));
        assert!(is_number("+91 98765-43210") && is_number("(089) 123") && !is_number("12") && !is_number("Room 123"));
    }
}
