//! A surface of Glance. See the README for what is the same as in A2UI.
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashMap};

pub const ROOT: &str = "root";
const MOST_COMPONENTS: usize = 400;
const DEEPEST: usize = 20;
/// Counted as often as they are used.
const MOST_DRAWN: usize = 2000;
/// Of all components together, and of the data, in bytes.
pub const LARGEST: usize = 256 * 1024;

/// What a property can be. All but those with `Fixed..` can also be `{"@path": ".."}`.
#[derive(Clone, Copy, PartialEq)]
enum Is {
    Text,
    Number,
    Bool,
    /// Any data, e.g. the rows of a table.
    Data,
    FixedNumber,
    FixedOneOf(&'static [&'static str]),
    /// The id of another component.
    FixedChild,
    /// Ids of others, or `{"path": "/list", "componentId": ".."}`: one for each entry.
    FixedChildren,
    /// `{"@path": ".."}`, where what the user enters goes.
    FixedPlace,
    /// `{"event": {"name": "..", "context": {..}}}`.
    FixedAction,
    /// `[{"key": "..", "label": ".."}]`.
    FixedColumns,
    /// `[{"title": "..", "child": ".."}]`.
    FixedTabs,
    /// `[{"value": "..", "label": ".."}]`.
    Options,
}
use Is::*;

struct Kind {
    name: &'static str,
    about: &'static str,
    /// Name, whether it is needed, what it is.
    has: &'static [(&'static str, bool, Is)],
}
const TONES: Is = FixedOneOf(&["neutral", "info", "success", "warning", "danger"]);
const GAP: Is = FixedOneOf(&["sm", "md", "lg"]);

/// All components that there are. `webapp/membrain-ui/src/glance` draws them.
const CATALOG: &[Kind] = &[
    Kind { name: "Column", about: "Its children below each other", has: &[("children", true, FixedChildren), ("gap", false, GAP)] },
    Kind { name: "Row", about: "Its children beside each other. They wrap on a phone", has: &[("children", true, FixedChildren), ("gap", false, GAP), ("justify", false, FixedOneOf(&["start", "between", "end"]))] },
    Kind { name: "Grid", about: "Columns of the same width, fewer on a phone", has: &[("children", true, FixedChildren), ("columns", false, FixedNumber)] },
    Kind { name: "Card", about: "A box around one child", has: &[("child", true, FixedChild), ("title", false, Text), ("description", false, Text)] },
    Kind { name: "Tabs", about: "One of several children at a time", has: &[("tabs", true, FixedTabs)] },
    Kind { name: "Divider", about: "A line", has: &[] },
    Kind { name: "Text", about: "`variant`: `title`, `heading`, `body` (Markdown), `muted`", has: &[("text", true, Text), ("variant", false, FixedOneOf(&["title", "heading", "body", "muted"]))] },
    Kind { name: "Badge", about: "A word in a small box", has: &[("text", true, Text), ("tone", false, TONES)] },
    Kind { name: "Figure", about: "A large number with a label", has: &[("label", true, Text), ("value", true, Text), ("note", false, Text)] },
    Kind { name: "KeyValue", about: "`items`: object, or list of `{\"label\", \"value\"}`", has: &[("items", true, Data)] },
    Kind { name: "Table", about: "`rows`: list of objects. `key` is the field of a row", has: &[("columns", true, FixedColumns), ("rows", true, Data), ("empty", false, Text)] },
    Kind { name: "List", about: "One row for each entry, with lines between them. Best with `{\"path\", \"componentId\"}`", has: &[("children", true, FixedChildren), ("empty", false, Text)] },
    Kind { name: "Chart", about: "Bars. `items`: list of `{\"label\", \"value\"}`", has: &[("items", true, Data), ("label", true, Text)] },
    Kind { name: "Progress", about: "`value` of `max` (100 if not given)", has: &[("value", true, Number), ("max", false, Number), ("label", true, Text)] },
    Kind { name: "Alert", about: "A note that stands out", has: &[("text", true, Text), ("title", false, Text), ("tone", false, TONES)] },
    Kind { name: "Link", about: "Opens an address in the browser", has: &[("text", true, Text), ("address", true, Text)] },
    Kind { name: "TextField", about: "`rows` above 1 for a long text", has: &[("label", true, Text), ("value", true, FixedPlace), ("hint", false, Text), ("rows", false, FixedNumber)] },
    Kind { name: "NumberField", about: "", has: &[("label", true, Text), ("value", true, FixedPlace), ("hint", false, Text), ("min", false, FixedNumber), ("max", false, FixedNumber)] },
    Kind { name: "DateField", about: "Like `2026-12-31`, or `2026-12-31T18:00` with `time`", has: &[("label", true, Text), ("value", true, FixedPlace), ("hint", false, Text), ("time", false, Bool)] },
    Kind { name: "CheckBox", about: "With an `action`, it is sent at each change", has: &[("label", true, Text), ("value", true, FixedPlace), ("action", false, FixedAction)] },
    Kind { name: "Choice", about: "One of several, or a list of them with `multiple`", has: &[("label", true, Text), ("value", true, FixedPlace), ("options", true, Options), ("multiple", false, Bool), ("hint", false, Text), ("action", false, FixedAction)] },
    Kind { name: "Button", about: "", has: &[("text", true, Text), ("action", true, FixedAction), ("variant", false, FixedOneOf(&["primary", "secondary", "outline", "danger"])), ("disabled", false, Bool)] },
];
fn kind(name: &str) -> Option<&'static Kind> {
    CATALOG.iter().find(|k| k.name == name)
}

