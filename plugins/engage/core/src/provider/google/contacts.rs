use super::{Access, Call, Place, Wrong, forgotten, text};
use crate::provider::{Change, Changes, Contact, ContactValue, Contacts, Group, ProviderError, Remote, Result, ValueKind};
use async_trait::async_trait;
use chrono::DateTime;
use serde_json::{Map, Value, json};
use twodb_http::reqwest::Method;

const FIELDS: &str = "names,emailAddresses,phoneNumbers,addresses,urls,organizations,biographies,birthdays,photos,memberships,metadata";
/// Without it, Google mixes in what people wrote into their own profiles.
const OWN: &str = "READ_SOURCE_TYPE_CONTACT";
const KINDS: [(ValueKind, &str, &str); 4] = [
    (ValueKind::Email, "emailAddresses", "value"),
    (ValueKind::Phone, "phoneNumbers", "value"),
    (ValueKind::Address, "addresses", "formattedValue"),
    (ValueKind::Web, "urls", "value"),
];
const EVERYBODY: &str = "contactGroups/myContacts";
const STARRED: &str = "contactGroups/starred";
/// Groups of Google itself, which are no groups for the user.
const SYSTEM: [&str; 8] = [EVERYBODY, STARRED, "contactGroups/all", "contactGroups/blocked", "contactGroups/chatBusy", "contactGroups/friends", "contactGroups/family", "contactGroups/coworkers"];

/// The contacts of a Google account.
#[derive(Debug, Clone)]
pub struct GoogleContacts {
    access: Access,
}
impl GoogleContacts {
    pub fn new(access: Access) -> GoogleContacts {
        GoogleContacts { access }
    }
    /// Ids are `people/c123`.
    fn url(&self, id: &str, more: &str) -> Result<String> {
        if !id.strip_prefix("people/").is_some_and(|i| !i.is_empty() && i.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')) {
            return Err(ProviderError::Refused { why: "This is not a contact of Google.".into() });
        }
        Ok(format!("{}/{id}{more}", self.access.service().people))
    }
}
fn odd() -> ProviderError {
    ProviderError::Connection { why: "Google sent a contact that cannot be read".into() }
}

#[async_trait]
impl Contacts for GoogleContacts {
    async fn groups(&self) -> Result<Vec<Group>> {
        let (mut all, mut page) = (vec![], None);
        loop {
            let call = Call::get(format!("{}/contactGroups", self.access.service().people)).with("pageSize", 1000).maybe("pageToken", page.as_deref());
            let v = self.access.ask(call).await?;
            let own = v["contactGroups"].as_array().into_iter().flatten().filter(|g| g["groupType"] == "USER_CONTACT_GROUP" && g["metadata"]["deleted"] != true);
            all.extend(own.map(|g| Group { id: text(&g["resourceName"]), name: text(&g["name"]) }));
            page = v["nextPageToken"].as_str().filter(|p| !p.is_empty()).map(String::from);
            if page.is_none() {
                return Ok(all);
            }
        }
    }

    async fn changes(&self, cursor: Option<&str>) -> Result<Changes<Remote<Contact>>> {
        let at = Place::read(cursor)?;
        let call = Call::get(format!("{}/people/me/connections", self.access.service().people)).with("personFields", FIELDS).with("sources", OWN).with("pageSize", 500)
            .with("requestSyncToken", true).maybe("syncToken", at.sync.as_deref()).maybe("pageToken", at.page.as_deref());
        let v = self.access.ask(call).await.map_err(|w| forgotten(w, cursor.is_some()))?;
        let items = v["connections"].as_array().into_iter().flatten().filter_map(|p| {
            if p["metadata"]["deleted"] == true { Some(Change::Gone(p["resourceName"].as_str()?.into())) } else { remote(p).map(Change::Saved) }
        }).collect();
        let (cursor, more) = at.next(&v)?;
        Ok(Changes { items, cursor, more })
    }

    async fn get(&self, id: &str) -> Result<Option<Remote<Contact>>> {
        match self.access.ask(Call::get(self.url(id, "")?).with("personFields", FIELDS).with("sources", OWN)).await {
            Ok(p) if p["metadata"]["deleted"] == true => Ok(None),
            Ok(p) => remote(&p).map(Some).ok_or_else(odd),
            Err(w) if w.is(404) => Ok(None),
            Err(w) => Err(w.into()),
        }
    }

    async fn insert(&self, contact: &Contact) -> Result<Remote<Contact>> {
        let mut body = changes(&Value::Null, contact);
        body.retain(|_, v| v.as_array().is_none_or(|a| !a.is_empty()));
        let call = Call::new(Method::POST, format!("{}/people:createContact", self.access.service().people)).with("personFields", FIELDS).with("sources", OWN).json(body.into());
        remote(&self.access.ask(Call { again: false, ..call }).await?).ok_or_else(odd)
    }

