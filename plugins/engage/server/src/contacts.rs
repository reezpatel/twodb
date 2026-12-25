//! Contacts, with their values and groups in rows of their own. Those with an account are kept the same there.
use crate::{Cx, Engage, checks::{line, name}, edited, events::starts_of_words, files::{picture, save as save_file}, invalid, is_address, not_found, now, ours, outbox, plain, read_only, tables::{PushRow, RemoteContactRow, RemoteGroupRow}, upkeep::some};
use engage_api::*;
use engage_core::mail;
use std::collections::BTreeSet;
use twodb_sdk::prelude::*;

const KINDS: [&str; 4] = ["email", "phone", "address", "web"];
const MOST_VALUES: usize = 200;

pub fn register(r: &mut Registrar<Engage>) {
    r.method(list);
    r.method(get);
    r.method(save);
    r.method(async |cx: Cx, r: DeleteContact| {
        cx.db()
            .tx(move |tx| {
                writable(&tx.get(&r.id)?.ok_or_else(not_found)?)?;
                tx.delete::<ContactRow>(&r.id)
            })
            .await
            .map_err(ours)
    });
    r.method(merge);
    r.method(save_group);
    r.method(async |cx: Cx, r: DeleteGroup| cx.db().delete::<ContactGroupRow>(r.id).await.map_err(ours));
    r.check(contact);
    r.check(value);
    r.check(|_, c: &Change<ContactGroupRow>| c.new.as_ref().map_or(Ok(()), |g| name(&g.name, "The name")));
    r.check(|tx, c: &Change<ContactInGroupRow>| match &c.new {
        Some(new) if tx.get::<ContactGroupRow>(&new.group_id)?.is_none() => Err(not_found()),
        _ => Ok(()),
    });
    r.on_change(contact_changed);
    r.on_change(value_changed);
    r.on_change(|tx, c: &Change<ContactInGroupRow>| c.new.as_ref().or(c.old.as_ref()).map_or(Ok(()), |g| touched(tx, g.contact_id)));
    r.on_change(|tx, c: &Change<ContactGroupRow>| match c {
        Change { old: Some(old), new: None } => {
            for m in tx.all(ContactInGroupRow::query().filter(ContactInGroupRow::GROUP_ID.eq(old.id)))? {
                tx.delete::<ContactInGroupRow>(&(m.contact_id, m.group_id))?;
                touched(tx, m.contact_id)?;
            }
            Ok::<_, Error>(())
        }
        _ => Ok(()),
    });
}

// ---- Reading ----