/// For the instructions of an agent.
pub fn guide() -> String {
    let mut out = String::from(
        "A surface is a flat list of components `{\"id\": \"..\", \"component\": \"Text\", ..}`. The one with the id `root` is the outermost; others are named by their id in `child` or `children`. \
         Every value marked with ~ can also be `{\"@path\": \"/x/y\"}`, which takes it from the data of the surface. In `children`, `{\"path\": \"/list\", \"componentId\": \"row\"}` draws the component \
         `row` once for each entry of a list; inside of it, a path without `/` at the start is one of the entry, e.g. `{\"@path\": \"title\"}`. Fields write what the user enters to their path, only on the \
         screen; put these paths in the `context` of a button to get them. `action`: `{\"event\": {\"name\": \"save\", \"context\": {\"id\": {\"@path\": \"id\"}}}}`. Put what changes in the data, so that an update is small.\n\nComponents (* needed):\n",
    );
    for k in CATALOG {
        let has: Vec<String> = k.has.iter().map(|(name, needed, is)| format!("{name}{}{}", if *needed { "*" } else { "" }, how(*is))).collect();
        out += &format!("- {}: {}{}{}\n", k.name, has.join(", "), if k.about.is_empty() || has.is_empty() { "" } else { ". " }, k.about);
    }
    out
}
fn how(is: Is) -> String {
    match is {
        Text | Number | Bool | Data => "~".into(),
        FixedOneOf(all) => format!(" ({})", all.join("|")),
        FixedNumber => " (number)".into(),
        FixedPlace => " ({\"@path\"})".into(),
        FixedColumns => " ([{\"key\",\"label\"}])".into(),
        FixedTabs => " ([{\"title\",\"child\"}])".into(),
        Options => " ([{\"value\",\"label\"}])~".into(),
        FixedChild | FixedChildren | FixedAction => String::new(),
    }
}

/// What a control does without the agent. The values for `input` are fixed, `{"@path": "/x"}` from the saved data, or `{"@context": "id"}` from what the
/// control sends.
#[derive(Debug, Clone, PartialEq, Default, serde::Serialize, serde::Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct Bound {
    pub name: String,
    pub tool: String,
    pub input: Value,
    /// Where its result goes in the data.
    pub result: Option<String>,
    pub spaces: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Default, serde::Serialize, serde::Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct Surface {
    /// By their ids.
    pub components: BTreeMap<String, Value>,
    pub data: Value,
    pub actions: Vec<Bound>,
}
/// A list of components, new or instead of those with the same ids; values at paths of the data; and bound actions, which replace all old ones.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Update {
    pub components: Vec<Value>,
    pub remove: Vec<String>,
    pub data: Vec<(String, Value)>,
    pub actions: Option<Vec<Bound>>,
}

