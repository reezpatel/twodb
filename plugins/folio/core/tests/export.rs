//! What an export writes, read again by programs that others have written.
use folio_api::*;
use folio_core::{csv::{START, guard, line}, markdown::{self, Around, Property, Shown, Target, yaml}, names::{Paths, link, safe}, write::Block, zip::Zip};
use pulldown_cmark::{CodeBlockKind, Event, Options, Parser, Tag, TagEnd};
use serde_json::{Value, json};
use std::{collections::BTreeSet, io::{Cursor, Read, Write}};
use twodb_contract::Id;

fn roll(seed: &mut u64, n: usize) -> usize {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    (*seed % n as u64) as usize
}
const PARTS: [&str; 44] = [
    "a", "word", " ", "  ", "*", "**", "_", "`", "``", "```", "#", "# ", "- ", "-", "+ ", "1. ", "1) ", "2", "> ", "<b>", "</u>", "&amp;", "&", "[x](y)", "[", "]", "!", "|", "~~", "~", "\\", "ä", "日本", "😀", "=", "===", "---", "http://x.y",
    "$", ":", "\"", "'", "\t", "{{me}}",
];
fn words(seed: &mut u64, most: usize) -> String {
    (0..roll(seed, most + 1)).map(|_| PARTS[roll(seed, PARTS.len())]).collect()
}

//== Files
#[test]
fn names_of_files() {
    for (from, to) in [
        ("Plans", "Plans"), ("../../etc/passwd", "_.._etc_passwd"), ("..", "Untitled"), (".", "Untitled"), ("", "Untitled"), (" . x. ", "x"), ("a/b\\c:d*e?f\"g<h>i|j", "a_b_c_d_e_f_g_h_i_j"), ("CON", "_CON"), ("com1.txt", "_com1.txt"),
        ("nul ", "_nul"), ("console", "console"), ("a\u{0}\nb\u{202e}c", "abc"), ("cafe\u{301}", "café"), (".hidden", "hidden"),
    ] {
        assert_eq!(safe(from), to, "{from:?}");
    }
    assert!(safe(&"😀".repeat(300)).len() <= 200 && safe(&"a".repeat(300)).len() == 80);
    let mut p = Paths::default();
    assert_eq!([p.page("", "A"), p.page("", "a"), p.page("A", "A"), p.file("A", "x.png"), p.file("A", "X.PNG"), p.file("A", "a.md"), p.file("", "../A.csv")], ["A", "a (2)", "A/A", "A/x.png", "A/X (2).PNG", "A/a (2).md", "_A.csv"]);
    let long = p.file("", &format!("{}.tar.gz", "b".repeat(300)));
    assert!(long.ends_with(".gz") && long.len() < 90, "{long}");
    // Deeper than anybody can unpack.
    let (mut folder, mut longest) = (String::new(), 0);
    for _ in 0..200 { folder = p.page(&folder, &"ü".repeat(80)); longest = longest.max(folder.len()); }
    assert!(longest < 1_300, "{longest}");
    assert_eq!([link("A.md", "A/x y.png"), link("A/B/C.md", "A/D.md"), link("A/B.md", "E%#?.md"), link("A/B.md", "A/B/ü(1).md")], ["A/x%20y.png", "../D.md", "../E%25%23%3F.md", "B/ü%281%29.md"]);
}

#[test]
fn many_names() {
    let (mut p, mut all, mut seed) = (Paths::default(), BTreeSet::new(), 5);
    let odd = ["../x", "x", "X", "x (2)", "x.md", "", "con", "a/b", "x.", " x"];
    let mut folders = vec![String::new()];
    for i in 0..3_000 {
        let folder = folders[roll(&mut seed, folders.len())].clone();
        let name = odd[roll(&mut seed, odd.len())];
        let new = if i % 3 == 0 { p.file(&folder, name) } else { let n = p.page(&folder, name); if folders.len() < 40 { folders.push(n.clone()); } format!("{n}.md") };
        assert!(all.insert(new.to_lowercase()), "{new} is there twice");
        assert!(!new.starts_with('/') && new.split('/').all(|s| !s.is_empty() && s != "." && s != ".." && !s.contains(['\\', ':', '\0'])), "{new}");
        assert!(new.starts_with(&folder));
    }
}

