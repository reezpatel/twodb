use folio_api::*;
use folio_core::{block::{Copies, FillIn, KINDS, links, normal, relink, text}, pack::{pack, unpack}, text::{Wanted, key, short, still_typing}, *};
use serde_json::{Value, json};
use twodb_contract::Id;

fn ok(kind: &str, v: Value) -> Value {
    let one = normal(kind, 0, v.clone()).unwrap_or_else(|e| panic!("{kind} {v}: {e}"));
    assert_eq!(normal(kind, 0, one.clone()).unwrap(), one, "there is only one form");
    one
}
#[track_caller]
fn no(kind: &str, v: Value, code: &str) {
    let e = normal(kind, 0, v.clone()).expect_err(&format!("{kind} {v}"));
    assert_eq!(e.code, code, "{kind} {v}");
}
fn t(text: &str) -> Value {
    json!({ "text": text })
}

#[test]
fn each_kind_has_its_fields() {
    let id = Id::<Page>::new();
    let all = [
        ("text", json!({ "text": [] })), ("heading", json!({ "text": [], "level": 3 })), ("bullet", json!({ "text": [] })), ("number", json!({ "text": [] })),
        ("todo", json!({ "text": [], "done": true })), ("toggle", json!({ "text": [] })), ("quote", json!({ "text": [] })), ("callout", json!({ "text": [], "icon": "💡" })),
        ("code", json!({ "code": "a\n\tb", "language": "c++" })), ("divider", json!({})), ("image", json!({ "file": id, "name": "a.png", "width": 10 })),
        ("file", json!({ "file": id, "name": "a.pdf" })), ("page", json!({ "page": id })), ("database", json!({ "database": id, "view": id })), ("sql", json!({ "sql": "SELECT 1", "title": "" })),
    ];
    assert_eq!(all.iter().map(|a| a.0).collect::<Vec<_>>(), KINDS);
    for (kind, good) in &all {
        assert_eq!(ok(kind, good.clone()), *good);
        let mut more = good.clone();
        more["html"] = json!("<script>");
        no(kind, more, "folio.block");
        for field in good.as_object().unwrap().keys().filter(|k| !["width", "view"].contains(&k.as_str())) {
            let (mut less, mut wrong) = (good.clone(), good.clone());
            less.as_object_mut().unwrap().remove(field);
            no(kind, less, "folio.block");
            wrong[field] = json!(null);
            no(kind, wrong, "folio.block");
        }
        for v in [json!(null), json!([]), json!("text"), json!(1)] { no(kind, v, "folio.block"); }
    }
    for kind in ["", "html", "Text", "home"] { no(kind, json!({}), "folio.block"); }
    assert_eq!(ok("image", json!({ "file": id, "name": "a" })), json!({ "file": id, "name": "a" }));
    for v in [json!(9), json!(101), json!("50"), json!(50.5), json!(-1)] { no("image", json!({ "file": id, "name": "a", "width": v }), "folio.block"); }
    for v in [json!(0), json!(4), json!(1.5)] { no("heading", json!({ "text": [], "level": v }), "folio.block"); }
    no("file", json!({ "file": id, "name": "a", "width": 50 }), "folio.block");
    no("page", json!({ "page": "../x" }), "folio.block");
    no("code", json!({ "code": "", "language": "\"><script>" }), "folio.block");
    assert!(normal("text", 8, json!({ "text": [] })).is_ok());
    assert_eq!(normal("text", 9, json!({ "text": [] })).unwrap_err().code, "folio.block");
}

#[test]
fn the_same_text_is_the_same_json() {
    let marks = |t: &str, m: &[&str]| json!({ "text": t, "marks": m });
    let wanted = json!({ "text": [{ "text": "ab" }, { "text": "c", "marks": ["bold", "code"] }, { "break": true }, { "text": "d" }] });
    for v in [
        json!([t("a"), t(""), t("b"), marks("c", &["code", "bold"]), { "break": true }, marks("d", &[])]),
        json!([t("ab"), marks("c", &["bold", "code"]), t("\nd")]),
        json!([t("ab"), marks("c", &["bold", "code"]), t("\r\nd")]),
        json!([t("a\u{0}b"), marks("c\n", &["bold", "code"]), t("d")]),
    ] {
        assert_eq!(ok("text", json!({ "text": v })), wanted);
    }
    // A link keeps apart what else would be joined.
    let two = ok("text", json!({ "text": [t("a"), { "text": "b", "link": " https://x.org " }, { "text": "c", "link": "https://x.org" }, t("d")] }));
    assert_eq!(two, json!({ "text": [t("a"), { "text": "bc", "link": "https://x.org" }, t("d")] }));
    for piece in [json!({}), json!("a"), json!({ "text": 1 }), json!({ "text": "a", "marks": ["blink"] }), json!({ "text": "a", "marks": ["bold", "bold"] }), json!({ "text": "a", "marks": "bold" }),
        json!({ "text": "a", "color": "red" }), json!({ "break": false }), json!({ "break": true, "text": "a" }), json!({ "page": "x" }), json!({ "page": Id::<Page>::new(), "text": "a" }), json!({ "text": "a", "link": null })] {
        no("text", json!({ "text": [piece] }), "folio.block");
    }
}