impl Surface {
    /// All of it, or an error that helps the agent.
    pub fn update(&mut self, u: Update) -> Result<(), String> {
        let mut new = self.clone();
        for id in &u.remove {
            new.components.remove(id);
        }
        for c in u.components {
            let id = c["id"].as_str().filter(|i| is_id(i)).ok_or("Each component needs an `id` of letters, digits and `_`.")?.to_owned();
            new.components.insert(id, c);
        }
        for (path, v) in u.data {
            set(&mut new.data, &path, v)?;
        }
        if let Some(a) = u.actions {
            new.actions = a;
        }
        new.check()?;
        *self = new;
        Ok(())
    }
    /// The components as a list, `root` first.
    pub fn list(&self) -> Value {
        let mut all: Vec<&Value> = self.components.values().collect();
        all.sort_by_key(|c| c["id"] != ROOT);
        json!(all)
    }
    pub fn check(&self) -> Result<(), String> {
        if self.components.len() > MOST_COMPONENTS {
            return Err(format!("A surface can have {MOST_COMPONENTS} components. Use `{{\"path\", \"componentId\"}}` for lists, or a table."));
        }
        let size = |v: &Value| v.to_string().len();
        if self.components.values().map(size).sum::<usize>() > LARGEST || size(&self.data) > LARGEST {
            return Err("The surface is too large. Show less, and offer the rest as another surface.".into());
        }
        if !self.data.is_object() {
            return Err("The data must be an object.".into());
        }
        for c in self.components.values() {
            let id = c["id"].as_str().unwrap_or_default();
            check_one(c).map_err(|e| format!("Component `{id}`: {e}"))?;
        }
        self.walk(ROOT, &mut vec![], &mut HashMap::new())?;
        if self.drawn(ROOT, &mut HashMap::new()) > MOST_DRAWN {
            return Err("The same components are used too often. Use `{\"path\", \"componentId\"}` for lists.".into());
        }
        for a in &self.actions {
            if !self.events().any(|e| e == a.name) {
                return Err(format!("The action `{}` belongs to no control.", a.name));
            }
            if let Some(r) = &a.result {
                pointer(r)?;
            }
            check_input(&a.input)?;
        }
        let mut names: Vec<_> = self.actions.iter().map(|a| &a.name).collect();
        names.sort();
        if names.windows(2).any(|w| w[0] == w[1]) {
            return Err("An action has two tools. Give the controls different names.".into());
        }
        Ok(())
    }
    /// Names of what the controls send.
    pub fn events(&self) -> impl Iterator<Item = &str> {
        self.components.values().filter_map(|c| c["action"]["event"]["name"].as_str())
    }
    fn walk<'a>(&'a self, id: &'a str, above: &mut Vec<&'a str>, seen: &mut HashMap<&'a str, usize>) -> Result<(), String> {
        let c = self.components.get(id).ok_or_else(|| match above.last() {
            None => "One component must have the id `root`.".to_owned(),
            Some(p) => format!("`{p}` names the component `{id}`, which does not exist."),
        })?;
        if above.contains(&id) {
            return Err(format!("`{id}` contains itself."));
        }
        if above.len() >= DEEPEST {
            return Err(format!("Components can be {DEEPEST} levels deep."));
        }
        // One that is used in many places is only looked at again if it is deeper there.
        if seen.get(id).is_some_and(|d| *d >= above.len()) {
            return Ok(());
        }
        seen.insert(id, above.len());
        above.push(id);
        for child in children(c) {
            self.walk(child, above, seen)?;
        }
        above.pop();
        Ok(())
    }

    fn drawn<'a>(&'a self, id: &'a str, known: &mut HashMap<&'a str, usize>) -> usize {
        if let Some(n) = known.get(id) {
            return *n;
        }
        let below = self.components.get(id).map_or(vec![], children);
        let n = below.into_iter().fold(1usize, |n, c| n.saturating_add(self.drawn(c, known)));
        known.insert(id, n);
        n
    }

    /// The input for the tool of an action: what was saved, with the values of `context`.
    pub fn input(&self, a: &Bound, context: &Value) -> Result<Value, String> {
        fill(&a.input, &self.data, context)
    }
}
fn is_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 60 && !id.starts_with(|c: char| c.is_ascii_digit()) && id.chars().all(|c| c.is_alphanumeric() || c == '_')
}
/// Ids of the components that this one contains.
fn children(c: &Value) -> Vec<&str> {
    let mut all: Vec<&str> = c["child"].as_str().into_iter().collect();
    match &c["children"] {
        Value::Array(a) => all.extend(a.iter().filter_map(Value::as_str)),
        Value::Object(o) => all.extend(o.get("componentId").and_then(Value::as_str)),
        _ => {}
    }
    all.extend(c["tabs"].as_array().into_iter().flatten().filter_map(|t| t["child"].as_str()));
    all
}