//== CSV
#[test]
fn csv_is_read_again() {
    for (from, to) in [("=1+1", "'=1+1"), ("+1", "'+1"), ("-1", "'-1"), ("@x", "'@x"), ("\t=1", "'\t=1"), ("'=1", "''=1"), ("'x", "'x"), ("a=1", "a=1"), ("", ""), (" =1", " =1")] { assert_eq!(guard(from), to, "{from:?}"); }
    let mut seed = 3;
    let rows: Vec<Vec<String>> = (0..500).map(|_| (0..4).map(|_| { let t = words(&mut seed, 5); if roll(&mut seed, 4) == 0 { t + "\r\n,\"x" } else { t } }).collect()).chain([vec![String::new(); 4]]).collect();
    let text: String = [START.to_string()].into_iter().chain(rows.iter().map(|r| line(r))).collect();
    let mut r = csv::ReaderBuilder::new().has_headers(false).from_reader(&text.as_bytes()[START.len()..]);
    let read: Vec<Vec<String>> = r.records().map(|r| r.unwrap().iter().map(String::from).collect()).collect();
    assert_eq!(read, rows);
    assert_eq!(line(&["".into()]), "\"\"\r\n");
}

//== YAML
#[test]
fn yaml_is_read_again() {
    let mut seed = 9;
    let text = |t: &str| Property::Text(t.into());
    let mut all: Vec<(String, Property)> = [
        ("Status", text("yes")), ("no", text("2026-12-31")), ("a: b", text("- x\n# y\u{0}\u{85}\u{2028}\u{feff}\t\"\\")), ("n", Property::Number(-0.1)), ("n", Property::Number(1e300)), ("large", Property::Number(-1e20)), ("long", Property::Number(123456789012345680.0)), ("done", Property::Yes(true)),
        ("tags", Property::List(vec!["null".into(), "~".into(), "a, b".into()])), ("", text("")), ("---", text("---\n...")), ("{{x}}", text("!!int 1")), ("whole", Property::Number(3.0)),
    ].map(|(n, p)| (n.to_string(), p)).into();
    for i in 0..200 { let t = words(&mut seed, 8); all.push((format!("{i} {}", words(&mut seed, 3)), text(&t))); }
    let y = yaml(&all);
    let inside = y.strip_prefix("---\n").unwrap().strip_suffix("---\n\n").unwrap();
    assert!(!inside.lines().any(|l| l.starts_with("---")), "nothing ends it too early");
    let read: serde_yaml::Mapping = serde_yaml::from_str(inside).unwrap();
    assert_eq!(read.len(), all.len());
    for ((k, v), (name, p)) in read.iter().zip(&all) {
        let k = k.as_str().unwrap();
        assert!(k == name || k == "n (2)", "{k:?} {name:?}");
        match p {
            Property::Text(t) => assert_eq!(v.as_str(), Some(&**t)),
            Property::Number(n) => assert_eq!(v.as_f64(), Some(*n)),
            Property::Yes(b) => assert_eq!(v.as_bool(), Some(*b)),
            Property::List(l) => assert_eq!(v.as_sequence().unwrap().iter().map(|v| v.as_str().unwrap()).collect::<Vec<_>>(), *l),
        }
    }
    assert_eq!(yaml(&[]), "");
}

