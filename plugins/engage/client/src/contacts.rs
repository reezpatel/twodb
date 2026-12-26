//! Contacts of TwoDB in the phone's own list, so that the phone app and others show the names. Both sides change them.
//!
//! The phone keeps a mark with each contact: what both sides had last. So only real changes are written, on either side, and
//! nothing goes in circles.
use crate::{Engage, store::{Copy, Edit}};
use engage_api::*;
use engage_core::rules::{contacts::{tidied, values_of, write_values}, now, ours, store::{Changes, Rows}};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::prelude::*;

/// What the phone keeps of a contact. The app has to read back exactly what it wrote, or that counts as a change by the user.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct PhoneFields {
    pub name: String,
    pub first_name: String,
    pub last_name: String,
    pub company: String,
    pub job: String,
    pub notes: String,
    /// `1990-05-31`, or `--05-31`
    pub birthday: Option<String>,
    pub starred: bool,
    pub values: Vec<PhoneValue>,
}
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct PhoneValue {
    /// email, phone, address, web
    pub kind: String,
    pub label: String,
    pub value: String,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PhoneContact {
    /// For `SOURCE_ID`.
    pub id: Id<ContactRow>,
    /// To be kept with the contact.
    pub mark: String,
    pub fields: PhoneFields,
    /// For [`open_photo`](Engage::open_photo). Another picture has another id.
    pub photo: Option<FileId>,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ContactChanges {
    /// To be written into the phone: new ones, and those that are not the same any more.
    pub changed: Vec<PhoneContact>,
    /// To be deleted in the phone.
    pub gone: Vec<Id<ContactRow>>,
}

/// Short forms of what both sides had last.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
struct Mark {
    texts: Vec<String>,
    values: BTreeSet<String>,
    photo: Option<FileId>,
}
fn short(text: &str) -> String {
    Id::<()>::derived("engage.phone_contact", text).to_string().split_off(14)
}
fn short_value(v: &PhoneValue) -> String {
    short(&format!("{}\n{}\n{}", v.kind, v.label, v.value))
}
/// All that is one text, always in the same order.
fn texts(f: &PhoneFields) -> [String; 8] {
    [f.name.clone(), f.first_name.clone(), f.last_name.clone(), f.company.clone(), f.job.clone(), f.notes.clone(), f.birthday.clone().unwrap_or_default(), f.starred.to_string()]
}
fn from_texts(t: [String; 8], values: Vec<PhoneValue>) -> PhoneFields {
    let [name, first_name, last_name, company, job, notes, birthday, starred] = t;
    PhoneFields { name, first_name, last_name, company, job, notes, birthday: Some(birthday).filter(|b| !b.is_empty()), starred: starred == "true", values }
}
impl Mark {
    fn of(f: &PhoneFields, photo: Option<FileId>) -> Mark {
        Mark { texts: texts(f).iter().map(|t| short(t)).collect(), values: f.values.iter().map(short_value).collect(), photo }
    }
    /// One that cannot be read is from another version of the app: then nothing is known.
    fn read(text: Option<&str>) -> Option<Mark> {
        text.and_then(|t| serde_json::from_str::<Mark>(t).ok()).filter(|m| m.texts.len() == 8)
    }
}

fn values(all: Vec<ContactValueRow>) -> Vec<PhoneValue> {
    let mut all: Vec<_> = all.into_iter().map(|v| PhoneValue { kind: v.kind, label: v.label, value: v.value }).collect();
    all.sort();
    all.dedup();
    all
}
fn fields(c: &ContactRow, values: Vec<PhoneValue>) -> PhoneFields {
    PhoneFields {
        name: c.name.clone(), first_name: c.first_name.clone(), last_name: c.last_name.clone(), company: c.company.clone(), job: c.job.clone(), notes: c.notes.clone(), birthday: c.birthday.clone(),
        starred: c.starred, values,
    }
}
fn for_phone(c: &ContactRow, values: Vec<PhoneValue>) -> Result<PhoneContact> {
    let fields = fields(c, values);
    let mark = serde_json::to_string(&Mark::of(&fields, c.photo)).map_err(Error::internal)?;
    Ok(PhoneContact { id: c.id, mark, fields, photo: c.photo })
}
/// Those of an account are in the phone by that account.
fn is_twodb(c: &ContactRow) -> bool {
    c.source == "twodb"
}

/// What the user changed in the phone, on top of what is here now.
fn merged(here: &PhoneFields, phone: PhoneFields, base: Option<&Mark>, phone_is_later: bool) -> PhoneFields {
    let (mine, theirs) = (texts(here), texts(&phone));
    let mut text = mine.clone();
    for (i, t) in theirs.into_iter().enumerate() {
        let (in_phone, here) = match base {
            Some(b) => (b.texts[i] != short(&t), b.texts[i] != short(&mine[i])),
            None => (true, true),
        };
        if in_phone && (!here || phone_is_later) {
            text[i] = t;
        }
    }
    let had = |v: &PhoneValue| base.is_some_and(|b| b.values.contains(&short_value(v)));
    // What the phone took away goes, and what it added comes. One that was changed on both sides is there twice then, so
    // nothing is lost.
    let mut values: Vec<_> = here.values.iter().filter(|v| !had(v) || phone.values.contains(v)).cloned().collect();
    values.extend(phone.values.into_iter().filter(|v| !had(v)));
    values.sort();
    values.dedup();
    from_texts(text, values)
}

impl Engage {
    /// What has to change in the phone. `known` has the marks of all contacts that are in the phone's account of this workspace.
    /// Before, take over what was changed there, with [`take_contact`](Self::take_contact).
    pub fn contact_changes(&self, known: &BTreeMap<Id<ContactRow>, String>) -> Result<ContactChanges> {
        self.w.read(|r| {
            let r = r.in_spaces(&[]);
            let s = Copy(&r);
            let mut of: BTreeMap<_, Vec<ContactValueRow>> = BTreeMap::new();
            for v in s.all(ContactValueRow::query())? {
                of.entry(v.contact_id).or_default().push(v);
            }
            let (mut changed, mut there) = (vec![], BTreeSet::new());
            for c in s.all(ContactRow::query().filter(ContactRow::SOURCE.eq("twodb".to_string())))? {
                there.insert(c.id);
                let new = for_phone(&c, values(of.remove(&c.id).unwrap_or_default()))?;
                if known.get(&c.id) != Some(&new.mark) {
                    changed.push(new);
                }
            }
            Ok(ContactChanges { changed, gone: known.keys().filter(|id| !there.contains(id)).copied().collect() })
        })
    }
    /// Takes over a contact that is new or was changed in the phone, at `changed_at` (milliseconds since 1970). A new one has no
    /// mark, and the app chooses its id and writes that down first; so doing it again makes no second one.
    ///
    /// If it was changed on both sides, the later change wins for each field. Gives the contact to write back, with its new mark.
    /// `None`: it was deleted in Engage, so it has to go from the phone.
    pub fn take_contact(&self, id: Id<ContactRow>, mark: Option<&str>, phone: PhoneFields, changed_at: i64) -> Result<Option<PhoneContact>> {
        let changed_at = if changed_at > 0 { changed_at.min(now()) } else { now() };
        self.edit(&[], |s, _| take(s, id, mark, phone, changed_at).map_err(ours))
    }
    /// The user deleted it in the phone. Not for contacts that are gone from there because the account was removed.
    pub fn contact_deleted_in_phone(&self, id: Id<ContactRow>) -> Result<()> {
        self.edit(&[], |s, _| match s.get::<ContactRow>(&id)? {
            Some(c) if is_twodb(&c) => s.delete::<ContactRow>(&id),
            _ => Ok(()),
        })
    }
}
fn take(s: &Edit, id: Id<ContactRow>, mark: Option<&str>, phone: PhoneFields, changed_at: i64) -> Result<Option<PhoneContact>> {
    let (user, there) = (s.user()?, s.get::<ContactRow>(&id)?);
    let old = match there {
        Some(c) if is_twodb(&c) => c,
        None if mark.is_none() => {
            let first = phone.values.first().map(|v| ContactValueRow { contact_id: id, id: Id::new(), kind: v.kind.clone(), label: v.label.clone(), value: v.value.clone(), plain: String::new() });
            let new = tidied(
                ContactRow {
                    id, owner_id: user, account_id: None, source: "twodb".into(), name: phone.name, first_name: phone.first_name, last_name: phone.last_name, company: phone.company, job: phone.job,
                    notes: phone.notes, birthday: phone.birthday, photo: None, starred: phone.starred, edited_at: changed_at,
                },
                first.as_slice(),
            );
            s.insert(&new)?;
            write_all(s, user, id, phone.values)?;
            return whole(s, id).map(Some);
        }
        _ => return Ok(None),
    };
    let here = fields(&old, values(values_of(s, id)?));
    let new = merged(&here, phone, Mark::read(mark).as_ref(), changed_at > old.edited_at);
    if new != here {
        let values = new.values.clone();
        s.edit(&id, |c: &mut ContactRow| {
            let f = PhoneFields { values: vec![], ..new };
            let named = ContactRow { name: f.name, first_name: f.first_name, last_name: f.last_name, company: f.company, job: f.job, notes: f.notes, birthday: f.birthday, starred: f.starred, ..c.clone() };
            *c = ContactRow { edited_at: changed_at.max(c.edited_at), ..tidied(named, &[]) };
            if c.name.is_empty() {
                c.name = old.name.clone();
            }
        })?;
        write_all(s, user, id, values)?;
    }
    whole(s, id).map(Some)
}
fn write_all(s: &Edit, user: UserId, id: Id<ContactRow>, values: Vec<PhoneValue>) -> Result<()> {
    let trimmed = values.into_iter().map(|v| (v.kind, v.label.trim().to_string(), v.value.trim().to_string())).filter(|v| !v.2.is_empty());
    let all: BTreeSet<_> = trimmed.collect();
    write_values(s, user, id, all.into_iter().collect())
}
fn whole(s: &Edit, id: Id<ContactRow>) -> Result<PhoneContact> {
    let c = s.get::<ContactRow>(&id)?.ok_or_else(engage_core::rules::not_found)?;
    for_phone(&c, values(values_of(s, id)?))
}