    async fn change(&self, id: &str, etag: Option<&str>, contact: &Contact) -> Result<Remote<Contact>> {
        let now = self.access.ask(Call::get(self.url(id, "")?).with("personFields", FIELDS).with("sources", OWN)).await?;
        if etag.is_some_and(|e| now["etag"] != e) {
            return Err(ProviderError::Changed);
        }
        let mut body = changes(&now, contact);
        if body.is_empty() {
            return remote(&now).ok_or_else(odd);
        }
        let fields = body.keys().map(String::as_str).collect::<Vec<_>>().join(",");
        body.extend([("etag".into(), now["etag"].clone()), ("metadata".into(), json!({ "sources": now["metadata"]["sources"] }))]);
        let call = Call::new(Method::PATCH, self.url(id, ":updateContact")?).with("updatePersonFields", fields).with("personFields", FIELDS).with("sources", OWN);
        match self.access.ask(call.json(body.into())).await {
            Err(Wrong::Status { status: 400, reason, .. }) if ["failedPrecondition", "FAILED_PRECONDITION"].contains(&&*reason) => Err(ProviderError::Changed),
            v => remote(&v?).ok_or_else(odd),
        }
    }

    async fn delete(&self, id: &str) -> Result<()> {
        match self.access.ask(Call::new(Method::DELETE, self.url(id, ":deleteContact")?)).await {
            Err(w) if !w.is(404) => Err(w.into()),
            _ => Ok(()),
        }
    }
}

fn remote(p: &Value) -> Option<Remote<Contact>> {
    Some(Remote { id: p["resourceName"].as_str()?.into(), etag: text(&p["etag"]), item: read(p) })
}
/// The main one, or the first.
fn main<'a>(p: &'a Value, field: &str) -> &'a Value {
    let all = p[field].as_array().map(Vec::as_slice).unwrap_or_default();
    all.iter().find(|v| v["metadata"]["primary"] == true).or(all.first()).unwrap_or(&Value::Null)
}
fn memberships(p: &Value) -> impl Iterator<Item = &str> {
    p["memberships"].as_array().into_iter().flatten().filter_map(|m| m["contactGroupMembership"]["contactGroupResourceName"].as_str())
}
fn read(p: &Value) -> Contact {
    let (name, work) = (main(p, "names"), main(p, "organizations"));
    let day = &main(p, "birthdays")["date"];
    let photo = main(p, "photos");
    let source = p["metadata"]["sources"].as_array().into_iter().flatten().find(|s| s["type"] == "CONTACT");
    Contact {
        name: text(&name["displayName"]),
        first_name: text(&name["givenName"]),
        last_name: text(&name["familyName"]),
        company: text(&work["name"]),
        job: text(&work["title"]),
        notes: text(&main(p, "biographies")["value"]),
        birthday: day["month"].as_u64().zip(day["day"].as_u64()).map(|(m, d)| match day["year"].as_u64() {
            Some(y) if y > 0 => format!("{y:04}-{m:02}-{d:02}"),
            _ => format!("--{m:02}-{d:02}"),
        }),
        photo: photo["url"].as_str().filter(|_| photo["default"] != true).map(String::from),
        starred: memberships(p).any(|g| g == STARRED),
        values: KINDS.iter().flat_map(|(kind, field, name)| p[*field].as_array().into_iter().flatten().filter_map(|v| {
            Some(ContactValue { kind: *kind, label: text(&v["type"]), value: v[*name].as_str().filter(|t| !t.is_empty())?.into() })
        })).collect(),
        groups: memberships(p).filter(|g| !SYSTEM.contains(g)).map(String::from).collect(),
        edited_at: source.and_then(|s| DateTime::parse_from_rfc3339(s["updateTime"].as_str()?).ok()).map_or(0, |t| t.timestamp_millis()),
    }
}

