//! Contacts: own ones, and those of Google both ways.
use crate::{google::google, *};
use serde_json::json;

fn contact(name: &str, account: Option<&AccountRow>) -> Contact {
    let (first, last) = name.split_once(' ').unwrap_or((name, ""));
    let c = ContactRow {
        id: Id::new(), owner_id: user("asha"), account_id: account.map(|a| a.id), source: if account.is_some() { "account" } else { "twodb" }.into(), name: name.into(), first_name: first.into(), last_name: last.into(),
        company: String::new(), job: String::new(), notes: String::new(), birthday: None, photo: None, starred: false, edited_at: 0,
    };
    Contact { contact: c, values: vec![], groups: vec![] }
}
fn with(mut c: Contact, all: &[(&str, &str)]) -> Contact {
    c.values = all.iter().map(|(kind, value)| ContactValueRow { contact_id: c.contact.id, id: Id::new(), kind: kind.to_string(), label: "work".into(), value: value.to_string(), plain: String::new() }).collect();
    c
}
fn list() -> ListContacts {
    ListContacts { text: None, group: None, starred_only: false, after: None, count: 100 }
}
async fn names(who: &Caller<'_>, r: ListContacts) -> Vec<String> {
    who.call(r).await.unwrap().contacts.into_iter().map(|c| c.contact.name).collect()
}
fn find(text: &str) -> ListContacts {
    ListContacts { text: Some(text.into()), ..list() }
}

