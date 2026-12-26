//! Changes to the data of a diagram, by the keys of its parts.
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashSet};

/// What makes a part the same as one that is there: its `key` or `id`, else from where to where it goes, else its name.
fn identity(v: &Value) -> Option<String> {
    let all = v.as_object()?;
    let text = |k: &str| all.get(k).and_then(Value::as_str);
    if let Some(k) = text("key").or_else(|| text("id")) {
        return Some(k.into());
    }
    if let (Some(a), Some(b)) = (text("from"), text("to")) {
        return Some(format!("{a}->{b}"));
    }
    if let Some(k) = text("role").or_else(|| text("name")).or_else(|| text("when")) {
        return Some(k.into());
    }
    // `{"message": {"key": ..}}`
    let mut inner = all.values();
    match (inner.next(), inner.next()) {
        (Some(one), None) if one.is_object() => identity(one),
        _ => None,
    }
}
/// None if some part has none, or if two have the same.
fn identities(all: &[Value]) -> Option<Vec<String>> {
    let ids: Vec<String> = all.iter().map(identity).collect::<Option<_>>()?;
    let mut seen = HashSet::new();
    ids.iter().all(|i| seen.insert(i)).then_some(ids)
}

/// Adds and changes what is in `new`, and keeps everything else.
///
/// - A field with `null` is removed.
/// - In a list of parts, one that is there is changed, and a new one comes after the one sent before it, or at the end.
/// - Every other list is replaced, e.g. one of numbers.
pub fn merge(old: &mut Value, new: Value) {
    match (old, new) {
        (Value::Object(old), Value::Object(new)) => fields(old, new),
        (Value::Array(old), Value::Array(new)) => match (identities(old), identities(&new)) {
            (Some(mut ids), Some(sent)) if !ids.is_empty() => {
                let mut after = None;
                for (id, v) in sent.into_iter().zip(new) {
                    let at = match ids.iter().position(|i| *i == id) {
                        Some(at) => {
                            merge(&mut old[at], v);
                            at
                        }
                        None => {
                            let at = after.map_or(old.len(), |a: usize| a + 1);
                            old.insert(at, without_null(v));
                            ids.insert(at, id);
                            at
                        }
                    };
                    after = Some(at);
                }
            }
            _ => *old = new.into_iter().map(without_null).collect(),
        },
        (old, new) => *old = without_null(new),
    }
}
fn fields(old: &mut Map<String, Value>, new: Map<String, Value>) {
    for (k, v) in new {
        if v.is_null() {
            old.remove(&k);
        } else if let Some(o) = old.get_mut(&k) {
            merge(o, v);
        } else {
            old.insert(k, without_null(v));
        }
    }
}
/// Fields only. In a list `null` is a number that is not known.
fn without_null(v: Value) -> Value {
    match v {
        Value::Object(all) => Value::Object(all.into_iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k, without_null(v))).collect()),
        Value::Array(all) => all.into_iter().map(without_null).collect(),
        v => v,
    }
}

/// Removes the parts with these keys wherever they are, and the arrows from and to them. Gives back the keys that were not found.
pub fn remove(data: &mut Value, keys: &[String]) -> Vec<String> {
    let mut found = HashSet::new();
    take(data, keys, &mut found);
    keys.iter().filter(|k| !found.contains(*k)).cloned().collect()
}
fn take(v: &mut Value, keys: &[String], found: &mut HashSet<String>) {
    match v {
        Value::Array(all) => {
            all.retain(|v| match identity(v) {
                Some(id) if keys.contains(&id) => {
                    found.insert(id);
                    false
                }
                _ => !["from", "to"].iter().any(|f| v.get(f).and_then(Value::as_str).is_some_and(|k| keys.iter().any(|o| o == k))),
            });
            all.iter_mut().for_each(|v| take(v, keys, found));
        }
        Value::Object(all) => all.values_mut().for_each(|v| take(v, keys, found)),
        _ => {}
    }
}

/// The part with this key, wherever it is.
pub fn find<'a>(data: &'a Value, key: &str) -> Option<&'a Value> {
    match data {
        Value::Array(all) => all.iter().find(|v| identity(v).as_deref() == Some(key)).or_else(|| all.iter().find_map(|v| find(v, key))),
        Value::Object(all) => all.values().find_map(|v| find(v, key)),
        _ => None,
    }
}
/// What people call a part.
pub fn name(part: &Value) -> Option<String> {
    let all = part.as_object()?;
    if let Some(t) = ["name", "label", "text", "title", "action"].iter().find_map(|k| all.get(*k).and_then(Value::as_str)).filter(|t| !t.trim().is_empty()) {
        return Some(t.trim().into());
    }
    let mut inner = all.values();
    match (inner.next(), inner.next()) {
        (Some(one), None) => name(one),
        _ => None,
    }
}
/// Key and name of every part, in their order.
pub fn all(data: &Value) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vec![];
    fn walk(v: &Value, out: &mut Vec<(String, String)>) {
        match v {
            Value::Array(all) => {
                for v in all {
                    if let Some(k) = identity(v)
                        && !out.iter().any(|o| o.0 == k)
                    {
                        let n = name(v).unwrap_or_else(|| k.clone());
                        out.push((k, n));
                    }
                    walk(v, out);
                }
            }
            Value::Object(all) => all.values().for_each(|v| walk(v, out)),
            _ => {}
        }
    }
    walk(data, &mut out);
    out
}