#[test]
fn links_run_nothing() {
    for good in ["http://a", "https://a.org/b?c#d", "HTTPS://a.org", "mailto:a@b.org", "tel:+49123"] {
        ok("text", json!({ "text": [{ "text": "a", "link": good }] }));
    }
    for bad in ["", "a", "/a", "//a.org", "javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\nscript:alert(1)", "java\tscript:alert(1)", "\u{1}javascript:alert(1)",
        "data:text/html,<script>", "vbscript:x", "file:///etc/passwd", "blob:https://a", "https:", "https://", "https:a", "http:///a", "mailto:", "https://a\nb", "https://a b", "é:x", "javascript&colon;alert(1)"] {
        no("text", json!({ "text": [{ "text": "a", "link": bad }] }), "folio.block");
    }
    no("text", json!({ "text": [{ "text": "a", "link": format!("https://a/{}", "b".repeat(5000)) }] }), "folio.limit");
}

#[test]
fn sizes() {
    ok("text", json!({ "text": [t(&"a".repeat(100_000))] }));
    no("text", json!({ "text": [t(&"a".repeat(100_001))] }), "folio.limit");
    // Many small pieces, whose text alone is short.
    let many: Vec<_> = (0..50_000).map(|i| json!({ "text": "a", "marks": if i % 2 == 0 { vec!["bold"] } else { vec![] } })).collect();
    no("text", json!({ "text": many }), "folio.limit");
    no("code", json!({ "code": "a".repeat(100_001), "language": "" }), "folio.limit");
    no("sql", json!({ "sql": "a".repeat(50_001), "title": "" }), "folio.limit");
    let mut deep = json!({});
    for _ in 0..100 { deep = json!({ "text": [deep] }); }
    assert!(normal("text", 0, deep).is_err());
    no("text", json!({ "text": [t(&"a".repeat(3_000_000))] }), "folio.limit");
    // What a mistake repeats of the request is short.
    let mut long = json!({ "text": [] });
    long["x".repeat(10_000)] = json!(1);
    assert!(normal("text", 0, long).unwrap_err().message.len() < 200);
}

#[test]
fn links_text_and_copies() {
    let (a, b, c) = (Id::<Page>::new(), Id::<Page>::new(), Id::<Page>::new());
    let (f, g) = (Id::<Attached>::new(), Id::<Attached>::new());
    let mut line = json!({ "text": [t("see"), { "page": a }, { "page": b }, { "break": true }, t("end")] });
    assert_eq!(links("text", &line).pages, [a, b].into());
    assert_eq!(text("text", &line, &|p| (p == a).then(|| " A".into())), "see A \nend");
    relink("text", &mut line, &Copies { pages: [(a, c)].into(), ..Default::default() });
    assert_eq!(line["text"].as_array().unwrap()[1..3], [json!({ "page": c }), json!({ "page": b })]);
    let mut page = json!({ "page": a });
    relink("page", &mut page, &Copies { pages: [(a, c)].into(), ..Default::default() });
    assert_eq!(links("page", &page).pages, [c].into());
    let mut image = json!({ "file": f, "name": "x.png" });
    relink("image", &mut image, &Copies { files: [(f, g)].into(), ..Default::default() });
    assert_eq!(links("image", &image).file, Some(g));
    assert_eq!(text("image", &image, &|_| None), "x.png");
    let d = Id::<Database>::new();
    assert_eq!(links("database", &json!({ "database": d })).database, Some((d, None)));
    // Code that looks like a link is none.
    assert_eq!(links("code", &json!({ "code": a, "language": "" })), Default::default());
}

#[test]
fn names() {
    assert_eq!(title("a\nb\u{0}\u{2028}c ").unwrap(), "a b  c ");
    assert_eq!(title(&"ä".repeat(1000)).unwrap().chars().count(), 1000);
    assert_eq!(title(&"a".repeat(1001)).unwrap_err().code, "folio.limit");
    assert_eq!(icon(" 👨‍👩‍👧‍👦 ").unwrap(), "👨‍👩‍👧‍👦");
    assert!(icon(&"a".repeat(65)).is_err());
    assert_eq!(file_name("../../etc/pass\\wd\n").unwrap(), ".._.._etc_pass_wd");
    for bad in ["", "  ", "\n"] { assert!(file_name(bad).is_err()); }
    assert!(place("a0").is_ok() && place("").is_err() && place("a 0").is_err());
    let long = format!("a0{}", "V".repeat(998));
    assert!(place(&long).is_ok() && place(&(long + "V")).is_err());
    assert_eq!(places_of_copy(&["a0", "a1"]), ["a0", "a1"]);
    let anew = places_of_copy(&["a0", "a0", "a1"]);
    assert!(anew.is_sorted_by(|a, b| a < b) && anew.len() == 3);
}