//== Markdown
struct Rest;
fn id<T>(n: &str) -> Id<T> {
    Id::derived("test", n)
}
impl Around for Rest {
    fn page(&self, p: Id<Page>) -> Option<Target> {
        if p == id("here") { Some(Target { name: "Here [x]|*".into(), link: Some("A%20b/Here.md".into()) }) } else if p == id("other") { Some(Target { name: "Other".into(), link: None }) } else { None }
    }
    fn file(&self, f: Id<Attached>) -> Option<String> {
        (f == id("file")).then(|| "A%20b/x.png".into())
    }
    fn database(&self, d: Id<Database>, _: Option<Id<View>>) -> Option<Shown> {
        let row = |a: &str, b: &str| vec![a.to_string(), b.to_string()];
        (d == id("db")).then(|| Shown { target: Target { name: "Tasks".into(), link: Some("Tasks.csv".into()) }, rows: vec![row("Name", "a|b"), row("x\ny", "*z*"), row("", "`")], more: 2 })
    }
}
fn block(kind: &str, depth: u32, content: Value) -> Block {
    let content = folio_core::block::normal(kind, depth, content).unwrap_or_else(|e| panic!("{kind}: {e}"));
    Block { id: Id::new(), kind: kind.into(), depth, place: "a0".into(), content, version: 1, edited_by: id("me"), edited_at: 0 }
}
fn write(blocks: &[Block]) -> String {
    markdown::page("Plan", "", &blocks.iter().collect::<Vec<_>>(), &Rest)
}
/// Each letter with its marks.
type Letters = Vec<(char, String)>;
/// Everything in a page as another program sees it: for each line, what kind it is, how deep, and its letters.
fn read(md: &str) -> Vec<(String, usize, Letters)> {
    let mut all: Vec<(String, usize, Letters)> = vec![];
    let (mut marks, mut lists): (Vec<String>, Vec<bool>) = (vec![], vec![]);
    let (mut item, mut quote, mut code) = (None, false, false);
    let put = |all: &mut Vec<(String, usize, Letters)>, text: &str, marks: &[String]| {
        let mut m = marks.to_vec();
        m.sort();
        if let Some(l) = all.last_mut() { l.2.extend(text.chars().map(|c| (c, m.join(" ")))); }
    };
    for e in Parser::new_ext(md, Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_TABLES) {
        match e {
            Event::Start(Tag::List(n)) => lists.push(n.is_some()),
            Event::End(TagEnd::List(_)) => drop(lists.pop()),
            Event::Start(Tag::Item) => { all.push((if lists.last() == Some(&true) { "number" } else { "bullet" }.into(), lists.len() - 1, vec![])); item = Some(()); }
            Event::End(TagEnd::Item) => item = None,
            Event::TaskListMarker(done) => if let Some(l) = all.last_mut() { l.0 = format!("todo {done}"); },
            Event::Start(Tag::Paragraph) => if item.take().is_none() { all.push((if quote { "quote" } else { "text" }.into(), lists.len(), vec![])); },
            Event::Start(Tag::Heading { level, .. }) => all.push((level.to_string(), lists.len(), vec![])),
            Event::Start(Tag::BlockQuote(_)) => quote = true,
            Event::End(TagEnd::BlockQuote(_)) => quote = false,
            Event::Start(Tag::CodeBlock(kind)) => { let CodeBlockKind::Fenced(l) = kind else { panic!("{md}") }; code = true; all.push((format!("code {l}"), lists.len(), vec![])); }
            Event::End(TagEnd::CodeBlock) => { code = false; all.last_mut().unwrap().2.pop(); }
            Event::Rule => all.push(("divider".into(), lists.len(), vec![])),
            Event::Start(Tag::Strong) => marks.push("bold".into()),
            Event::Start(Tag::Emphasis) => marks.push("italic".into()),
            Event::Start(Tag::Strikethrough) => marks.push("strike".into()),
            Event::Start(Tag::Link { dest_url, .. }) => marks.push(format!("to:{dest_url}")),
            Event::Start(Tag::Image { dest_url, .. }) => marks.push(format!("image:{dest_url}")),
            Event::End(TagEnd::Strong | TagEnd::Emphasis | TagEnd::Strikethrough | TagEnd::Link | TagEnd::Image) => drop(marks.pop()),
            Event::Text(t) => put(&mut all, &t, if code { &[] } else { &marks }),
            Event::Code(t) => { marks.push("code".into()); put(&mut all, &t, &marks); marks.pop(); }
            Event::InlineHtml(t) => match &*t {
                "<br>" => put(&mut all, "\n", &[]),
                "<u>" => marks.push("underline".into()), "<strong>" => marks.push("bold".into()), "<em>" => marks.push("italic".into()), "<del>" => marks.push("strike".into()),
                "</u>" | "</strong>" | "</em>" | "</del>" => drop(marks.pop()),
                t => panic!("{t} in {md}"),
            },
            Event::Html(t) if t.trim() == "<br>" => put(&mut all, "\n", &[]),
            Event::Start(Tag::HtmlBlock) | Event::End(TagEnd::HtmlBlock | TagEnd::Paragraph | TagEnd::Heading(_)) => {}
            e => panic!("{e:?} in {md}"),
        }
    }
    all
}
fn letters(content: &Value) -> Letters {
    let mut all = vec![];
    for p in content["text"].as_array().unwrap() {
        if p.get("break").is_some() { all.push(('\n', String::new())); continue; }
        let text = p["text"].as_str().unwrap();
        let mut marks: Vec<_> = p["marks"].as_array().into_iter().flatten().map(|m| m.as_str().unwrap().to_string()).collect();
        if let Some(l) = p["link"].as_str() { marks.push(format!("to:{l}")); }
        marks.sort();
        all.extend(text.chars().map(|c| (c, marks.join(" "))));
    }
    all
}
/// A mark on a space at its edge shows nothing, except code.
fn visible(l: &[(char, String)]) -> Vec<(char, String)> {
    l.iter().map(|(c, m)| (*c, if c.is_whitespace() && !m.contains("code") { String::new() } else { m.clone() })).collect()
}