#[tokio::test]
async fn own_contacts() {
    let t = T::start().await;
    let (asha, bob) = (t.asha(), t.bob());
    let group = ContactGroupRow { id: Id::new(), owner_id: user("asha"), name: " Chess ".into() };
    asha.call(SaveGroup { group: group.clone() }).await.unwrap();
    let mut ada = with(contact("Ada Lovelace", None), &[("email", "Ada@Else.Example"), ("phone", "+44 20 7946 0958"), ("web", "")]);
    ada.groups = vec![group.id];
    asha.call(SaveContact { contact: ada.clone() }).await.unwrap();
    asha.call(SaveContact { contact: contact("bert", None) }).await.unwrap();
    asha.call(SaveContact { contact: { let mut c = with(contact("", None), &[("email", "zoe@else.example")]); c.contact.starred = true; c } }).await.unwrap();
    assert_eq!(names(&asha, list()).await, ["Ada Lovelace", "bert", "zoe@else.example"]);
    let got = asha.call(GetContact { id: ada.contact.id }).await.unwrap();
    assert_eq!((got.values.iter().map(|v| v.plain.as_str()).collect::<Vec<_>>(), got.groups), (vec!["ada@else.example", "+442079460958"], vec![group.id]));
    // A number without its country is found once a phone says which country that is.
    let line = SmsLineRow { id: Id::new(), owner_id: user("asha"), device: "phone".into(), phone: "Pixel".into(), sim: "SIM 1".into(), number: "+442079460000".into(), color: "#4f63ad".into(), seen_at: 0 };
    asha.call(SaveLine { line: line.clone() }).await.unwrap();
    assert_eq!(names(&asha, find("020 7946 0958")).await, ["Ada Lovelace"]);
    t.sql("DELETE FROM engage__sms_line").await;
    // By name, address, number and group, a page at a time.
    for text in ["lov", "ada@else", "+4420", "020 7946 0958", "44 20 7946"] {
        assert_eq!(names(&asha, find(text)).await.len(), usize::from(text != "020 7946 0958"), "{text}");
    }
    assert_eq!((names(&asha, ListContacts { group: Some(group.id), ..list() }).await.len(), names(&asha, ListContacts { starred_only: true, ..list() }).await.len()), (1, 1));
    let first = asha.call(ListContacts { count: 2, ..list() }).await.unwrap();
    let second = asha.call(ListContacts { count: 2, after: first.next.clone(), ..list() }).await.unwrap();
    assert_eq!((first.contacts.len(), second.contacts.len(), second.next), (2, 1, None));
    let people = asha.call(SuggestPeople { text: "ad".into() }).await.unwrap();
    assert_eq!(people.iter().map(|p| (p.name.as_str(), p.address.as_str())).collect::<Vec<_>>(), [("Ada Lovelace", "Ada@Else.Example")]);

    // Bob sees none of them.
    let gone = "engage.not_found";
    assert_eq!((names(&bob, list()).await.len(), bob.call(SuggestPeople { text: "ad".into() }).await.unwrap().len(), bob.call(Start {}).await.unwrap().groups.len()), (0, 0, 0));
    refused(bob.call(GetContact { id: ada.contact.id }).await, gone);
    refused(bob.call(DeleteContact { id: ada.contact.id }).await, gone);
    refused(bob.call(DeleteGroup { id: group.id }).await, gone);
    assert!(bob.call(SaveContact { contact: ada.clone() }).await.is_err());
    let own = Contact { contact: ContactRow { owner_id: user("bob"), ..contact("Eve", None).contact }, ..contact("Eve", None) };
    bob.call(SaveContact { contact: own.clone() }).await.unwrap();
    refused(bob.call(MergeContacts { ids: vec![own.contact.id, ada.contact.id] }).await, gone);
    refused(bob.call(SaveContact { contact: Contact { groups: vec![group.id], ..own } }).await, gone);
    assert_eq!(names(&asha, list()).await.len(), 3);

    // What is wrong is refused, by methods and by apps.
    let bad = |f: &dyn Fn(&mut Contact)| { let mut c = contact("X", None); f(&mut c); SaveContact { contact: c } };
    for r in [bad(&|c| c.contact.birthday = Some("1990".into())), bad(&|c| c.contact.name = "x".repeat(300)), bad(&|c| c.contact.account_id = Some(Id::new())), bad(&|c| *c = with(c.clone(), &[("fax", "1")]))] {
        refused(asha.call(r).await, "engage.invalid");
    }
    let mut phone = t.k.device::<engage_api::Contract>("asha").await;
    phone.sync().await;
    for sql in ["UPDATE engage__contact SET source = 'phone' WHERE name = 'bert'", "UPDATE engage__contact_value SET kind = 'x'", "UPDATE engage__contact_group SET name = ''"] {
        phone.run(sql);
        assert_eq!(phone.sync().await.refused[0].code, "engage.invalid", "{sql}");
        phone.sync().await;
    }
    // Edited offline: what is for comparing follows.
    phone.run("UPDATE engage__contact_value SET value = 'New@Else.Example' WHERE kind = 'email' AND plain LIKE 'ada%'");
    let book = ContactRow { source: "phone".into(), ..contact("From the phone", None).contact };
    phone.insert(&book, &[]);
    assert!(phone.sync().await.refused.is_empty());
    assert_eq!(names(&asha, find("new@else")).await, ["Ada Lovelace"]);
    refused(asha.call(SaveContact { contact: Contact { contact: ContactRow { notes: "x".into(), ..book.clone() }, values: vec![], groups: vec![] } }).await, "engage.read_only");
    refused(asha.call(DeleteContact { id: book.id }).await, "engage.read_only");

    asha.call(DeleteGroup { id: group.id }).await.unwrap();
    assert_eq!((names(&asha, list()).await.len(), t.count("engage__contact_in_group").await), (4, 0));
    asha.call(DeleteContact { id: ada.contact.id }).await.unwrap();
    assert_eq!(t.count(&format!("engage__contact_value WHERE contact_id = '{}'", ada.contact.id)).await, 0);
}