/// For `engage.start`.
pub fn groups(tx: &Tx<Engage>) -> Result<Vec<ContactGroupRow>> {
    let mut all = tx.all(ContactGroupRow::query())?;
    all.sort_by_key(|g| g.name.to_lowercase());
    Ok(all)
}
pub fn values_of(tx: &Tx<Engage>, id: Id<ContactRow>) -> Result<Vec<ContactValueRow>> {
    let mut all = tx.all(ContactValueRow::query().filter(ContactValueRow::CONTACT_ID.eq(id)))?;
    all.sort_by_key(|v| (KINDS.iter().position(|k| *k == v.kind), v.id));
    Ok(all)
}
pub fn groups_of(tx: &Tx<Engage>, id: Id<ContactRow>) -> Result<Vec<Id<ContactGroupRow>>> {
    Ok(tx.all(ContactInGroupRow::query().filter(ContactInGroupRow::CONTACT_ID.eq(id)))?.into_iter().map(|g| g.group_id).collect())
}
fn whole(tx: &Tx<Engage>, contact: ContactRow) -> Result<Contact> {
    Ok(Contact { values: values_of(tx, contact.id)?, groups: groups_of(tx, contact.id)?, contact })
}
/// Those with these words, or with an address or a number that starts like this.
fn found(tx: &Tx<Engage>, text: &str) -> Result<BTreeSet<Id<ContactRow>>> {
    let mut all: BTreeSet<_> = tx.all(ContactRow::query().search(starts_of_words(text)))?.into_iter().map(|c| c.id).collect();
    let mut starts = vec![plain(text)];
    if is_number(text) {
        starts.push(number(tx, tx.user()?, text)?);
        // Somebody may leave out the country.
        starts.push(format!("+{}", text.chars().filter(char::is_ascii_digit).collect::<String>()));
    }
    for s in starts.into_iter().filter(|s| s.chars().count() > 1) {
        all.extend(tx.all(ContactValueRow::query().filter(ContactValueRow::PLAIN.starts_with(&s)))?.into_iter().map(|v| v.contact_id));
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

async fn list(cx: Cx, r: ListContacts) -> Result<ContactPage> {
    let count = r.count.clamp(1, 500) as usize;
    let after = r.after.map(|a| a.split_once('\n').map(|(id, name)| (name.to_string(), id.to_string())).ok_or_else(|| invalid("`after` is not from the last reply."))).transpose()?;
    cx.db()
        .tx(move |tx| {
            let mut q = ContactRow::query();
            if r.starred_only {
                q = q.filter(ContactRow::STARRED.eq(true));
            }
            let mut all = tx.all(q)?;
            if let Some(text) = r.text.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
                let some = found(tx, text)?;
                all.retain(|c| some.contains(&c.id));
            }
            if let Some(g) = r.group {
                let some: BTreeSet<_> = tx.all(ContactInGroupRow::query().filter(ContactInGroupRow::GROUP_ID.eq(g)))?.into_iter().map(|m| m.contact_id).collect();
                all.retain(|c| some.contains(&c.id));
            }
            let mut all: Vec<_> = all.into_iter().map(|c| (place(&c), c)).filter(|(p, _)| after.as_ref().is_none_or(|a| p > a)).collect();
            all.sort_by(|a, b| a.0.cmp(&b.0));
            let more = all.len() > count;
            all.truncate(count);
            let next = all.last().filter(|_| more).map(|((name, id), _)| format!("{id}\n{name}"));
            Ok(ContactPage { contacts: all.into_iter().map(|(_, c)| whole(tx, c)).collect::<Result<_>>()?, next })
        })
        .await
}
async fn get(cx: Cx, r: GetContact) -> Result<Contact> {
    cx.db().tx(move |tx| whole(tx, tx.get(&r.id)?.ok_or_else(not_found)?)).await
}
/// Those whose name or address starts with this, for suggestions.
pub fn suggest(tx: &Tx<Engage>, text: &str) -> Result<Vec<Person>> {
    let mut all: Vec<Person> = vec![];
    for c in some_found(tx, text, 10)? {
        for v in values_of(tx, c.id)?.into_iter().filter(|v| v.kind == "email" && is_address(&v.value)) {
            if !all.iter().any(|p| plain(&p.address) == v.plain) {
                all.push(Person { name: c.name.clone(), address: v.value });
            }
        }
    }
    all.truncate(10);
    Ok(all)
}
fn some_found(tx: &Tx<Engage>, text: &str, count: usize) -> Result<Vec<ContactRow>> {
    let mut all = found(tx, text)?.into_iter().filter_map(|id| tx.get::<ContactRow>(&id).transpose()).collect::<Result<Vec<_>>>()?;
    all.sort_by_key(|c| (!c.starred, place(c)));
    all.truncate(count);
    Ok(all)
}
pub fn search(tx: &Tx<Engage>, text: &str, count: u32) -> Result<Vec<ContactRow>> {
    if text.trim().is_empty() { Ok(vec![]) } else { some_found(tx, text.trim(), count as usize) }
}

// ---- Changing ----

/// A phone puts its own contacts here. Whoever else changes them would lose that at the next time.
fn writable(c: &ContactRow) -> Result<()> {
    if c.source == "phone" { Err(read_only()) } else { Ok(()) }
}
/// The country for numbers without one: that of the user's phone.
fn country(tx: &Tx<Engage>, user: UserId) -> Result<String> {
    let lines = tx.all(SmsLineRow::query().all_spaces().filter(SmsLineRow::OWNER_ID.eq(user)))?;
    Ok(lines.iter().find_map(|l| mail::country_of(&l.number)).unwrap_or_default())
}
fn number(tx: &Tx<Engage>, user: UserId, text: &str) -> Result<String> {
    Ok(mail::plain_number(text, &country(tx, user)?))
}
/// For comparing.
fn plain_value(tx: &Tx<Engage>, user: UserId, kind: &str, value: &str) -> Result<String> {
    if kind == "phone" { number(tx, user, value) } else { Ok(plain(value)) }
}
fn tidied(c: ContactRow, values: &[ContactValueRow]) -> ContactRow {
    let t = |s: String| s.trim().to_string();
    let mut c = ContactRow { name: t(c.name), first_name: t(c.first_name), last_name: t(c.last_name), company: t(c.company), job: t(c.job), birthday: c.birthday.map(t).filter(|b| !b.is_empty()), ..c };
    if c.name.is_empty() {
        let parts = format!("{} {}", c.first_name, c.last_name);
        let more = [parts.trim(), &c.company, values.first().map_or("", |v| v.value.trim())];
        c.name = more.into_iter().find(|n| !n.is_empty()).unwrap_or_default().into();
    }
    c
}

async fn save(cx: Cx, r: SaveContact) -> Result<()> {
    let user = cx.user()?;
    cx.db()
        .tx(move |tx| {
            let Contact { contact, mut values, groups } = r.contact;
            values.retain(|v| !v.value.trim().is_empty());
            values.iter_mut().for_each(|v| (v.value, v.label) = (v.value.trim().into(), v.label.trim().into()));
            if values.len() > MOST_VALUES {
                return Err(invalid("A contact can have up to 200 addresses and numbers."));
            }
            let id = contact.id;
            let new = ContactRow { owner_id: user, edited_at: now(), ..tidied(contact, &values) };
            match tx.get::<ContactRow>(&id)? {
                Some(old) => {
                    writable(&old)?;
                    // Where it is kept is not for the caller to say.
                    tx.edit(&id, |c: &mut ContactRow| *c = ContactRow { account_id: old.account_id, source: old.source, ..new })?;
                }
                None => {
                    let source = if new.account_id.is_some() { "account" } else { "twodb" };
                    tx.insert(&ContactRow { source: source.into(), ..new })?;
                }
            }
            for v in values_of(tx, id)? {
                if !values.iter().any(|n| n.id == v.id) {
                    tx.delete::<ContactValueRow>(&(id, v.id))?;
                }
            }
            for v in values {
                let v = ContactValueRow { contact_id: id, plain: plain_value(tx, user, &v.kind, &v.value)?, ..v };
                match tx.get::<ContactValueRow>(&(id, v.id))? {
                    Some(_) => drop(tx.edit(&(id, v.id), |x: &mut ContactValueRow| *x = v)?),
                    None => tx.insert(&v)?,
                }
            }
            touch_groups(tx, id, &groups)
        })
        .await
        .map_err(ours)
}
/// Exactly these groups.
pub fn touch_groups(tx: &Tx<Engage>, contact_id: Id<ContactRow>, groups: &[Id<ContactGroupRow>]) -> Result<()> {
    let now = groups_of(tx, contact_id)?;
    for g in now.iter().filter(|g| !groups.contains(g)) {
        tx.delete::<ContactInGroupRow>(&(contact_id, *g))?;
    }
    let mut done = now;
    for g in groups {
        if !done.contains(g) {
            tx.insert(&ContactInGroupRow { contact_id, group_id: *g })?;
            done.push(*g);
        }
    }
    Ok(())
}
/// Exactly these values: kind, label and value. Those that are the same keep their rows.
pub fn write_values(tx: &Tx<Engage>, user: UserId, contact_id: Id<ContactRow>, mut wanted: Vec<(String, String, String)>) -> Result<()> {
    for v in values_of(tx, contact_id)? {
        match wanted.iter().position(|w| (&w.0, &w.1, &w.2) == (&v.kind, &v.label, &v.value)) {
            Some(i) => drop(wanted.remove(i)),
            None => tx.delete::<ContactValueRow>(&(contact_id, v.id))?,
        }
    }
    for (kind, label, value) in wanted {
        let plain = plain_value(tx, user, &kind, &value)?;
        tx.insert(&ContactValueRow { contact_id, id: Id::new(), kind, label, value, plain })?;
    }
    Ok(())
}
async fn save_group(cx: Cx, r: SaveGroup) -> Result<()> {
    let new = ContactGroupRow { owner_id: cx.user()?, name: r.group.name.trim().into(), ..r.group };
    cx.db()
        .tx(move |tx| match tx.get::<ContactGroupRow>(&new.id)? {
            Some(_) => tx.edit(&new.id.clone(), |g: &mut ContactGroupRow| *g = new).map(drop),
            None => tx.insert(&new),
        })
        .await
}

/// The first one gets everything it does not have. The others go away, also at their providers.
async fn merge(cx: Cx, r: MergeContacts) -> Result<Contact> {
    let mut ids = r.ids;
    let mut done = BTreeSet::new();
    ids.retain(|i| done.insert(*i));
    if ids.len() < 2 || ids.len() > 50 {
        return Err(invalid("Choose 2 to 50 contacts."));
    }
    let some = ids.clone();
    // With the eyes of the user, so that nobody merges what is not theirs.
    let all: Vec<ContactRow> = cx.db().tx(move |tx| some.iter().map(|id| tx.get(id)?.ok_or_else(not_found)).collect::<Result<Vec<_>>>()).await?;
    all.iter().try_for_each(writable)?;
    // A file belongs to one row, so the picture is copied before its contact goes.
    let mut photo = None;
    if all[0].photo.is_none()
        && let Some((c, f)) = all.iter().find_map(|c| Some((c, c.photo?)))
    {
        match cx.files().unfiltered("the picture of a contact that is merged").read(c, f).await {
            Ok(bytes) => photo = picture(&bytes).map(|kind| (FileId::new(), kind, bytes)),
            Err(e) => warn!(contact = %c.id, "the picture of a contact cannot be read: {}", e.code),
        }
    }
    let (user, file) = (cx.user()?, photo.as_ref().map(|p| p.0));
    let merged = cx
        .db()
        .unfiltered("contacts are merged")
        .tx(move |tx| {
            let mut all = vec![];
            for id in &ids {
                all.push(tx.get(id)?.filter(|c: &ContactRow| c.owner_id == user).ok_or_else(not_found)?);
            }
            let mut new = all[0].clone();
            let rest = &all[1..];
            let fill = |t: &mut String, of: fn(&ContactRow) -> &String| {
                if t.is_empty() {
                    *t = rest.iter().map(of).find(|v| !v.is_empty()).cloned().unwrap_or_default();
                }
            };
            fill(&mut new.name, |c| &c.name);
            if new.first_name.is_empty() && new.last_name.is_empty() {
                // Only together, or the name would be a mixture.
                if let Some(c) = rest.iter().find(|c| c.name == new.name) {
                    (new.first_name, new.last_name) = (c.first_name.clone(), c.last_name.clone());
                }
            }
            fill(&mut new.company, |c| &c.company);
            fill(&mut new.job, |c| &c.job);
            for c in rest {
                if !c.notes.trim().is_empty() && !new.notes.contains(c.notes.trim()) {
                    new.notes = if new.notes.trim().is_empty() { c.notes.clone() } else { format!("{}\n\n{}", new.notes.trim_end(), c.notes.trim()) };
                }
                new.starred |= c.starred;
                new.birthday = new.birthday.or(c.birthday.clone());
            }
            new.photo = new.photo.or(file);
            new.edited_at = now();
            let mut values: Vec<_> = values_of(tx, new.id)?;
            let mut groups = groups_of(tx, new.id)?;
            for c in rest {
                for v in values_of(tx, c.id)? {
                    if !values.iter().any(|x| x.kind == v.kind && x.plain == v.plain) {
                        let v = ContactValueRow { contact_id: new.id, id: Id::new(), ..v };
                        tx.insert(&v)?;
                        values.push(v);
                    }
                }
                groups.extend(groups_of(tx, c.id)?);
            }
            touch_groups(tx, new.id, &groups)?;
            if new.account_id.is_none()
                && let Some(c) = rest.iter().find(|c| c.account_id.is_some())
            {
                // It is at a provider already, so the first one takes its place there.
                (new.account_id, new.source) = (c.account_id, c.source.clone());
                outbox::take_place(tx, c.id, new.id)?;
            }
            tx.edit(&new.id, |c: &mut ContactRow| *c = new.clone())?;
            for c in rest {
                forget(tx, c)?;
                tx.delete::<ContactRow>(&c.id)?;
            }
            outbox::contact_saved(tx, &new)?;
            whole(tx, new)
        })
        .await?;
    if let Some((file, kind, bytes)) = photo {
        save_file(&cx, &merged.contact, file, kind, bytes).await?;
    }
    Ok(merged)
}

// ---- What a user may change ----

fn is_birthday(b: &str) -> bool {
    let numbers = |t: &str, n: usize| t.len() == n && t.bytes().all(|b| b.is_ascii_digit());
    let day = b.strip_prefix("--").or(b.split_once('-').filter(|(y, _)| numbers(y, 4)).map(|(_, d)| d));
    day.and_then(|d| d.split_once('-')).is_some_and(|(m, d)| numbers(m, 2) && numbers(d, 2) && ("01"..="12").contains(&m) && ("01"..="31").contains(&d))
}
fn contact(tx: &Tx<Engage>, c: &Change<ContactRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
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
    if let Some(old) = &c.old {
        return if (old.account_id, &old.source) == (new.account_id, &new.source) { Ok(()) } else { Err(invalid("A contact stays where it is.")) };
    }
    match (&*new.source, new.account_id) {
        ("twodb" | "phone", None) => Ok(()),
        ("account", Some(a)) if tx.get(&a)?.is_some_and(|a: AccountRow| a.contacts && a.state != "removing") => Ok(()),
        ("account", Some(_)) => Err(invalid("The contacts of this account are switched off.")),
        _ => Err(invalid("A contact belongs to twodb, to an account or to the phone.")),
    }
}
fn value(_: &Tx<Engage>, c: &Change<ContactValueRow>) -> Result<()> {
    let Some(new) = &c.new else { return Ok(()) };
    if !KINDS.contains(&&*new.kind) {
        return Err(invalid("It can be an email, phone, address or web."));
    }
    if new.value.trim().is_empty() || new.value.len() > 5000 {
        return Err(invalid("An address or number is empty, or too long."));
    }
    line(&new.label, "The label")
}

// ---- What follows ----

fn contact_changed(tx: &Tx<Engage>, c: &Change<ContactRow>) -> Result<()> {
    match (&c.old, &c.new) {
        (old, Some(new)) => {
            let mut now = new.clone();
            now.edited_at = edited(old.as_ref().map(|o| o.edited_at), new.edited_at);
            if now != *new {
                tx.edit(&new.id, |c: &mut ContactRow| *c = now.clone())?;
            }
            outbox::contact_saved(tx, &now)
        }
        (Some(old), None) => forget(tx, old),
        _ => Ok(()),
    }
}
/// It goes away here, and with this also at its provider.
fn forget(tx: &Tx<Engage>, c: &ContactRow) -> Result<()> {
    outbox::contact_gone(tx, c)?;
    for r in tx.all(RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(c.id)))? {
        tx.delete::<RemoteContactRow>(&(r.account_id, r.remote_id))?;
    }
    Ok(())
}
fn value_changed(tx: &Tx<Engage>, c: &Change<ContactValueRow>) -> Result<()> {
    let Some(v) = c.new.as_ref().or(c.old.as_ref()) else { return Ok(()) };
    let Some(owner) = tx.get::<ContactRow>(&v.contact_id)?.map(|c| c.owner_id) else { return Ok(()) };
    if let Some(new) = &c.new {
        let plain = plain_value(tx, owner, &new.kind, &new.value)?;
        if plain != new.plain {
            tx.edit(&(new.contact_id, new.id), |v: &mut ContactValueRow| v.plain = plain)?;
        }
    }
    touched(tx, v.contact_id)
}
/// Something that belongs to it was changed.
fn touched(tx: &Tx<Engage>, id: Id<ContactRow>) -> Result<()> {
    // It was deleted just before, or its phone keeps it.
    if tx.get::<ContactRow>(&id)?.is_none_or(|c| c.account_id.is_none()) {
        return Ok(());
    }
    let c = tx.edit(&id, |c: &mut ContactRow| c.edited_at = now())?;
    outbox::contact_saved(tx, &c)
}
/// Contacts of an account that was removed, or whose contacts were switched off. Nothing changes at the provider. What is
/// known about one there goes with it, so that nothing is missing if they are switched on again meanwhile.
pub fn clear(tx: &Tx<Engage>, account: Id<AccountRow>) -> Result<bool> {
    let known = |id| RemoteContactRow::query().filter(RemoteContactRow::CONTACT_ID.eq(id)).filter(RemoteContactRow::ACCOUNT_ID.eq(account));
    let more = some(tx, ContactRow::query().filter(ContactRow::ACCOUNT_ID.eq(account)), |tx, c| {
        outbox::drop_row(tx, outbox::CONTACT, c.id)?;
        for r in tx.all(known(c.id))? {
            tx.delete::<RemoteContactRow>(&(r.account_id, r.remote_id))?;
        }
        tx.delete::<ContactRow>(&c.id)
    })?;
    let pushes = PushRow::query().filter(PushRow::ACCOUNT_ID.eq(account)).filter(PushRow::WHAT.is_in([outbox::CONTACT, outbox::NO_CONTACT].map(String::from)));
    Ok(more
        || some(tx, pushes, |tx, p| tx.delete::<PushRow>(&(p.what, p.id)))?
        || some(tx, RemoteContactRow::query().filter(RemoteContactRow::ACCOUNT_ID.eq(account)), |tx, r| tx.delete::<RemoteContactRow>(&(r.account_id, r.remote_id)))?
        || some(tx, RemoteGroupRow::query().filter(RemoteGroupRow::ACCOUNT_ID.eq(account)), |tx, g| tx.delete::<RemoteGroupRow>(&(g.account_id, g.remote_id)))?)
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
