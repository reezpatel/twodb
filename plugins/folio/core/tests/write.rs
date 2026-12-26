use folio_api::{Block as Name, BlockChange, BlockInfo, Page, Written};
use folio_core::{block::Links, not_found, order::between, write::*};
use serde_json::{Value, json};
use std::{cell::RefCell, collections::{BTreeMap, BTreeSet}};
use twodb_contract::{Id, Result, UserId};

type B = Id<Name>;
#[derive(Default)]
struct Rest {
    elsewhere: BTreeSet<B>,
    pages: BTreeSet<Id<Page>>,
    asked: RefCell<usize>,
}
impl Around for Rest {
    fn elsewhere(&self, id: B) -> Result<bool> {
        Ok(self.elsewhere.contains(&id))
    }
    fn known(&self, l: &Links) -> Result<()> {
        *self.asked.borrow_mut() += 1;
        if l.pages.is_subset(&self.pages) { Ok(()) } else { Err(not_found()) }
    }
}
struct P {
    on: Blocks,
    rest: Rest,
    version: i64,
}
impl P {
    fn new() -> P {
        P { on: Blocks::default(), rest: Rest::default(), version: 0 }
    }
    fn send(&mut self, changes: Vec<BlockChange>) -> Written {
        let stamp = Stamp { by: Id::derived("u", "a"), at: 5, version: self.version + 1 };
        let (w, steps) = group(&self.on, changes, stamp, &self.rest).unwrap();
        if !matches!(w, Written::Saved { .. }) { assert!(steps.is_empty(), "all or nothing"); }
        if !steps.is_empty() { self.version += 1; }
        self.on.apply(&steps);
        w
    }
    fn saved(&mut self, changes: Vec<BlockChange>) -> Vec<(B, i64)> {
        match self.send(changes) { Written::Saved { versions } => versions, w => panic!("{w:?}") }
    }
    fn conflict(&mut self, changes: Vec<BlockChange>) -> Vec<BlockInfo> {
        match self.send(changes) { Written::Conflict { now } => now, w => panic!("{w:?}") }
    }
    fn refused(&mut self, changes: Vec<BlockChange>) -> String {
        match self.send(changes) { Written::Refused { code, .. } => code, w => panic!("{w:?}") }
    }
    fn texts(&self) -> Vec<String> {
        self.on.sorted().into_iter().map(|b| b.content["text"][0]["text"].as_str().unwrap_or("").to_string()).collect()
    }
}
fn t(text: &str) -> Value {
    json!({ "text": [{ "text": text }] })
}
fn add(id: B, place: &str, text: &str) -> BlockChange {
    BlockChange::Add { block: BlockInfo { id, kind: "text".into(), depth: 0, place: place.into(), content: t(text), version: 77, edited_by: UserId::new() } }
}
fn edit(id: B, version: i64, text: &str) -> BlockChange {
    BlockChange::Edit { id, version, kind: "text".into(), depth: 0, content: t(text) }
}
fn mv(id: B, place: &str) -> BlockChange {
    BlockChange::Move { id, place: place.into() }
}
fn del(id: B, version: i64) -> BlockChange {
    BlockChange::Delete { id, version }
}