#[tokio::test]
async fn merging() {
    let t = T::start().await;
    let asha = t.asha();
    let group = ContactGroupRow { id: Id::new(), owner_id: user("asha"), name: "G".into() };
    asha.call(SaveGroup { group: group.clone() }).await.unwrap();
    let a = { let mut c = with(contact("Ada", None), &[("email", "ada@else.example"), ("phone", "+442079460958")]); c.contact.notes = "First".into(); c };
    let b = {
        let mut c = with(contact("Ada L", None), &[("email", "ADA@else.example"), ("email", "l@else.example"), ("phone", "+44 20 7946 0958")]);
        (c.contact.notes, c.contact.company, c.contact.birthday, c.contact.starred, c.groups) = ("Second".into(), "Engines".into(), Some("--12-10".into()), true, vec![group.id]);
        c
    };
    for c in [&a, &b] {
        asha.call(SaveContact { contact: c.clone() }).await.unwrap();
    }
    refused(asha.call(MergeContacts { ids: vec![a.contact.id, a.contact.id] }).await, "engage.invalid");
    // The other one has a picture.
    let file = twodb_sdk::FileId::new();
    t.sql(&format!("UPDATE engage__contact SET photo = '{file}' WHERE id = '{}'", b.contact.id)).await;
    let m = asha.call(MergeContacts { ids: vec![a.contact.id, b.contact.id] }).await.unwrap();
    assert_eq!((m.contact.id, m.contact.name.as_str(), m.contact.company.as_str(), m.contact.notes.as_str(), m.contact.birthday.as_deref(), m.contact.starred), (a.contact.id, "Ada", "Engines", "First\n\nSecond", Some("--12-10"), true));
    assert_eq!((m.values.iter().map(|v| v.value.as_str()).collect::<Vec<_>>(), m.groups), (vec!["ada@else.example", "l@else.example", "+442079460958"], vec![group.id]));
    assert_eq!((names(&asha, list()).await.len(), m.contact.photo), (1, None), "a picture that cannot be read is left out");
}

// ---- Google ----

fn people(me: &str) -> Vec<String> {
    world(me, |w| {
        let mut all: Vec<_> = w.people.people.values().filter(|p| p["metadata"]["deleted"] != true).map(|p| {
            let mails: Vec<_> = p["emailAddresses"].as_array().into_iter().flatten().map(|m| m["value"].as_str().unwrap().to_string()).collect();
            format!("{} {}", p["names"][0]["givenName"].as_str().unwrap_or_default(), mails.join(","))
        }).collect();
        all.sort();
        all
    })
}
/// Somebody changes a contact at Google.
fn person(me: &str, id: &str, new: serde_json::Value) {
    world(me, |w| {
        (w.people.clock, w.people.count) = (Some(now as fn() -> i64), w.people.count + 1);
        let (n, time) = (w.people.count, w.people.time());
        let v = w.people.people.entry(id.into()).or_insert_with(|| json!({ "resourceName": id }));
        for (k, x) in new.as_object().unwrap() {
            v[k] = x.clone();
        }
        (v["etag"], v["metadata"]) = (format!("e{n}").into(), json!({ "deleted": new["deleted"], "sources": [{ "type": "CONTACT", "etag": format!("#{n}"), "updateTime": time }] }));
        w.people.changed.push(id.into());
    });
}
fn of(name: &str, mail: &str) -> serde_json::Value {
    json!({ "names": [{ "givenName": name, "displayName": name }], "emailAddresses": [{ "value": mail, "type": "work" }] })
}
fn writes(me: &str) -> usize {
    world(me, |w| w.calls.drain(..).filter(|c| c.contains("/people") && !c.starts_with("GET")).count())
}
async fn sync(t: &T) {
    t.later(11 * MINUTE).await;
}