/// The fields that have to be written so that `now` becomes `c`. Google replaces a field as a whole, so what we do not know is kept from `now`.
fn changes(now: &Value, c: &Contact) -> Map<String, Value> {
    let is = read(now);
    let mut out = Map::new();
    // Changes the main one of a field.
    let edited = |field: &str, new: &[(&str, &str)]| {
        let mut one = main(now, field).clone();
        if let Some(o) = one.as_object_mut() {
            o.remove("metadata");
        }
        new.iter().for_each(|(k, v)| one[*k] = (*v).into());
        if new.iter().all(|(_, v)| v.is_empty()) { json!([]) } else { json!([one]) }
    };
    if (&is.first_name, &is.last_name) != (&c.first_name, &c.last_name) && !(c.first_name.is_empty() && c.last_name.is_empty()) {
        // What Google made of the parts has to go, or it would count.
        let old: &[_] = if now.is_null() { &[] } else { &[("displayName", ""), ("displayNameLastFirst", ""), ("unstructuredName", "")] };
        out.insert("names".into(), edited("names", &[&[("givenName", &*c.first_name), ("familyName", &*c.last_name)], old].concat()));
    } else if c.first_name.is_empty() && c.last_name.is_empty() && (&is.name, &is.first_name, &is.last_name) != (&c.name, &c.first_name, &c.last_name) {
        // With the same parts, the whole name is only written in another way, e.g. with a title.
        out.insert("names".into(), if c.name.is_empty() { json!([]) } else { json!([{ "unstructuredName": c.name }]) });
    }
    if (&is.company, &is.job) != (&c.company, &c.job) {
        out.insert("organizations".into(), edited("organizations", &[("name", &c.company), ("title", &c.job)]));
    }
    if is.notes != c.notes {
        out.insert("biographies".into(), edited("biographies", &[("value", &c.notes)]));
    }
    if is.birthday != c.birthday {
        let date = c.birthday.as_deref().and_then(|b| {
            let (year, rest) = if let Some(r) = b.strip_prefix("--") { (None, r) } else { b.split_once('-').map(|(y, r)| (y.parse::<u32>().ok(), r))? };
            let (month, day) = rest.split_once('-')?;
            let mut date = json!({ "month": month.parse::<u32>().ok()?, "day": day.parse::<u32>().ok()? });
            if let Some(y) = year {
                date["year"] = y.into();
            }
            Some(json!({ "date": date }))
        });
        out.insert("birthdays".into(), date.into_iter().collect());
    }
    for (kind, field, name) in KINDS {
        let of = |c: &Contact| c.values.iter().filter(|v| v.kind == kind).cloned().collect::<Vec<_>>();
        let wanted = of(c);
        let sorted = |mut all: Vec<ContactValue>| { all.sort_by(|a, b| (&a.value, &a.label).cmp(&(&b.value, &b.label))); all };
        // Their order says which is the main one. We do not keep it, so it is not changed either.
        if sorted(of(&is)) == sorted(wanted.clone()) {
            continue;
        }
        let old = now[field].as_array();
        out.insert(field.into(), wanted.iter().map(|w| {
            let mut v = old.and_then(|o| o.iter().find(|o| o[name] == *w.value)).cloned().unwrap_or_else(|| json!({ name: w.value }));
            v["type"] = w.label.as_str().into();
            if let Some(o) = v.as_object_mut() {
                o.remove("metadata");
                o.remove("formattedType");
            }
            v
        }).collect());
    }
    let sorted = |c: &Contact| { let mut g = c.groups.clone(); g.sort(); g.dedup(); (g, c.starred) };
    if sorted(&is) != sorted(c) || (now.is_null() && c.starred) {
        // A contact has to be in one group at least.
        let kept = memberships(now).filter(|g| SYSTEM.contains(g) && ![STARRED, EVERYBODY].contains(g));
        let all = [EVERYBODY].into_iter().chain(c.starred.then_some(STARRED)).chain(kept).chain(c.groups.iter().map(|g| &**g));
        out.insert("memberships".into(), all.map(|g| json!({ "contactGroupMembership": { "contactGroupResourceName": g } })).collect());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_changed_is_written() {
        let p = json!({
            "resourceName": "people/c1", "etag": "e",
            "names": [{ "displayName": "Dr. Ada Lovelace", "givenName": "Ada", "familyName": "Lovelace", "honorificPrefix": "Dr.", "metadata": { "primary": true } }],
            "emailAddresses": [{ "value": "a@b.c", "type": "home", "displayName": "keep" }],
            "phoneNumbers": [{ "value": "1", "type": "mobile", "canonicalForm": "+1" }],
            "birthdays": [{ "date": { "month": 5, "day": 3 } }],
            "photos": [{ "url": "https://x/y", "default": true }],
            "memberships": [{ "contactGroupMembership": { "contactGroupResourceName": EVERYBODY } }, { "contactGroupMembership": { "contactGroupResourceName": "contactGroups/family" } }, { "contactGroupMembership": { "contactGroupResourceName": "contactGroups/7" } }],
        });
        let mut c = read(&p);
        assert_eq!((c.birthday.as_deref(), &c.photo, &*c.groups), (Some("--05-03"), &None, &["contactGroups/7".to_string()][..]));
        assert_eq!(changes(&p, &c), Map::new());
        c.last_name = "King".into();
        c.values[0].label = "work".into();
        c.values.insert(1, ContactValue { kind: ValueKind::Email, label: "".into(), value: "x@y.z".into() });
        c.birthday = Some("1815-12-10".into());
        c.starred = true;
        let group = |g: &str| json!({ "contactGroupMembership": { "contactGroupResourceName": g } });
        assert_eq!(Value::from(changes(&p, &c)), json!({
            "names": [{ "givenName": "Ada", "familyName": "King", "honorificPrefix": "Dr.", "displayName": "", "displayNameLastFirst": "", "unstructuredName": "" }],
            "emailAddresses": [{ "value": "a@b.c", "type": "work", "displayName": "keep" }, { "value": "x@y.z", "type": "" }],
            "birthdays": [{ "date": { "year": 1815, "month": 12, "day": 10 } }],
            "memberships": [group(EVERYBODY), group(STARRED), group("contactGroups/family"), group("contactGroups/7")],
        }));
        let gone = Contact { edited_at: 0, ..Contact::default() };
        let out = changes(&p, &gone);
        assert!(["names", "emailAddresses", "phoneNumbers", "birthdays"].iter().all(|f| out[*f] == json!([])), "{out:?}");
    }
}