#[test]
fn comparing_and_finding() {
    let mut all = vec!["Zoo", "Äpfel", "apfel", "Ápfel", "zebra", "Straße"];
    all.sort_by_key(|t| key(t));
    assert_eq!(all, ["Äpfel", "apfel", "Ápfel", "Straße", "zebra", "Zoo"]);
    assert_eq!(key("CRÈME"), "creme");
    assert_ne!(key("कि"), key("क"), "a vowel, not an accent");
    for (typed, wanted) in [("ann rep", "ann rep*"), ("a", "a*"), ("ann ", "ann "), ("\"ann rep", "\"ann rep"), ("a*", "a*"), ("a-", "a-"), ("", "")] {
        assert_eq!(still_typing(typed), wanted);
    }
    let w = Wanted::new("crème br*");
    assert!(w.all_in("Brûlée, Creme") && !w.all_in("Creme") && !w.all_in("cremes brulee") && !Wanted::new("-").all_in("a"));
    let text = format!("first line\n{} the Crème is here\nlast", "word ".repeat(100));
    let part = w.part(&text);
    assert!(part.starts_with(char::is_whitespace) || part.starts_with("word"), "{part}");
    assert!(part.ends_with("the Crème is here") && part.len() < 80, "{part}");
    assert_eq!(w.part("\n\n  nothing of it\nb"), "nothing of it");
    assert_eq!(w.part(""), "");
    assert_eq!(short(&"ä".repeat(500)).chars().count(), 161);
    // No position is in the middle of a letter.
    for n in 0..200 { w.part(&format!("{}ü crème", "ä€".repeat(n))); }
    let huge = "ä ".repeat(200_000);
    w.part(&huge);
}

#[test]
fn templates() {
    let day = folio_core::day::parse("2026-12-31").unwrap();
    let f = FillIn::new(day, "  Asha\n\"}{{today}} ");
    for (from, to) in [
        ("{{today}}", "2026-12-31"), ("a {{ me }}, {{me}}!", "a Asha \"}{{today}}, Asha \"}{{today}}!"), ("{{{today}}}", "{2026-12-31}"), ("{{today", "{{today"), ("{{x}} {{today}}", "{{x}} 2026-12-31"), ("{today}", "{today}"), ("", ""),
        ("{{{{me", "{{{{me"), ("{{ü{{today}}", "{{ü2026-12-31"), ("{{Today}}", "{{Today}}"),
    ] {
        assert_eq!(f.text(from), to, "{from}");
    }
    assert_eq!(FillIn::new(day, " \n").text("{{me}}"), "somebody");
    // Marks and links stay, whatever the name is. Code and SQL are not touched.
    let evil = FillIn::new(day, "\"], \"marks\": [\"x\"]\nnew\u{0}");
    let old = json!({ "text": [{ "text": "By {{me}}", "marks": ["bold"], "link": "https://x.y/{{me}}" }, { "break": true }, { "text": "{{today}}" }], "level": 2 });
    let new = evil.content("heading", 0, &old);
    assert_eq!(new, json!({ "text": [{ "text": "By \"], \"marks\": [\"x\"] new", "marks": ["bold"], "link": "https://x.y/{{me}}" }, { "break": true }, { "text": "2026-12-31" }], "level": 2 }));
    for (kind, c) in [("code", json!({ "code": "{{me}}", "language": "" })), ("sql", json!({ "sql": "SELECT '{{me}}'", "title": "{{me}}" }))] { assert_eq!(f.content(kind, 0, &c), c); }
    // Too long: it stays.
    let long = json!({ "text": [{ "text": "{{me}}".repeat(16_000) }] });
    assert_eq!(FillIn::new(day, &"x".repeat(100)).content("text", 0, &long), long);
    let title = "{{me}}".repeat(40);
    assert_eq!(FillIn::new(day, &"x".repeat(100)).title(&title), title);
}

#[test]
fn small_and_back() {
    let all: Vec<_> = (0..300).map(|i| json!({ "text": format!("line {i}") })).collect();
    let small = pack(&all).unwrap();
    assert!(small.len() * 3 < json!(all).to_string().len());
    assert_eq!(unpack::<Vec<Value>>(&small).unwrap(), all);
    assert_eq!(unpack::<Vec<Value>>(&small[..20]).unwrap_err().code, "internal");
}