#[tokio::test]
async fn google_contacts_both_ways() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("people"));
    let mut ada = of("Ada", "ada@else.example");
    ada["photos"] = json!([{ "url": format!("{}/picture.png", made_up::internet()) }]);
    ada["memberships"] = json!([{ "contactGroupMembership": { "contactGroupResourceName": "contactGroups/7" } }, { "contactGroupMembership": { "contactGroupResourceName": "contactGroups/starred" } }]);
    person(&me, "people/c100", ada);
    let chess = ContactGroupRow { id: Id::new(), owner_id: user("asha"), name: "chess".into() };
    asha.call(SaveGroup { group: chess.clone() }).await.unwrap();
    let a = google(&t, &asha, &me).await;
    assert_eq!(asha.call(Start {}).await.unwrap().groups, [chess], "the group with this name is the same one");
    let c = asha.call(list()).await.unwrap().contacts.remove(0);
    assert_eq!((c.contact.name.as_str(), c.contact.source.as_str(), c.contact.account_id, c.contact.starred, c.values[0].plain.as_str()), ("Ada", "account", Some(a.id), true, "ada@else.example"));
    assert!(c.contact.photo.is_some() && c.groups == [asha.call(Start {}).await.unwrap().groups[0].id]);
    assert_eq!((writes(&me), t.bob().call(list()).await.unwrap().contacts.len()), (0, 0));

    // From here: a new one, a change, and one deleted.
    let bert = with(contact("Bert Moss", Some(&a)), &[("email", "bert@else.example")]);
    asha.call(SaveContact { contact: bert.clone() }).await.unwrap();
    asha.call(SaveContact { contact: { let mut c = with(c.clone(), &[("email", "ada2@else.example")]); c.contact.starred = false; c } }).await.unwrap();
    asha.call(SaveContact { contact: contact("Only here", None) }).await.unwrap();
    sync(&t).await;
    assert_eq!(people(&me), ["Ada ada2@else.example", "Bert bert@else.example"]);
    assert_eq!(asha.call(GetContact { id: c.contact.id }).await.unwrap().groups.len(), 1);
    writes(&me);
    sync(&t).await;
    assert_eq!((writes(&me), t.count("engage__push").await, t.count("engage__contact").await), (0, 0, 3));
    asha.call(DeleteContact { id: bert.contact.id }).await.unwrap();
    sync(&t).await;
    assert_eq!(people(&me), ["Ada ada2@else.example"]);
    // From there.
    person(&me, "people/c100", of("Ada", "ada3@else.example"));
    sync(&t).await;
    assert_eq!(names(&asha, find("ada3")).await, ["Ada"]);
    person(&me, "people/c100", json!({ "deleted": true }));
    sync(&t).await;
    assert_eq!((names(&asha, list()).await, writes(&me)), (vec!["Only here".to_string()], 1), "only deleting Bert");

    // Merged: the kept one takes the place of the other one at Google.
    person(&me, "people/c200", of("Cy", "cy@else.example"));
    person(&me, "people/c201", of("Cyrus", "cyrus@else.example"));
    sync(&t).await;
    let id = async |n: &str| t.get(&format!("SELECT id FROM engage__contact WHERE name = '{n}'")).await.parse::<Id<ContactRow>>().unwrap();
    let ids = vec![id("Only here").await, id("Cy").await, id("Cyrus").await];
    let m = asha.call(MergeContacts { ids: ids.clone() }).await.unwrap();
    assert_eq!((m.contact.id, m.contact.account_id), (ids[0], Some(a.id)));
    sync(&t).await;
    sync(&t).await;
    assert_eq!((people(&me), names(&asha, list()).await), (vec!["Only cy@else.example,cyrus@else.example".to_string()], vec!["Only here".to_string()]));
    assert!(world(&me, |w| w.people.people["people/c200"]["metadata"]["deleted"] != true), "it is the same one there, with all that we do not know");

    // Switched off: nothing is deleted at Google.
    asha.call(SaveAccount { id: a.id, name: None, color: None, signature: None, notify: None, calendars: None, contacts: Some(false) }).await.unwrap();
    asha.call(SaveContact { contact: contact("Local", None) }).await.unwrap();
    t.work().await;
    assert_eq!((names(&asha, list()).await, people(&me).len(), t.count("engage__remote_contact").await), (vec!["Local".to_string()], 1, 0));
    refused(asha.call(SaveContact { contact: contact("X", Some(&a)) }).await, "engage.invalid");
    asha.call(SaveAccount { id: a.id, name: None, color: None, signature: None, notify: None, calendars: None, contacts: Some(true) }).await.unwrap();
    t.work().await;
    assert_eq!(names(&asha, list()).await.len(), 2);
}