fn check_one(c: &Value) -> Result<(), String> {
    let name = c["component"].as_str().ok_or("`component` is missing.")?;
    let k = kind(name).ok_or_else(|| format!("There is no `{name}`. There are: {}.", CATALOG.iter().map(|k| k.name).collect::<Vec<_>>().join(", ")))?;
    let all = c.as_object().ok_or("It must be an object.")?;
    for key in all.keys().filter(|k| !matches!(&***k, "id" | "component")) {
        if !k.has.iter().any(|h| h.0 == key) {
            let known: Vec<_> = k.has.iter().map(|h| h.0).collect();
            return Err(format!("`{name}` has no `{key}`, only: {}.", known.join(", ")));
        }
    }
    for (key, needed, is) in k.has {
        match all.get(*key) {
            None if *needed => return Err(format!("`{key}` is missing.")),
            None => {}
            Some(v) => check_value(v, *is).map_err(|e| format!("`{key}`: {e}"))?,
        }
    }
    Ok(())
}
fn path_of(v: &Value) -> Option<&str> {
    let o = v.as_object().filter(|o| o.len() == 1)?;
    o.get("@path")?.as_str()
}
fn check_value(v: &Value, is: Is) -> Result<(), String> {
    let need = |ok: bool, what: &str| if ok { Ok(()) } else { Err(format!("must be {what}.")) };
    let list = |fields: [&str; 2]| {
        let all = v.as_array().filter(|a| !a.is_empty()).ok_or("must be a list.")?;
        let good = all.iter().all(|x| fields.iter().all(|f| x[*f].is_string()));
        need(good, &format!("a list of objects with `{}` and `{}`", fields[0], fields[1]))
    };
    if let Some(p) = path_of(v) {
        return if matches!(is, Text | Number | Bool | Data | Options | FixedPlace) { check_path(p) } else { Err("must be a fixed value.".into()) };
    }
    match is {
        Text => need(v.is_string() || v.is_number(), "a text or {\"@path\": \"/..\"}"),
        Number => need(v.is_number(), "a number or {\"@path\": \"/..\"}"),
        FixedNumber => need(v.is_number(), "a number"),
        Bool => need(v.is_boolean(), "true, false or {\"@path\": \"/..\"}"),
        Data => need(v.is_array() || v.is_object(), "data or {\"@path\": \"/..\"}"),
        FixedOneOf(all) => need(v.as_str().is_some_and(|s| all.contains(&s)), &format!("one of {}", all.join(", "))),
        FixedChild => need(v.is_string(), "the id of a component"),
        FixedChildren => match v {
            Value::Array(a) => need(a.iter().all(Value::is_string), "a list of ids"),
            Value::Object(o) => {
                let path = o.get("path").and_then(Value::as_str).ok_or("needs `path`.")?;
                need(o.get("componentId").is_some_and(Value::is_string), "{\"path\", \"componentId\"}")?;
                check_path(path)
            }
            _ => Err("must be a list of ids, or {\"path\", \"componentId\"}.".into()),
        },
        FixedPlace => Err("must be {\"@path\": \"/..\"}.".into()),
        FixedAction => {
            let e = &v["event"];
            need(e["name"].as_str().is_some_and(|n| !n.is_empty() && n.len() <= 60), "{\"event\": {\"name\": \"..\"}}")?;
            match &e["context"] {
                Value::Null => Ok(()),
                Value::Object(o) => o.values().filter_map(path_of).try_for_each(check_path),
                _ => Err("`context` must be an object.".into()),
            }
        }
        FixedColumns => list(["key", "label"]),
        FixedTabs => list(["title", "child"]),
        Options => list(["value", "label"]),
    }
}
fn check_path(p: &str) -> Result<(), String> {
    if p.len() > 500 { Err("The path is too long.".into()) } else { Ok(()) }
}
fn check_input(v: &Value) -> Result<(), String> {
    match v {
        Value::Object(o) if o.len() == 1 && o.contains_key("@path") => pointer(o["@path"].as_str().unwrap_or_default()).map(drop),
        Value::Object(o) => o.values().try_for_each(check_input),
        Value::Array(a) => a.iter().try_for_each(check_input),
        _ => Ok(()),
    }
}
fn fill(v: &Value, data: &Value, context: &Value) -> Result<Value, String> {
    Ok(match v {
        Value::Object(o) if o.len() == 1 && o.contains_key("@path") => {
            let p = o["@path"].as_str().unwrap_or_default();
            get(data, p).cloned().ok_or_else(|| format!("The surface has no value at `{p}`."))?
        }
        Value::Object(o) if o.len() == 1 && o.contains_key("@context") => {
            let k = o["@context"].as_str().unwrap_or_default();
            context.get(k).cloned().ok_or_else(|| format!("The control did not send `{k}`."))?
        }
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| Ok((k.clone(), fill(v, data, context)?))).collect::<Result<Map<_, _>, String>>()?),
        Value::Array(a) => Value::Array(a.iter().map(|v| fill(v, data, context)).collect::<Result<_, String>>()?),
        v => v.clone(),
    })
}