#[test]
fn markdown_of_each_block() {
    let t = |t: &str| json!({ "text": [{ "text": t }] });
    let all = [
        block("text", 0, t("Hello")), block("heading", 0, json!({ "text": [{ "text": "Part" }], "level": 2 })), block("bullet", 0, t("a")), block("number", 1, t("one")), block("number", 1, t("two")), block("text", 2, t("in two")),
        block("bullet", 0, t("b")), block("todo", 0, json!({ "text": [{ "text": "c" }], "done": true })), block("todo", 0, json!({ "text": [], "done": false })), block("toggle", 0, t("More")), block("text", 1, t("inside")),
        block("code", 1, json!({ "code": "a\n\n  ```\n\tb", "language": "rust" })), block("quote", 0, t("said")), block("callout", 0, json!({ "text": [{ "text": "care" }], "icon": "💡" })), block("divider", 0, json!({})),
        block("image", 0, json!({ "file": id::<Attached>("file"), "name": "x].png" })), block("file", 0, json!({ "file": id::<Attached>("gone"), "name": "y" })), block("page", 0, json!({ "page": id::<Page>("here") })),
        block("page", 0, json!({ "page": id::<Page>("other") })), block("page", 0, json!({ "page": id::<Page>("gone") })), block("sql", 0, json!({ "sql": "SELECT 1", "title": "All" })), block("database", 0, json!({ "database": id::<Database>("db") })),
        block("database", 0, json!({ "database": id::<Database>("gone") })), block("number", 0, t("last")),
    ];
    let wanted = "# Plan\n\nHello\n\n### Part\n\n- a\n  1. one\n  2. two\n\n     in two\n- b\n- [x] c\n- [ ] &#32;\n- More\n\n  inside\n\n  ````rust\n  a\n\n    ```\n  \tb\n  ````\n\n> said\n\n> 💡 care\n\n---\n\n![x\\].png](<A%20b/x.png>)\n\ny *(file not included)*\n\n[Here \\[x\\]\\|\\*](<A%20b/Here.md>)\n\nOther\n\n*deleted page*\n\nAll\n\n```sql\nSELECT 1\n```\n\n[Tasks](<Tasks.csv>)\n\n| Name | a\\|b |\n| --- | --- |\n| x<br>y | \\*z\\* |\n|  | \\` |\n\n*2 more rows are not shown here.*\n\n*deleted database*\n\n1. last\n";
    let got = write(&all).replace("     in two\n\n- b", "     in two\n- b");
    assert_eq!(got, wanted);
    assert_eq!(markdown::page(" ", "🌱", &[], &Rest), "# 🌱 Untitled\n");
}

