use kinetic_api::*;
use kinetic_core::{check::{Known, check}, flow::{Have, came_from, next}, shape, times};
use serde_json::{Value, json};
use std::collections::HashMap;

fn graph(v: Value) -> Graph {
    serde_json::from_value(v).unwrap()
}
fn step(id: &str, inside: Option<&str>, does: Value) -> Value {
    json!({ "id": id, "name": id, "inside": inside, "x": 0.0, "y": 0.0, "does": does, "time_limit": null, "tries": 0, "if_failed": "stop" })
}
fn set(id: &str) -> Value {
    step(id, None, json!({ "kind": "set", "values": {} }))
}
fn line(from: &str, way: Option<&str>, to: &str) -> Value {
    json!({ "from": from, "way": way, "to": to })
}
fn start() -> Value {
    json!({ "id": "t", "x": 0.0, "y": 0.0, "on": { "kind": "call", "input": null } })
}
struct All;
impl Known for All {
    fn event(&self, name: &str) -> bool {
        name == "tacktick.ticket_created"
    }
    fn action(&self, name: &str) -> Option<Vec<String>> {
        (name == "tacktick.ticket.create").then(|| vec!["title".into()])
    }
}

#[test]
fn ways_and_joining() {
    let g = graph(json!({ "triggers": [start()], "notes": [],
        "steps": [step("if", None, json!({ "kind": "if", "test": "true" })), set("a"), set("b"), set("after_a"), set("join"), set("alone")],
        "lines": [line("t", None, "if"), line("if", Some("true"), "a"), line("if", Some("false"), "b"), line("a", None, "after_a"), line("after_a", None, "join"), line("b", None, "join")] }));
    let mut have = HashMap::new();
    let go = |have: &HashMap<_, _>| {
        let n = next(&g, None, "t", have);
        (n.ready.join(" "), n.skip.join(" "), n.complete)
    };
    // No line leads to `alone`, so it never runs.
    assert_eq!(go(&have), ("if".into(), "alone".into(), false));
    have.insert("alone".into(), Have::Skipped);
    have.insert("if".to_string(), Have::Open);
    assert_eq!(go(&have).0, "");
    have.insert("if".to_string(), Have::Left(Some("false".into())));
    assert_eq!(go(&have), ("b".into(), "a after_a".into(), false));
    for s in ["a", "after_a"] {
        have.insert(s.into(), Have::Skipped);
    }
    have.insert("b".into(), Have::Open);
    assert_eq!(go(&have).0, "");
    have.insert("b".into(), Have::Left(None));
    assert_eq!(go(&have).0, "join");
    assert_eq!(came_from(&g, "join", "t", &have), ["b"]);
    have.insert("join".into(), Have::Left(None));
    assert_eq!(go(&have), (String::new(), String::new(), true));
}
#[test]
fn a_loop_begins_by_itself() {
    let g = graph(json!({ "triggers": [start()], "notes": [],
        "steps": [step("each", None, json!({ "kind": "for_each", "list": "{{ [] }}", "at_once": 1, "result": null })), step("in", Some("each"), json!({ "kind": "set", "values": {} })), step("then", Some("each"), json!({ "kind": "set", "values": {} }))],
        "lines": [line("t", None, "each"), line("in", None, "then")] }));
    assert_eq!(next(&g, None, "t", &HashMap::new()).ready, ["each"]);
    assert_eq!(next(&g, Some("each"), "t", &HashMap::new()).ready, ["in"]);
}

fn problems(steps: Vec<Value>, lines: Vec<Value>, on: Value) -> Vec<String> {
    let t = json!({ "id": "t", "x": 0.0, "y": 0.0, "on": on });
    let g = graph(json!({ "triggers": [t], "steps": steps, "lines": lines, "notes": [] }));
    check(&g, &All).into_iter().map(|p| format!("{}{}/{}: {}", if p.stops { "" } else { "hint " }, p.step.unwrap_or_default(), p.field.unwrap_or_default(), p.text)).collect()
}
#[track_caller]
fn one(steps: Vec<Value>, lines: Vec<Value>, wanted: &str) {
    let p = problems(steps, lines, json!({ "kind": "call", "input": null }));
    assert!(p.len() == 1 && p[0].contains(wanted), "{p:#?}");
}
fn setting(id: &str, text: &str) -> Value {
    step(id, None, json!({ "kind": "set", "values": { "a": [text] } }))
}