#[test]
fn a_lost_reply_does_no_harm() {
    let (mut p, a, b) = (P::new(), Id::new(), Id::new());
    let first = vec![add(a, "a0", "one"), add(b, "a1", "two")];
    let v = p.saved(first.clone());
    assert_eq!(v, [(a, 1), (b, 1)], "not the version of the request");
    assert_eq!((p.saved(first), p.version), (v, 1));
    let split = vec![edit(a, 1, "on"), add(Id::new(), "a0V", "e")];
    let v = p.saved(split.clone());
    assert_eq!((p.saved(split), p.version), (v, 2));
    p.saved(vec![del(b, 1)]);
    assert_eq!((p.saved(vec![del(b, 1)]), p.version), (vec![], 3));
    let to = vec![mv(a, "a5")];
    p.saved(to.clone());
    assert_eq!((p.saved(to), p.texts()), (vec![(a, 2)], vec!["e".into(), "on".into()]));
}
#[test]
fn somebody_was_faster() {
    let (mut p, a, b) = (P::new(), Id::new(), Id::new());
    p.saved(vec![add(a, "a0", "one"), add(b, "a1", "two")]);
    p.saved(vec![edit(a, 1, "asha")]);
    // The other half of the group is not saved either.
    let now = p.conflict(vec![edit(b, 1, "x"), edit(a, 1, "bob"), add(Id::new(), "a2", "y")]);
    assert_eq!(now.iter().map(|b| (b.version, b.content.clone())).collect::<Vec<_>>(), [(1, t("two")), (2, t("asha"))]);
    assert_eq!(p.texts(), ["asha", "two"]);
    assert_eq!(p.conflict(vec![del(a, 1)])[0].version, 2);
    p.saved(vec![del(a, 2)]);
    assert!(p.conflict(vec![edit(a, 2, "z")]).is_empty() && p.conflict(vec![mv(a, "a7")]).is_empty());
    // Another block with the same id.
    assert_eq!(p.conflict(vec![add(b, "a1", "other")]).len(), 1);
    // Both wrote the same.
    p.saved(vec![edit(b, 1, "same")]);
    assert_eq!(p.saved(vec![edit(b, 1, "same")]), [(b, 3 + 1)]);
}
/// An old edit never fits a block that was deleted and is there again.
#[test]
fn versions_only_grow() {
    let (mut p, a) = (P::new(), Id::new());
    p.saved(vec![add(a, "a0", "one")]);
    p.saved(vec![edit(a, 1, "two")]);
    p.saved(vec![del(a, 2)]);
    let v = p.saved(vec![add(a, "a0", "one")]);
    assert_eq!(v, [(a, 4)]);
    for old in 1..4 { p.conflict(vec![edit(a, old, "old")]); }
}
#[test]
fn moving_needs_no_version() {
    let (mut p, a, b) = (P::new(), Id::new(), Id::new());
    p.saved(vec![add(a, "a0", "one"), add(b, "a1", "two")]);
    p.saved(vec![mv(a, "a2")]);
    assert_eq!(p.saved(vec![edit(a, 1, "one!")]), [(a, 3)], "moving did not change its version");
    assert_eq!(p.texts(), ["two", "one!"]);
    let new = Id::new();
    let v = p.saved(vec![add(new, "a9", "new"), mv(new, "Zz"), edit(b, 1, "2"), mv(b, "a5")]);
    assert_eq!((v.len(), p.texts()), (2, vec!["new".into(), "one!".into(), "2".into()]));
    assert_eq!(p.refused(vec![mv(a, "no place")]), "folio.value");
}
#[test]
fn what_is_refused() {
    let (mut p, a, far) = (P::new(), Id::new(), Id::new());
    p.rest.elsewhere.insert(far);
    p.saved(vec![add(a, "a0", "one")]);
    assert_eq!(p.refused(vec![add(far, "a0", "x")]), "folio.not_found");
    assert_eq!(p.refused(vec![edit(a, 1, "x"), del(a, 1)]), "folio.block");
    assert_eq!(p.refused(vec![mv(a, "a1"), mv(a, "a2")]), "folio.block");
    assert_eq!(p.refused(vec![mv(a, "a1"), del(a, 1)]), "folio.block");
    let page = Id::<Page>::new();
    let link = |id| BlockChange::Edit { id, version: 1, kind: "text".into(), depth: 0, content: json!({ "text": [{ "page": page }] }) };
    assert_eq!(p.refused(vec![link(a)]), "folio.not_found");
    p.rest.pages.insert(page);
    p.saved(vec![link(a)]);
    // The page is gone for good. The text around the link can still be written and split.
    p.rest.pages.clear();
    let with = |text: &str| json!({ "text": [{ "page": page }, { "text": text }] });
    p.saved(vec![BlockChange::Edit { id: a, version: 2, kind: "text".into(), depth: 0, content: with("more") }]);
    p.saved(vec![BlockChange::Add { block: BlockInfo { id: Id::new(), kind: "quote".into(), depth: 1, place: "a3".into(), content: with(""), version: 0, edited_by: UserId::new() } }]);
}
#[test]
fn a_full_page() {
    let mut p = P::new();
    let ids: Vec<B> = (0..5000).map(|_| Id::new()).collect();
    p.saved(ids.iter().map(|i| add(*i, "a0", "x")).collect());
    assert_eq!(p.refused(vec![add(Id::new(), "a0", "x")]), "folio.limit");
    // One goes and one comes.
    p.saved(vec![del(ids[0], 1), add(Id::new(), "a0", "x")]);
    p.saved(vec![edit(ids[1], 1, "y")]);
    let mut p = P::new();
    let long = "x".repeat(99_000);
    let ids: Vec<B> = (0..50).map(|_| Id::new()).collect();
    for i in &ids { p.saved(vec![add(*i, "a0", &long)]); }
    assert_eq!(p.refused(vec![add(Id::new(), "a0", &long)]), "folio.limit");
    p.saved(vec![del(ids[0], 1)]);
    p.saved(vec![add(Id::new(), "a0", &long)]);
}
#[test]
fn as_it_was() {
    let (mut p, a, b, c, d) = (P::new(), Id::new(), Id::new(), Id::new(), Id::new());
    p.saved(vec![add(a, "a0", "a"), add(b, "a1", "b"), add(c, "a2", "c"), add(d, "a3", "d")]);
    let old: Vec<Block> = p.on.sorted().into_iter().cloned().collect();
    p.saved(vec![edit(a, 1, "A"), mv(b, "a9"), del(c, 1), del(d, 1), add(Id::new(), "a4", "new")]);
    let stamp = Stamp { by: UserId::new(), at: 9, version: 50 };
    // Meanwhile `d` was pasted into another page.
    let steps = restore(&p.on, old.clone(), &[d].into(), stamp);
    assert_eq!(steps.len(), 5);
    p.on.apply(&steps);
    assert_eq!(p.texts(), ["a", "b", "c", "d"]);
    assert_eq!(p.on.get(a).unwrap().version, 50);
    assert_eq!(p.on.get(b).unwrap().version, 1, "only moved");
    assert!(p.on.get(d).is_none() && p.on.get(c).is_some());
    p.on.apply(&restore(&p.on, old.clone(), &[d].into(), stamp));
    assert_eq!(p.on.len(), 4);
    let mut q: Blocks = old.clone().into_iter().collect();
    assert!(restore(&q, old, &BTreeSet::new(), stamp).is_empty());
    q.apply(&[Step::Remove(a)]);
    assert_eq!(q.text(), "b\nc\nd\n");
}