#[tokio::test]
async fn trouble_with_google_contacts() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("people"));
    for n in ["a", "b", "c", "d"] {
        person(&me, &format!("people/{n}1"), of(n, &format!("{n}@else.example")));
    }
    let a = google(&t, &asha, &me).await;
    // Only something we do not know was changed there, later. That is no reason to forget ours.
    let c = asha.call(list()).await.unwrap().contacts.remove(0);
    asha.call(SaveContact { contact: Contact { contact: ContactRow { job: "Gardener".into(), ..c.contact.clone() }, ..c } }).await.unwrap();
    tokio::time::sleep(Duration::from_millis(5)).await;
    person(&me, "people/a1", json!({ "nicknames": [{ "value": "A" }] }));
    sync(&t).await;
    sync(&t).await;
    assert_eq!(world(&me, |w| w.people.people["people/a1"]["organizations"][0]["title"].clone()), "Gardener");
    let row = async |n: &str| { let id = t.get(&format!("SELECT id FROM engage__contact WHERE name = '{n}'")).await.parse().unwrap(); asha.call(GetContact { id }).await.unwrap() };
    let rename = |mut c: Contact, n: &str| { (c.contact.name, c.contact.first_name) = (n.into(), n.into()); SaveContact { contact: c } };
    let pause = async || tokio::time::sleep(Duration::from_millis(5)).await;
    // Changed on both sides: the later one wins. A change wins over deleting.
    let (ra, rb, rc, rd) = (row("a").await, row("b").await, row("c").await, row("d").await);
    person(&me, "people/a1", of("a-there", "a@else.example"));
    pause().await;
    asha.call(rename(ra, "a-here")).await.unwrap();
    asha.call(rename(rb, "b-here")).await.unwrap();
    pause().await;
    person(&me, "people/b1", of("b-there", "b@else.example"));
    person(&me, "people/c1", json!({ "deleted": true }));
    asha.call(rename(rc, "c-here")).await.unwrap();
    asha.call(DeleteContact { id: rd.contact.id }).await.unwrap();
    pause().await;
    person(&me, "people/d1", of("d-there", "d@else.example"));
    sync(&t).await;
    sync(&t).await;
    let all = ["a-here a@else.example", "b-there b@else.example", "c-here c@else.example", "d-there d@else.example"];
    assert_eq!((people(&me), names(&asha, list()).await), (all.map(String::from).to_vec(), vec!["a-here".into(), "b-there".into(), "c-here".into(), "d-there".to_string()]));
    assert_eq!(t.count("engage__push").await, 0);

    // The answer to a new contact gets lost. It is found again, and there is one.
    world(&me, |w| w.people.loses = "insert");
    asha.call(SaveContact { contact: with(contact("Once", Some(&a)), &[("email", "once@else.example")]) }).await.unwrap();
    sync(&t).await;
    world(&me, |w| w.people.loses = "");
    t.later(61 * MINUTE).await;
    assert_eq!((people(&me).len(), names(&asha, list()).await.len(), t.count("engage__push").await), (5, 5, 0));
    // Deleted here, while nobody knew its id there.
    world(&me, |w| w.people.loses = "insert");
    let gone = with(contact("Twice", Some(&a)), &[("email", "twice@else.example")]);
    asha.call(SaveContact { contact: gone.clone() }).await.unwrap();
    sync(&t).await;
    world(&me, |w| w.people.loses = "");

    // Google does not take it.
    world(&me, |w| w.says.push(("updateContact", 400, "invalidArgument", 1)));
    let r = row("a-here").await;
    asha.call(rename(r, "a-refused")).await.unwrap();
    t.later(61 * MINUTE).await;
    let problem = async || asha.call(Start {}).await.unwrap().accounts[0].contacts_problem.clone();
    assert!(problem().await.is_some_and(|p| p.contains("a-refused")));
    assert!(names(&asha, list()).await.contains(&"a-here".to_string()));

    // It forgets the cursor, while one was deleted and one added.
    world(&me, |w| { w.people.people.remove("people/b1"); w.people.changed.retain(|i| i != "people/b1"); w.people.forgotten = usize::MAX; });
    person(&me, "people/e1", of("e", "e@else.example"));
    writes(&me);
    sync(&t).await;
    let now_ = names(&asha, list()).await;
    assert!(now_.contains(&"e".to_string()) && !now_.contains(&"b-there".to_string()), "{now_:?}");
    assert_eq!((writes(&me), now_.len()), (0, people(&me).len()));

    // Google says no to contacts only.
    world(&me, |w| w.says.push(("/people/", 403, "insufficientPermissions", 1)));
    sync(&t).await;
    let o = asha.call(Start {}).await.unwrap();
    assert_eq!((o.accounts[0].contacts_problem.as_deref(), o.accounts[0].calendars_problem.as_deref(), o.accounts[0].state.as_str()), (Some("needs_permission"), None, "ready"));
}