#[test]
fn what_is_wrong() {
    let t = |to| line("t", None, to);
    let good = |text: &str| vec![set("a"), setting("b", text)];
    let ab = || vec![t("a"), line("a", None, "b")];
    assert_eq!(problems(good("{{ steps.a.x ~ trigger.y ~ run.id ~ now }} {{ range(3) | list }}"), ab(), json!({ "kind": "call", "input": null })), [""; 0]);
    one(good("{{ steps.b.x }}"), ab(), "b/values.a.0: The step \"b\" does not come before");
    one(good("{{ steps.nope.x }}"), ab(), "There is no step \"nope\"");
    one(good("{{ stepz.a }}"), ab(), "\"stepz\" does not exist here");
    one(good("{{ entry }}"), ab(), "\"entry\" does not exist here");
    one(good("{{ steps.a. }}"), ab(), "b/values.a.0: ");
    one(good("{{ steps.a"), ab(), "no }}");
    one(vec![set("a")], vec![], "hint a/: No line leads");
    one(vec![set("a"), set("b")], vec![t("a"), t("b"), line("a", None, "b"), line("b", None, "a")], "go in a circle");
    one(vec![set("a"), set("b")], vec![t("a"), line("a", Some("failed"), "b")], "no way \"failed\"");
    one(vec![set("a")], vec![t("a"), t("x")], "leads to nothing");
    one(vec![step("a", None, json!({ "kind": "action", "action": "x.y", "input": {} }))], vec![t("a")], "a/action: This action does not exist");
    one(vec![step("a", None, json!({ "kind": "action", "action": "tacktick.ticket.create", "input": { "title": "" } }))], vec![t("a")], "a/input.title: ");
    one(vec![step("a", None, json!({ "kind": "command", "command": "echo {{ trigger.x }}", "folder": "", "env": {}, "secrets": {}, "machine": null }))], vec![t("a")], "hint a/command: ");
    let mut named = set("a");
    named["name"] = json!("1a");
    one(vec![named], vec![t("a")], "a/name: A name has only");
    let mut same = set("b");
    same["name"] = json!("a");
    one(vec![set("a"), same], ab(), "another step \"a\"");

    let each = |result: &str| vec![step("each", None, json!({ "kind": "for_each", "list": "{{ trigger.l }}", "at_once": 1, "result": result })), step("in", Some("each"), json!({ "kind": "set", "values": { "a": "{{ entry.x ~ round }}" } }))];
    assert_eq!(problems(each("{{ steps.in.a }}"), vec![t("each")], json!({ "kind": "call", "input": null })), [""; 0]);
    one(each(""), vec![t("each"), t("in")], "A trigger cannot lead into a loop");
    let mut circle = each("");
    circle[0]["inside"] = json!("each");
    let p = problems(circle, vec![], json!({ "kind": "call", "input": null }));
    assert!(p.iter().any(|p| p.contains("inside of itself")), "{p:?}");

    for (on, wanted) in [
        (json!({ "kind": "schedule", "cron": "0 9 * *", "zone": "UTC", "late": "skip" }), "five parts"),
        (json!({ "kind": "schedule", "cron": "0 9 31 2 *", "zone": "UTC", "late": "skip" }), "never happens"),
        (json!({ "kind": "schedule", "cron": "0 9 * * *", "zone": "Mars", "late": "skip" }), "no time zone"),
        (json!({ "kind": "event", "event": "x.y", "when": null }), "This event does not exist"),
        (json!({ "kind": "event", "event": "tacktick.ticket_created", "when": "steps.a" }), "A condition knows"),
    ] {
        let p = problems(vec![set("a")], vec![t("a")], on);
        assert!(p.len() == 1 && p[0].contains(wanted), "{p:?}");
    }
    let fine = json!({ "kind": "event", "event": "tacktick.ticket_created", "when": "trigger.ticket.priority == 'high'" });
    assert_eq!(problems(vec![set("a")], vec![t("a")], fine), [""; 0]);
}

#[test]
fn schedules() {
    let at = |s: &str| times::read_time(&json!(s)).unwrap();
    let next = |cron: &str, zone: &str, after: &str| times::next(cron, zone, at(after)).unwrap();
    assert_eq!(next("0 9 * * MON", "Asia/Kolkata", "2026-12-27T00:00:00+05:30"), at("2026-12-28T09:00:00+05:30"));
    assert_eq!(next("0 0 29 2 *", "UTC", "2026-12-27T00:00:00Z"), at("2028-02-29T00:00:00Z"));
    // 02:30 does not exist on the day when the clock goes forward, and exists twice when it goes back.
    let spring = times::several("30 2 * * *", "Europe/Berlin", at("2026-03-28T00:00:00Z"), 3).unwrap();
    assert!(spring.windows(2).all(|w| w[0] < w[1]) && spring[1] < at("2026-03-30T00:00:00Z"), "{spring:?}");
    let autumn = times::several("30 2 * * *", "Europe/Berlin", at("2026-10-24T03:00:00Z"), 2).unwrap();
    assert!(autumn[1] - autumn[0] > 20 * 3_600_000, "only once in the night: {autumn:?}");
    assert_eq!(times::several("* * * * *", "UTC", 0, 3), Ok(vec![60_000, 120_000, 180_000]));
}

#[test]
fn shapes() {
    let s = json!({ "type": "object", "required": ["urgent", "kind"], "properties": { "urgent": { "type": "boolean" }, "kind": { "enum": ["a", "b"] }, "n": { "type": ["number", "null"] }, "list": { "type": "array", "items": { "type": "string" } } } });
    assert_eq!(shape::problems(&json!({ "urgent": true, "kind": "a", "n": 1, "list": ["x"], "more": 1 }), &s), [""; 0]);
    let mut p = shape::problems(&json!({ "urgent": "yes", "n": "1", "list": ["x", 2] }), &s);
    // Fields come in the order of the map, which depends on how serde_json is built.
    p.sort();
    assert_eq!(p, ["`kind` is missing.", "`list[1]` must be string, but is integer.", "`n` must be number or null, but is string.", "`urgent` must be boolean, but is string."]);
}