/// Two windows, each with what it knows of the page. Replies get lost, and then the same is sent again. What somebody was told is saved
/// must never disappear unless somebody who saw it changed it.
#[test]
fn two_people_and_a_bad_network() {
    let mut seed = 12345u64;
    let mut roll = move |n: usize| { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed % n as u64) as usize };
    for round in 0..300 {
        let mut p = P::new();
        let mut windows: [BTreeMap<B, (i64, String)>; 2] = Default::default();
        let mut model: BTreeMap<B, String> = BTreeMap::new();
        for step in 0..60 {
            let w = roll(2);
            let known: Vec<_> = windows[w].iter().map(|(i, v)| (*i, v.clone())).collect();
            let text = format!("{round}.{step}");
            let mut changes = vec![];
            for _ in 0..1 + roll(3) {
                let pick = (!known.is_empty()).then(|| known[roll(known.len())].clone()).filter(|k| !changes.iter().any(|c| matches!(c, BlockChange::Edit { id, .. } | BlockChange::Delete { id, .. } | BlockChange::Move { id, .. } if *id == k.0)));
                changes.push(match (pick, roll(4)) {
                    (Some((id, (v, _))), 0) => edit(id, v, &text),
                    (Some((id, (v, _))), 1) => del(id, v),
                    (Some((id, _)), 2) => mv(id, &format!("a{}", 1 + roll(9))),
                    _ => add(Id::new(), &format!("a{}", 1 + roll(9)), &text),
                });
            }
            let mut reply = p.send(changes.clone());
            let mut others = false;
            if roll(3) == 0 {
                // The reply is lost. Maybe the other one writes before it is sent again.
                if let (Written::Saved { .. }, 0) = (&reply, roll(2)) {
                    if let Some((id, v)) = p.on.sorted().first().map(|b| (b.id, b.version)) {
                        p.saved(vec![edit(id, v, &format!("{text}b"))]);
                        others = true;
                    }
                }
                let before = p.on.clone();
                let again = p.send(changes.clone());
                if !others { assert_eq!((format!("{again:?}"), p.on.text()), (format!("{reply:?}"), before.text())); }
                if others { assert_eq!(p.on.text().matches(&format!("{text}b")).count(), 1, "that of the other one stays"); }
                reply = again;
            }
            match reply {
                Written::Saved { versions } => {
                    let versions: BTreeMap<_, _> = versions.into_iter().collect();
                    for c in changes {
                        match c {
                            BlockChange::Add { block } => { windows[w].insert(block.id, (versions[&block.id], text.clone())); }
                            BlockChange::Edit { id, .. } => { windows[w].insert(id, (versions[&id], text.clone())); }
                            BlockChange::Delete { id, .. } => { windows[w].remove(&id); }
                            BlockChange::Move { .. } => {}
                        }
                    }
                }
                _ => windows[w] = p.on.sorted().into_iter().map(|b| (b.id, (b.version, b.content["text"][0]["text"].as_str().unwrap().into()))).collect(),
            }
            // A version always stands for one text.
            for (id, (v, seen)) in windows.iter().flatten() {
                if let Some(b) = p.on.get(*id).filter(|b| b.version == *v) { assert_eq!(b.content, t(seen)); }
            }
            model = p.on.sorted().into_iter().map(|b| (b.id, b.content.to_string())).collect();
            assert!(p.on.sorted().is_sorted_by_key(|b| (b.place.clone(), b.id)));
        }
        assert_eq!(model.len(), p.on.len());
    }
    assert!(between(None, None).is_some());
}

