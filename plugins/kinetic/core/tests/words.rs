use kinetic_core::words::*;
use serde_json::{Value, json};
use std::time::{Duration, Instant};

fn around() -> Around {
    let Value::Object(o) = json!({
        "trigger": { "id": 7, "tags": ["a", "b"], "big": 9007199254740993i64, "t": "x", "none": null, "f": 1.5, "yes": true, "due": "2026-12-31T18:00:00+05:30", "text": "{\"a\":[1]}" },
        "steps": { "get": { "items": [{ "n": 1 }, { "n": 5 }] } },
    }) else { unreachable!() };
    Around::new(o)
}

#[test]
fn values_keep_their_type() {
    let a = around();
    for (text, wanted) in [
        ("{{ trigger.id }}", json!(7)),
        (" {{ trigger.id }}", json!(" 7")),
        ("{{ trigger.id + 1 }}", json!(8)),
        ("{{ trigger.big }}", json!(9007199254740993i64)),
        ("{{trigger.f}}", json!(1.5)),
        ("{{ trigger.none }}", json!(null)),
        ("a{{ trigger.none }}b", json!("ab")),
        ("{{ trigger }}", around_trigger()),
        ("{{ steps.get.items[1].n > 3 and trigger.t == 'x' }}", json!(true)),
        ("{{ steps.get.items | map(attribute='n') | list }}", json!([1, 5])),
        ("{{ steps.get.items | map(attribute='n') }}", json!([1, 5])),
        ("{{ steps.get['items'][0] }}", json!({ "n": 1 })),
        ("{{ trigger.missing | default('d') }}", json!("d")),
        ("{{ {'a': {'b': trigger.id}} }}", json!({ "a": { "b": 7 } })),
        ("{{ '}}' ~ \"{{\" }}!", json!("}}{{!")),
        ("Ticket {{ trigger.id }}: {{ trigger.tags }}, {{trigger.t}}.", json!("Ticket 7: [\"a\",\"b\"], x.")),
        ("{{ trigger.tags | json }}", json!("[\"a\",\"b\"]")),
        ("{{ (trigger.text | from_json).a[0] }}", json!(1)),
        ("{{ trigger.due | time }}", json!(1798720200000i64)),
        ("{{ trigger.due | format_time('%d.%m. %H:%M', 'Asia/Kolkata') }}", json!("31.12. 18:00")),
        ("no { braces } here", json!("no { braces } here")),
        ("", json!("")),
    ] {
        assert_eq!(fill(text, &a).as_ref(), Ok(&wanted), "{text}");
    }
    assert_eq!(fill_all(&json!({ "a": ["{{ trigger.id }}", 3], "{{ x }}": null }), &a), Ok(json!({ "a": [7, 3], "{{ x }}": null })));
    assert_eq!(text("{{ trigger.tags }}", &a), Ok("[\"a\",\"b\"]".into()));
}
fn around_trigger() -> Value {
    fill("{{ trigger }}", &around()).unwrap()
}

#[test]
fn what_is_missing_is_an_error() {
    let a = around();
    for (text, wanted) in [
        ("{{ trigger.missing }}", "There is no such value"),
        ("{{ trigger.missing.deep }}", "undefined"),
        ("{{ [trigger.missing] }}", "There is no such value"),
        ("{{ {'a': trigger.missing} }}", "There is no such value"),
        ("{{ steps.other }}", "There is no such value"),
        ("a {{ trigger.missing }}", "There is no such value"),
        ("{{ trigger.id.foo() }}", "no method"),
        ("{{ 1 / 0 }}", "1 / 0"),
        ("{{ trigger.id", "no }}"),
        ("{{ trigger.id } }", "no }}"),
        ("{{ }}", ""),
        ("{{ 'x' | time }}", "This is no time"),
        ("{{ 0 | format_time('%Q') }}", "is wrong"),
        ("{{ 0 | format_time('%d', 'Mars') }}", "no time zone"),
        ("{{ '{' | from_json }}", "this is no JSON"),
    ] {
        let e = fill(text, &a).unwrap_err();
        assert!(e.contains(wanted), "{text}: {e}");
    }
    assert_eq!((is_true("trigger.yes", &a), is_true("{{ trigger.id == 7 }}", &a), is_true("trigger.id > 7", &a)), (Ok(true), Ok(true), Ok(false)));
    assert!(is_true("trigger.id", &a).unwrap_err().contains("must be true or false, but is 7"));
}

#[test]
fn attacks_end_soon() {
    let a = around();
    for text in [
        "{{ 'x' * 2000000000 }}",
        "{{ ('x' * 100000) * 100000 }}",
        "{{ range(999999999) | list }}",
        "{{ range(100000) | map('string') | join('xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx') }}",
        "{{ range(90000) | list | map('string') | list | json | json | json | json | json }}",
        &format!("{{{{ {}1{} }}}}", "[".repeat(5000), "]".repeat(5000)),
        &format!("{{{{ {}1 }}}}", "-".repeat(50_000)),
        &"{{ 'x' * 90000 }}".repeat(100),
    ] {
        let started = Instant::now();
        let r = fill(text, &a);
        assert!(started.elapsed() < Duration::from_secs(1), "{} {:?}", &text[..40], started.elapsed());
        assert!(r.is_err(), "{}: {} bytes", &text[..40], r.unwrap().to_string().len());
    }
}

/// Also with the small stack of a thread of the server.
#[test]
fn deep_nesting_does_not_end_the_server() {
    let one = |a: &str, b: &str, c: &str| { let n = 3900 / (a.len() + c.len()); format!("{}{b}{}", a.repeat(n), c.repeat(n)) };
    let run = move || {
        let a = around();
        for e in [one("-", "1", ""), one("not ", "true", ""), one("1+", "1", ""), one("1~", "1", ""), one("[", "1", "]"), one("(", "1", ")"), one("{1:", "1", "}"), one("", "trigger", ".a"), one("", "trigger", "|list"), one("1 if 1 else ", "1", ""), one("a[", "1", "]"), one("", "x", "(1)")] {
            let _ = (fill(&format!("{{{{ {e} }}}}"), &a), uses(&e));
        }
    };
    std::thread::Builder::new().stack_size(512 << 10).spawn(run).unwrap().join().unwrap();
}

#[test]
fn random_text_never_crashes() {
    let parts = ["{{", "}}", "{", "}", "'", "\"", "\\", "trigger", ".", "id", "|", "[", "]", "(", ")", " ", "1", "+", "é", "😀", "if", "else", "%}", "{%", "{#", "default", ",", "=", "\n"];
    let a = around();
    let mut seed = 7u64;
    for _ in 0..50_000 {
        let mut t = String::new();
        for _ in 0..12 {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            t.push_str(parts[(seed >> 33) as usize % parts.len()]);
        }
        let _ = (fill(&t, &a), is_true(&t, &a), uses(&t));
    }
}

#[test]
fn what_an_expression_uses() {
    let of = |e| uses(e).unwrap();
    assert_eq!(of("steps.read.title ~ trigger.id"), ["steps.read.title", "trigger.id"]);
    assert_eq!(of("steps['read'].x"), ["steps"]);
    assert!(uses("a +").is_err());
}