/// The parts of `/a/b`. `/` alone is everything.
fn pointer(p: &str) -> Result<Vec<String>, String> {
    let rest = p.strip_prefix('/').ok_or_else(|| format!("The path `{p}` must begin with `/`."))?;
    check_path(p)?;
    Ok(rest.split('/').filter(|s| !s.is_empty()).map(|s| s.replace("~1", "/").replace("~0", "~")).collect())
}
pub fn get<'a>(data: &'a Value, path: &str) -> Option<&'a Value> {
    pointer(path).ok()?.iter().try_fold(data, |v, k| match v {
        Value::Object(o) => o.get(k),
        Value::Array(a) => a.get(k.parse::<usize>().ok()?),
        _ => None,
    })
}
/// Null removes a key. What is missing on the way is made.
pub fn set(data: &mut Value, path: &str, new: Value) -> Result<(), String> {
    let parts = pointer(path)?;
    let Some((last, way)) = parts.split_last() else {
        *data = new;
        return Ok(());
    };
    let mut at = data;
    for k in way {
        at = step(at, k, path)?;
    }
    match at {
        Value::Array(a) => match last.parse::<usize>() {
            Ok(i) if i < a.len() && new.is_null() => drop(a.remove(i)),
            Ok(i) if i < a.len() => a[i] = new,
            Ok(i) if i == a.len() && !new.is_null() => a.push(new),
            _ if last == "-" && !new.is_null() => a.push(new),
            _ => return Err(format!("The list has no place `{path}`.")),
        },
        Value::Object(o) if new.is_null() => drop(o.remove(last)),
        Value::Object(o) => drop(o.insert(last.clone(), new)),
        _ if new.is_null() => {}
        Value::Null => *at = json!({ last.as_str(): new }),
        _ => return Err(format!("`{path}` goes through a value that is no object.")),
    }
    Ok(())
}
fn step<'a>(at: &'a mut Value, key: &str, path: &str) -> Result<&'a mut Value, String> {
    if at.is_null() {
        *at = json!({});
    }
    match at {
        Value::Object(o) => Ok(o.entry(key).or_insert(Value::Null)),
        Value::Array(a) => key.parse::<usize>().ok().and_then(|i| a.get_mut(i)).ok_or_else(|| format!("The list has no place for `{path}`.")),
        _ => Err(format!("`{path}` goes through a value that is no object.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn surface() -> Surface {
        let mut s = Surface { data: json!({}), ..Surface::default() };
        s.update(Update {
            components: vec![
                json!({ "id": "root", "component": "Column", "children": ["title", "all", "save"] }),
                json!({ "id": "title", "component": "Text", "text": { "@path": "/title" }, "variant": "title" }),
                json!({ "id": "all", "component": "List", "children": { "path": "/tickets", "componentId": "one" } }),
                json!({ "id": "one", "component": "CheckBox", "label": { "@path": "name" }, "value": { "@path": "done" }, "action": { "event": { "name": "close", "context": { "id": { "@path": "id" } } } } }),
                json!({ "id": "save", "component": "Button", "text": "Reload", "action": { "event": { "name": "reload" } } }),
            ],
            data: vec![("/".into(), json!({ "title": "Launch", "board": 7, "tickets": [{ "id": "t1", "name": "Price", "done": false }] }))],
            actions: Some(vec![Bound { name: "close".into(), tool: "tacktick.ticket.close".into(), input: json!({ "id": { "@context": "id" }, "board": { "@path": "/board" }, "tags": ["x"] }), ..Bound::default() }]),
            ..Update::default()
        })
        .unwrap();
        s
    }
    fn wrong(u: Update) -> String {
        let mut s = surface();
        let before = s.clone();
        let e = s.update(u).unwrap_err();
        assert_eq!(s, before, "nothing of it may be kept");
        e
    }
    fn part(v: Value) -> Update {
        Update { components: vec![v], ..Update::default() }
    }

    #[test]
    fn a_good_one() {
        let mut s = surface();
        assert_eq!(s.list()[0]["id"], "root");
        assert_eq!(s.input(&s.actions[0], &json!({ "id": "t1", "more": 1 })).unwrap(), json!({ "id": "t1", "board": 7, "tags": ["x"] }));
        assert_eq!(s.input(&s.actions[0], &json!({})).unwrap_err(), "The control did not send `id`.");
        s.update(Update { data: vec![("/tickets/0/done".into(), json!(true)), ("/tickets/-".into(), json!({ "id": "t2" })), ("/title".into(), Value::Null)], ..Update::default() }).unwrap();
        assert_eq!(s.data, json!({ "board": 7, "tickets": [{ "id": "t1", "name": "Price", "done": true }, { "id": "t2" }] }));
    }
    #[test]
    fn wrong_ones() {
        let has = |e: String, text: &str| assert!(e.contains(text), "{e}");
        has(wrong(part(json!({ "id": "title", "component": "Html", "text": "<b>" }))), "There is no `Html`");
        has(wrong(part(json!({ "id": "title", "component": "Text", "text": "x", "style": "color: red" }))), "has no `style`");
        has(wrong(part(json!({ "id": "title", "component": "Text" }))), "`text` is missing");
        has(wrong(part(json!({ "id": "title", "component": "Text", "text": { "@call": "openUrl" } }))), "must be a text");
        has(wrong(part(json!({ "id": "title", "component": "Card", "child": "root" }))), "contains itself");
        has(wrong(part(json!({ "id": "title", "component": "Card", "child": "nothing" }))), "does not exist");
        has(wrong(part(json!({ "id": "1x", "component": "Divider" }))), "needs an `id`");
        has(wrong(part(json!({ "id": "f", "component": "TextField", "label": "x", "value": "fixed" }))), "must be {\"@path\"");
        has(wrong(Update { remove: vec!["root".into()], ..Update::default() }), "`root`");
        has(wrong(Update { data: vec![("/title/x/y".into(), json!(1))], ..Update::default() }), "no object");
        has(wrong(Update { data: vec![("/".into(), json!([1]))], ..Update::default() }), "must be an object");
        has(wrong(Update { data: vec![("/big".into(), json!("x".repeat(LARGEST)))], ..Update::default() }), "too large");
        has(wrong(Update { actions: Some(vec![Bound { name: "other".into(), ..Bound::default() }]), ..Update::default() }), "belongs to no control");
        let many = (0..MOST_COMPONENTS).map(|i| json!({ "id": format!("c{i}"), "component": "Divider" })).collect();
        has(wrong(Update { components: many, ..Update::default() }), "400 components");
        let deep = (0..DEEPEST + 1).map(|i| json!({ "id": if i == 0 { "root".into() } else { format!("d{i}") }, "component": "Card", "child": if i == DEEPEST { "title".into() } else { format!("d{}", i + 1) } })).collect();
        has(wrong(Update { components: deep, actions: Some(vec![]), ..Update::default() }), "levels deep");
    }
    /// A component that is used in many places must not make the work explode.
    #[test]
    fn many_uses() {
        let all = (0..18).map(|i| json!({ "id": if i == 0 { "root".into() } else { format!("d{i}") }, "component": "Column", "children": if i == 17 { vec![] } else { vec![format!("d{}", i + 1); 20] } })).collect();
        let t = std::time::Instant::now();
        let mut s = Surface { data: json!({}), ..Surface::default() };
        assert!(s.update(Update { components: all, ..Update::default() }).unwrap_err().contains("too often"));
        assert!(t.elapsed().as_secs() < 2);
    }
    #[test]
    fn the_guide_names_all() {
        let g = guide();
        assert!(CATALOG.iter().all(|k| g.contains(&format!("- {}:", k.name))) && g.len() < 6000, "{}", g.len());
    }
}