/// Only the kind or only the depth is different.
#[test]
fn small_changes_are_changes() {
    let (mut p, a) = (P::new(), Id::new());
    p.saved(vec![add(a, "a0", "one")]);
    let as_ = |version, kind: &str, depth| BlockChange::Edit { id: a, version, kind: kind.into(), depth, content: t("one") };
    assert_eq!(p.saved(vec![as_(1, "quote", 0)]), [(a, 2)]);
    assert_eq!(p.saved(vec![as_(2, "quote", 3)]), [(a, 3)]);
    let b = p.on.get(a).unwrap();
    assert_eq!((&*b.kind, b.depth), ("quote", 3));
    assert!(p.conflict(vec![as_(1, "quote", 1)]).len() == 1 && p.conflict(vec![as_(1, "text", 3)]).len() == 1);
}
/// A page that is over the limit, e.g. as that was higher once, can be made smaller.
#[test]
fn a_page_that_is_too_full() {
    let mut p = P::new();
    let block = |id, n: usize| Block { id, kind: "text".into(), depth: 0, place: "a0".into(), content: t(&"x".repeat(n)), version: 1, edited_by: UserId::new(), edited_at: 1 };
    let ids: Vec<B> = (0..5003).map(|_| Id::new()).collect();
    p.on = ids.iter().map(|i| block(*i, 1)).collect();
    p.saved(vec![del(ids[0], 1)]);
    p.saved(vec![edit(ids[1], 1, "y")]);
    p.saved(vec![del(ids[2], 1), add(Id::new(), "a0", "z")]);
    assert_eq!(p.refused(vec![add(Id::new(), "a0", "z")]), "folio.limit");
    p.on = ids[..60].iter().map(|i| block(*i, 99_000)).collect();
    p.saved(vec![edit(ids[1], 1, "short")]);
    assert_eq!(p.refused(vec![edit(ids[1], p.version, &"x".repeat(99_000))]), "folio.limit");
}
