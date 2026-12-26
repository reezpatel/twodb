//! TwoDB contacts in the list of the phone, changed on both sides.
use crate::{common::*, same::Dice};
use engage_api::*;
use engage_client::{ContactChanges, PhoneContact, PhoneFields, PhoneValue};
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

type ContactId = Id<ContactRow>;
/// The store of a phone, as the app would use it.
#[derive(Default)]
struct Store {
    rows: BTreeMap<ContactId, PhoneContact>,
    /// Changed by the user, and when.
    dirty: BTreeMap<ContactId, i64>,
    /// New ones of the user, with the id the app chose, and no mark.
    new: BTreeMap<ContactId, PhoneFields>,
    deleted: Vec<ContactId>,
    writes: usize,
}
impl Store {
    fn sync(&mut self, d: &Device) {
        for id in std::mem::take(&mut self.deleted) { d.contact_deleted_in_phone(id).unwrap() }
        for (id, f) in std::mem::take(&mut self.new) {
            let c = d.take_contact(id, None, f, now()).unwrap().unwrap();
            self.rows.insert(id, c);
        }
        for (id, at) in std::mem::take(&mut self.dirty) {
            let c = self.rows[&id].clone();
            match d.take_contact(id, Some(&c.mark), c.fields, at).unwrap() {
                Some(c) => drop(self.rows.insert(id, c)),
                None => drop(self.rows.remove(&id)),
            }
        }
        let changes = self.changes(d);
        self.writes += changes.changed.len() + changes.gone.len();
        for c in changes.changed { self.rows.insert(c.id, c); }
        for id in changes.gone { self.rows.remove(&id); }
        assert_eq!(self.changes(d), ContactChanges::default(), "nothing goes in circles");
    }
    fn changes(&self, d: &Device) -> ContactChanges {
        d.contact_changes(&self.rows.iter().map(|(id, c)| (*id, c.mark.clone())).collect()).unwrap()
    }
    fn edit(&mut self, id: ContactId, at: i64, f: impl FnOnce(&mut PhoneFields)) {
        f(&mut self.rows.get_mut(&id).unwrap().fields);
        self.dirty.insert(id, at);
    }
}
fn phone(value: &str) -> PhoneValue {
    PhoneValue { kind: "phone".into(), label: "mobile".into(), value: value.into() }
}
fn details(d: &Device, id: ContactId) -> (ContactRow, Vec<String>) {
    let mut values: Vec<_> = d.rows::<ContactValueRow>().into_iter().filter(|v| v.contact_id == id).map(|v| v.value).collect();
    values.sort();
    (d.rows::<ContactRow>().into_iter().find(|c| c.id == id).unwrap(), values)
}
async fn save(d: &Device, c: ContactRow, values: &[(&str, &str)]) {
    let values = values.iter().map(|(k, v)| value(c.id, k, v)).collect();
    d.save_contact(SaveContact { contact: Contact { contact: c, values, groups: vec![] } }).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn both_ways() {
    let s = start().await;
    let home = s.space("Home").await;
    let d = Device::new(&s, &s.asha).await;
    s.net.set(Mode::Off);
    let ada = contact(s.asha.id, "Ada");
    save(&d, ada.clone(), &[("phone", "+4915112345678"), ("email", "ada@else.example")]).await;
    // One of the phone itself, which was uploaded, does not go back there.
    d.workspace().edit(|tx| tx.insert(&ContactRow { source: "phone".into(), ..contact(s.asha.id, "Of the phone") })).unwrap();
    let mut store = Store::default();
    store.sync(&d);
    assert_eq!(store.rows.keys().collect::<Vec<_>>(), [&ada.id]);
    assert_eq!(store.rows[&ada.id].fields.values.len(), 2);
    store.sync(&d);
    assert_eq!(store.writes, 1);

    // New on the phone, twice, as the app ended before it wrote down the mark. The name follows from the number.
    let new = Id::new();
    let f = PhoneFields { values: vec![phone(" +4915100000001 "), phone("")], ..Default::default() };
    d.take_contact(new, None, f.clone(), 0).unwrap().unwrap();
    store.new.insert(new, f);
    store.sync(&d);
    assert_eq!(details(&d, new).1, ["+4915100000001"]);
    assert_eq!((&*store.rows[&new].fields.name, d.rows::<ContactRow>().len()), ("+4915100000001", 3));

    // Changed in the phone only: one field, and only that is new. A number goes, another one comes.
    let before = details(&d, ada.id).0;
    a_moment().await;
    store.edit(ada.id, now(), |f| { f.company = " Engines ".into(); f.values.retain(|v| v.kind == "email"); f.values.push(phone("+4915100000002")) });
    store.sync(&d);
    let (c, values) = details(&d, ada.id);
    assert_eq!((&*c.company, &*c.name, values), ("Engines", "Ada", vec!["+4915100000002".to_string(), "ada@else.example".into()]));
    assert!(c.edited_at > before.edited_at);
    assert_eq!(store.rows[&ada.id].fields.company, "Engines", "as Engage has it");
    // Without a name, it gets one as in Engage. If there is nothing to take, the old one stays.
    store.edit(ada.id, now(), |f| f.name = "  ".into());
    store.sync(&d);
    assert_eq!((&*details(&d, ada.id).0.name, &*store.rows[&ada.id].fields.name), ("Engines", "Engines"));
    a_moment().await;
    store.edit(ada.id, now(), |f| (f.name, f.company) = (String::new(), String::new()));
    store.sync(&d);
    assert_eq!((&*details(&d, ada.id).0.name, &*details(&d, ada.id).0.company), ("Engines", ""));

    // Both sides at once. Different fields: both stay. The same one: the later wins.
    for phone_is_later in [true, false] {
        let (now_, c) = (now(), details(&d, ada.id).0);
        d.workspace().edit(|tx| tx.edit::<ContactRow>(&ada.id, |c| (c.job, c.notes, c.edited_at) = ("Here".into(), format!("here {phone_is_later}"), now_)).map(drop)).unwrap();
        let _ = c;
        store.edit(ada.id, if phone_is_later { now_ + 5 } else { now_ - 5000 }, |f| { f.job = format!("Phone {phone_is_later}"); f.first_name = format!("A{phone_is_later}") });
        // A clock that is ahead counts as now.
        a_moment().await;
        a_moment().await;
        store.sync(&d);
        let c = details(&d, ada.id).0;
        assert_eq!((&*c.job, c.notes, c.first_name), (if phone_is_later { "Phone true" } else { "Here" }, format!("here {phone_is_later}"), format!("A{phone_is_later}")));
        assert_eq!(store.rows[&ada.id].fields.job, c.job);
    }
    store.edit(ada.id, now() + DAY, |f| f.first_name = "Later".into());
    store.sync(&d);
    assert!(details(&d, ada.id).0.edited_at <= now(), "a clock that is ahead");
    // Another picture is written into the phone.
    let writes = store.writes;
    let photo = d.set_photo(ada.id, "image/png", &b"a face"[..]).unwrap().photo;
    store.sync(&d);
    store.sync(&d);
    assert_eq!((store.writes - writes, store.rows[&ada.id].photo), (1, photo));
    // Values of both sides stay, one that was taken away here stays away.
    let all = [("email", "ada@else.example"), ("phone", "+4915100000003")];
    save(&d, details(&d, ada.id).0, &all).await;
    store.edit(ada.id, now(), |f| f.values.push(phone("+4915100000004")));
    store.sync(&d);
    assert_eq!(details(&d, ada.id).1, ["+4915100000003", "+4915100000004", "ada@else.example"]);

    // Deleted here while it was changed there: gone. Deleted there: gone here, once.
    d.delete_contact(DeleteContact { id: ada.id }).await.unwrap();
    store.edit(ada.id, now(), |f| f.job = "X".into());
    store.sync(&d);
    assert!(!store.rows.contains_key(&ada.id));
    store.rows.remove(&new);
    store.deleted = vec![new, new, ada.id];
    store.sync(&d);
    let left = d.rows::<ContactRow>();
    assert_eq!((left.len(), &*left[0].source, store.rows.len()), (1, "phone", 0));
    // Others cannot be deleted or changed this way.
    d.contact_deleted_in_phone(left[0].id).unwrap();
    assert_eq!(d.take_contact(left[0].id, None, PhoneFields::default(), 0).unwrap(), None);
    assert_eq!(d.rows::<ContactRow>().len(), 1);
    refused(d.take_contact(Id::new(), None, PhoneFields { name: "B".into(), birthday: Some("in May".into()), ..Default::default() }, 0), "engage.invalid");

    // The account was removed from the phone and is there again: all of them come back, and nothing is deleted here.
    save(&d, contact(s.asha.id, "Bea"), &[]).await;
    store.rows.clear();
    store.sync(&d);
    assert_eq!(store.rows.len(), 1);
    s.net.set(Mode::Works);
    d.sync().await;
    assert_eq!(d.refused().unwrap(), []);
    let there = s.web(&s.asha, &[home], ListContacts { text: None, group: None, starred_only: false, after: None, count: 50 }).await.unwrap();
    assert_eq!(there.contacts.len(), 2);
    store.sync(&d);
    assert_eq!(store.rows.len(), 1);
}
async fn a_moment() {
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
}

/// Two phones of one user, and changes everywhere. In the end all four lists are the same.
#[tokio::test(flavor = "multi_thread")]
async fn two_phones() {
    for seed in crate::offline::rounds(6) {
        let s = start().await;
        let devices = [Device::new(&s, &s.asha).await, Device::new(&s, &s.asha).await];
        let mut stores = [Store::default(), Store::default()];
        let mut dice = Dice(seed * 31 + 7);
        for round in 0..6 {
            for n in 0..12 {
                let i = dice.roll(2);
                let (d, store) = (&devices[i], &mut stores[i]);
                let name = format!("{seed} {round} {n}");
                let known = dice.pick(&store.rows.keys().copied().collect::<Vec<_>>());
                match (dice.roll(8), known) {
                    (0 | 1, _) | (_, None) => drop(store.new.insert(Id::new(), PhoneFields { name, values: vec![phone(&format!("+49151{n:06}"))], ..Default::default() })),
                    (2..=4, Some(id)) => store.edit(id, now() - dice.roll(3) as i64 * 1000, |f| match n % 3 { 0 => f.job = name, 1 => f.name = name, _ => f.values = vec![phone(&format!("+49152{n:06}"))] }),
                    (5, Some(id)) => { store.rows.remove(&id); store.dirty.remove(&id); store.deleted.push(id) }
                    (_, Some(id)) => { let _ = d.workspace().edit(|tx| tx.edit::<ContactRow>(&id, |c| (c.company, c.edited_at) = (name, now())).map(drop)); }
                }
                if dice.roll(4) == 0 { store.sync(d) }
                if dice.roll(6) == 0 { d.sync().await }
            }
            for _ in 0..3 { for (d, store) in devices.iter().zip(&mut stores) { store.sync(d); d.sync().await; } }
            for (d, store) in devices.iter().zip(&mut stores) { store.sync(d) }
            for d in &devices {
                // The other phone deleted that contact, and this one is told.
                let there: Vec<_> = d.rows::<ContactRow>().iter().map(|c| c.id.to_string()).collect();
                for r in d.refused().unwrap() { assert!(!there.contains(&r.at.key[0]), "seed {seed}: {r:?}") }
            }
            assert_eq!(stores[0].rows, stores[1].rows, "seed {seed}, round {round}");
            assert_eq!(stores[0].rows.len(), devices[0].rows::<ContactRow>().len());
        }
        assert!(stores[0].rows.len() > 3);
    }
}