/// Random text with random marks, in all kinds of lines, is the same after another program has read it.
#[test]
fn markdown_is_read_again() {
    let mut seed = 77;
    for round in 0..4_000 {
        let mut blocks: Vec<Block> = vec![];
        for _ in 0..1 + roll(&mut seed, 6) {
            let kind = ["text", "heading", "bullet", "number", "todo", "toggle", "quote", "code", "divider"][roll(&mut seed, 9)];
            let mut text = vec![];
            for _ in 0..roll(&mut seed, 5) {
                if roll(&mut seed, 6) == 0 { text.push(json!({ "break": true })); continue; }
                let mut p = json!({ "text": words(&mut seed, 4) });
                let marks: Vec<_> = ["bold", "italic", "underline", "strike", "code"].into_iter().filter(|_| roll(&mut seed, 5) == 0).collect();
                if !marks.is_empty() { p["marks"] = json!(marks); }
                if roll(&mut seed, 6) == 0 { p["link"] = json!(["https://x.y/a_b*(c)?d=1&amp;e=\\f", "https://x.y/<z>", "mailto:a@b.c"][roll(&mut seed, 3)]); }
                text.push(p);
            }
            let depth = blocks.last().map_or(0, |b| roll(&mut seed, b.depth as usize + 2) as u32);
            blocks.push(match kind {
                "heading" => block(kind, depth, json!({ "text": text, "level": 1 + roll(&mut seed, 3) })),
                "todo" => block(kind, depth, json!({ "text": text, "done": roll(&mut seed, 2) == 0 })),
                "code" => block(kind, depth, json!({ "code": words(&mut seed, 6) + ["", "\n  x", "\n"][roll(&mut seed, 3)], "language": "rust" })),
                "divider" => block(kind, depth, json!({})),
                _ => block(kind, depth, json!({ "text": text })),
            });
        }
        let md = write(&blocks);
        let all = read(&md);
        let is_list = |b: &Block| ["bullet", "number", "todo", "toggle"].contains(&&*b.kind);
        let wanted: Vec<_> = blocks.iter().filter(|b| b.kind == "code" || b.kind == "divider" || is_list(b) || !letters(&b.content).is_empty()).collect();
        let kinds = |b: &&Block| match &*b.kind {
            "heading" => format!("h{}", b.content["level"].as_u64().unwrap() + 1), "toggle" => "bullet".into(), "todo" => format!("todo {}", b.content["done"]), "code" => "code rust".into(), k => k.into(),
        };
        assert_eq!(all[1..].iter().map(|l| l.0.clone()).collect::<Vec<_>>(), wanted.iter().map(kinds).collect::<Vec<_>>(), "{round}: {md}\n{blocks:?}");
        for (l, b) in all[1..].iter().zip(&wanted) {
            if b.kind == "divider" { continue; }
            if b.kind == "code" { assert_eq!(l.2.iter().map(|c| c.0).collect::<String>(), b.content["code"].as_str().unwrap(), "{round}: {md}"); continue; }
            let own = letters(&b.content);
            if own.is_empty() { assert!(l.2.is_empty() || l.2.len() == 1 && l.2[0].0 == ' ', "{md}"); continue; }
            let there = if own.len() == 1 && own[0].0 == '\n' { &l.2[1..] } else { &l.2[..] };
            assert_eq!(visible(there), visible(&own), "{round}: {md}\n{:?}", b.content);
        }
    }
}

//== ZIP
#[test]
fn a_zip_is_read_again() {
    let mut seed = 21;
    let files: Vec<(String, Vec<u8>, bool)> = (0..60).map(|i| {
        let size = [0, 1, 700, 200_000][roll(&mut seed, 4)];
        let bytes = if i % 2 == 0 { words(&mut seed, size / 3).into_bytes() } else { (0..size).map(|_| roll(&mut seed, 256) as u8).collect() };
        (format!("ü {i}/日本.md"), bytes, i % 3 != 0)
    }).collect();
    let mut z = Zip::new(Cursor::new(vec![]), (2026, 12, 31));
    for (name, bytes, packed) in &files {
        z.begin(name, *packed).unwrap();
        for some in bytes.chunks(1 + roll(&mut seed, 5_000)) { z.write_all(some).unwrap(); }
    }
    let (out, size) = z.finish().unwrap();
    let out = out.into_inner();
    assert_eq!(out.len() as u64, size);
    let mut z = zip::ZipArchive::new(Cursor::new(out)).unwrap();
    assert_eq!(z.len(), files.len());
    for (i, (name, bytes, _)) in files.iter().enumerate() {
        let mut f = z.by_index(i).unwrap();
        assert_eq!((f.name(), f.last_modified().unwrap().year(), f.unix_mode()), (&**name, 2026, Some(0o100644)));
        let mut read = vec![];
        // This also compares the checksum.
        f.read_to_end(&mut read).unwrap();
        assert!(read == *bytes, "{name}");
    }
    let empty = Zip::new(Cursor::new(vec![]), (1, 1, 1)).finish().unwrap().0.into_inner();
    assert_eq!(zip::ZipArchive::new(Cursor::new(empty)).unwrap().len(), 0);
}

/// More than fit into the old form.
#[test]
fn a_zip_with_very_many() {
    for count in [65_534, 65_535, 70_000] {
        let mut z = Zip::new(Cursor::new(vec![]), (2026, 12, 31));
        for i in 0..count { z.begin(&format!("{i}"), i % 2 == 0).unwrap(); write!(z, "{i}").unwrap(); }
        let mut z = zip::ZipArchive::new(Cursor::new(z.finish().unwrap().0.into_inner())).unwrap();
        assert_eq!(z.len(), count);
        let mut text = String::new();
        z.by_name(&(count - 1).to_string()).unwrap().read_to_string(&mut text).unwrap();
        assert_eq!(text, (count - 1).to_string());
    }
}