/// Stopped at any point, there is never a contact twice, and nothing is lost.
#[tokio::test]
async fn an_interruption() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("people"));
    let a = google(&t, &asha, &me).await;
    let mut n = 0;
    for steps in (2..60).step_by(4) {
        n += 1;
        asha.call(SaveContact { contact: with(contact(&format!("here{n:02}"), Some(&a)), &[("email", &format!("h{n}@else.example"))]) }).await.unwrap();
        person(&me, &format!("people/t{n}"), of(&format!("there{n:02}"), &format!("t{n}@else.example")));
        t.pass(11 * MINUTE).await;
        t.crash_after(steps).await;
        sync(&t).await;
        sync(&t).await;
        let there: Vec<_> = people(&me).iter().map(|p| p.split(' ').next().unwrap().to_string()).collect();
        assert_eq!((there.len(), names(&asha, list()).await, t.count("engage__push").await), (2 * n, there, 0), "after {steps} steps");
    }
}

/// While Google takes its time to answer, the user goes on.
#[tokio::test]
async fn changed_while_it_is_sent() {
    let t = T::start().await;
    let (asha, me) = (t.asha(), address("people"));
    let a = google(&t, &asha, &me).await;
    let meanwhile = async |what: &'static str, then: &mut (dyn std::future::Future<Output = ()> + Unpin)| {
        world(&me, |w| (w.slow_answer, _) = (Some(what), w.calls.clear()));
        let wait = async {
            while !world(&me, |w| w.calls.iter().any(|c| c.contains(what))) {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            then.await;
        };
        tokio::join!(t.k.run_jobs(), wait);
        world(&me, |w| w.slow_answer = None);
    };
    let mut c = with(contact("One", Some(&a)), &[("email", "one@else.example")]);
    asha.call(SaveContact { contact: c.clone() }).await.unwrap();
    c.contact.job = "Two".into();
    meanwhile("createContact", &mut Box::pin(async { asha.call(SaveContact { contact: c.clone() }).await.unwrap() })).await;
    sync(&t).await;
    let jobs = || world(&me, |w| w.people.people.values().filter(|p| p["metadata"]["deleted"] != true).map(|p| p["organizations"][0]["title"].as_str().unwrap_or("-").to_string()).collect::<Vec<_>>());
    assert_eq!((jobs(), asha.call(GetContact { id: c.contact.id }).await.unwrap().contact.job.as_str(), t.count("engage__push").await), (vec!["Two".to_string()], "Two", 0));
    // Deleted here, before anybody knew what it is called there.
    let short = with(contact("Short", Some(&a)), &[("email", "short@else.example")]);
    asha.call(SaveContact { contact: short.clone() }).await.unwrap();
    meanwhile("createContact", &mut Box::pin(async { asha.call(DeleteContact { id: short.contact.id }).await.unwrap() })).await;
    sync(&t).await;
    assert_eq!((people(&me), t.count("engage__push").await), (vec!["One one@else.example".to_string()], 0));
}