/// How many parts are new, different and gone.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Counts {
    pub added: usize,
    pub changed: usize,
    pub removed: usize,
}
pub fn compare(old: &Value, new: &Value) -> Counts {
    let (mut a, mut b) = (BTreeMap::new(), BTreeMap::new());
    parts(old, "", &mut a);
    parts(new, "", &mut b);
    Counts {
        added: b.keys().filter(|k| !a.contains_key(*k)).count(),
        changed: b.iter().filter(|(k, v)| a.get(*k).is_some_and(|o| o != *v)).count(),
        removed: a.keys().filter(|k| !b.contains_key(*k)).count(),
    }
}
/// Each part without those inside of it, so a change counts once.
fn parts(v: &Value, list: &str, out: &mut BTreeMap<(String, String), Value>) -> Value {
    match v {
        Value::Array(all) if identities(all).is_some() => {
            for v in all {
                let own = parts(v, list, out);
                out.insert((list.into(), identity(v).unwrap_or_default()), own);
            }
            Value::Null
        }
        Value::Object(all) => all.iter().map(|(k, v)| (k.clone(), parts(v, k, out))).collect::<Map<_, _>>().into(),
        v => v.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{TYPES, draw};
    use serde_json::json;

    fn merged(mut old: Value, new: Value) -> Value {
        merge(&mut old, new);
        old
    }

    #[test]
    fn parts_are_changed_by_their_keys() {
        let old = json!({ "nodes": [{ "key": "a", "name": "A", "detail": "x" }, { "key": "b", "name": "B" }], "arrows": [{ "from": "a", "to": "b", "label": "old" }], "values": [1, 2] });
        let new = json!({ "nodes": [{ "key": "a", "name": "A2", "detail": null }, { "key": "c", "name": "C", "detail": null }], "arrows": [{ "from": "a", "to": "b", "label": "new" }, { "from": "a", "to": "c" }], "values": [3, null] });
        assert_eq!(merged(old.clone(), new.clone()), json!({
            "nodes": [{ "key": "a", "name": "A2" }, { "key": "c", "name": "C" }, { "key": "b", "name": "B" }],
            "arrows": [{ "from": "a", "to": "b", "label": "new" }, { "from": "a", "to": "c" }], "values": [3, null]
        }));
        assert_eq!(compare(&old, &merged(old.clone(), new)), Counts { added: 2, changed: 2, removed: 0 });
        // The first one that is sent is new: it goes to the end.
        assert_eq!(merged(json!([{ "key": "a" }]), json!([{ "key": "b" }])), json!([{ "key": "a" }, { "key": "b" }]));
        // The steps of a sequence have their key one level deeper.
        let steps = json!([{ "message": { "key": "m", "text": "hi" } }]);
        assert_eq!(merged(steps, json!([{ "message": { "key": "m", "text": "ho" } }])), json!([{ "message": { "key": "m", "text": "ho" } }]));
        // Without keys, or with one twice, nobody knows which is meant.
        assert_eq!(merged(json!([{ "x": 1 }, { "x": 2 }]), json!([{ "x": 3 }])), json!([{ "x": 3 }]));
        assert_eq!(merged(json!([{ "name": "a" }, { "name": "a" }]), json!([{ "name": "a", "x": 1 }])), json!([{ "name": "a", "x": 1 }]));
    }

    #[test]
    fn removing_takes_the_arrows_along() {
        let mut v = json!({ "groups": [{ "key": "g", "nodes": [{ "key": "a" }, { "key": "b" }] }], "arrows": [{ "from": "a", "to": "b" }, { "from": "b", "to": "c" }, { "key": "k", "from": "c", "to": "d" }] });
        assert_eq!(remove(&mut v, &["a".into(), "k".into(), "zz".into()]), ["zz"]);
        assert_eq!(v, json!({ "groups": [{ "key": "g", "nodes": [{ "key": "b" }] }], "arrows": [{ "from": "b", "to": "c" }] }));
        assert!(remove(&mut v, &["b->c".into()]).is_empty());
        assert_eq!(v["arrows"], json!([]));
    }

    #[test]
    fn parts_have_names() {
        let v = json!({ "steps": [{ "message": { "key": "m", "text": "Pays" } }], "arrows": [{ "from": "a", "to": "b" }, { "from": "b", "to": "c", "label": "HTTPS" }] });
        let mut names: Vec<_> = all(&v).into_iter().map(|(k, n)| format!("{k}={n}")).collect();
        // Lists of one object come in the order that serde_json keeps, which depends on the build.
        names.sort();
        assert_eq!(names, ["a->b=a->b", "b->c=HTTPS", "m=Pays"]);
        assert_eq!(find(&v, "b->c").unwrap()["label"], json!("HTTPS"));
        assert!(find(&v, "x").is_none());
    }

    /// Sending all of it again must change nothing, for every type.
    #[test]
    fn the_same_again_changes_nothing() {
        for t in TYPES {
            let v: Value = serde_json::from_str(t.example).unwrap();
            let again = merged(v.clone(), v.clone());
            assert_eq!((&again, compare(&v, &again)), (&v, Counts::default()), "{}", t.key());
            assert!(draw(t.id, &again).is_ok(), "{}", t.key());
        }
    }
}

