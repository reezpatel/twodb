use layers_core::{
    Drawing, Paint, THEMES, TYPES, Wrong, draw,
    findings::look,
    icons,
    png::png,
    scene::{Depth, Rect, Scene, Shape, What},
    theme::{ROLES, Role},
};
use resvg::tiny_skia;
use serde_json::{Value, json};
use std::{env, fs, path::Path};

fn good(kind: &str, data: Value) -> Drawing {
    draw(kind, &data).unwrap_or_else(|e| panic!("{kind}: {e:?}\n{data}"))
}
fn wrong(kind: &str, data: Value) -> Wrong {
    draw(kind, &data).err().unwrap_or_else(|| panic!("{kind} took {data}"))
}
fn codes(d: &Drawing) -> Vec<&str> {
    d.findings().iter().map(|f| f.code).collect()
}
fn svg(d: &Drawing) -> String {
    d.svg("Title", "About", "x", Paint::Roles)
}
fn boxes(s: &Scene) -> Vec<(String, Rect)> {
    s.items.iter().filter(|i| i.what == What::Box).map(|i| (i.part.clone(), i.shape.bounds())).collect()
}

/// The same numbers every time, without another crate.
struct Dice(u64);
impl Dice {
    fn next(&mut self, below: usize) -> usize {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        ((self.0 >> 33) as usize) % below
    }
    fn text(&mut self) -> String {
        const WORDS: [&str; 14] = ["API", "Payment", "database", "a", "Überweisung", "支付服务", "भुगतान", "🚀", "<b>x</b>", "\"'&", "supercalifragilisticexpialidocious", "\u{0}\u{7}", "to", "9.5"];
        (0..self.next(6)).map(|_| WORDS[self.next(WORDS.len())]).collect::<Vec<_>>().join(" ")
    }
    fn short(&mut self) -> String {
        self.text().chars().take(40).collect()
    }
}

#[test]
fn examples_look_good_and_stay_the_same() {
    let clouds = [("aws", include_str!("clouds/aws.json")), ("azure", include_str!("clouds/azure.json")), ("gcp", include_str!("clouds/gcp.json"))];
    let all = TYPES.iter().map(|t| (t.key(), t.id, t.name, t.example)).chain(clouds.map(|(id, data)| (id.to_string(), "architecture", id, data)));
    for (id, kind, name, data) in all {
        let d = good(kind, serde_json::from_str(data).unwrap());
        assert_eq!(d.findings(), [], "{id}");
        assert_eq!(on_each_other(&d.scene), None, "{id}");
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("tests/drawings/{id}.svg"));
        let now = d.svg(name, "", &id, Paint::Theme(&THEMES[0]));
        if env::var("UPDATE").is_ok() {
            fs::write(&file, &now).unwrap();
        }
        assert!(fs::read_to_string(&file).unwrap_or_default() == now, "{id} looks different. If that is right: UPDATE=1 cargo test -p layers-core");
    }
}

#[test]
fn icons_are_found_by_what_people_call_them() {
    for (id, is) in [
        ("aws/s3", "aws/simple-storage-service"),
        ("AWS/DynamoDB", "aws/dynamo-db"),
        ("aws/Amazon RDS", "aws/rds"),
        ("azure/functions", "azure/function-apps"),
        ("azure/azure-cosmos-db", "azure/cosmos-db"),
        ("azure/iot-hub", "azure/iot-hub"),
        ("gcp/run", "gcp/cloud-run"),
        ("gcp/pub/sub", "gcp/pubsub"),
        ("gcp/Google Cloud Storage", "gcp/cloud-storage"),
        ("logo/postgres", "logo/postgresql"),
        ("general/database", "general/database"),
    ] {
        assert_eq!(icons::find(id).map(|i| i.id()).as_deref(), Some(is), "{id}");
    }
    for id in ["", "/", "aws", "aws/", "lambda", "other/lambda", "aws/nothing-like-it"] {
        assert_eq!(icons::find(id), None, "{id}");
    }
    assert_eq!(icons::search("azure queue", 1)[0].id(), "azure/storage-queue");
    assert_eq!(icons::search("sqs", 1)[0].id(), "aws/simple-queue-service");
    assert_eq!(icons::search("", 7).len(), 7);
    let e = wrong("architecture", json!({ "nodes": [{ "key": "a", "name": "A", "icon": "lambda" }] }));
    assert!(e.at == "nodes[0].icon" && e.why.contains("aws/lambda"), "{e:?}");
    let e = wrong("sequence", json!({ "actors": [{ "key": "a", "name": "A", "icon": "azure/cosmos-database" }], "steps": [{ "message": { "key": "m", "from": "a", "to": "a", "text": "" } }] }));
    assert!(e.at == "actors[0].icon" && e.why.contains("azure/cosmos-db"), "{e:?}");
}

#[test]
fn icons_have_their_own_room_and_the_right_color() {
    for kind in ["architecture", "swimlane", "sequence"] {
        let mut d = Dice(21);
        for i in 0..100 {
            let s = good(kind, random(kind, &mut d)).scene;
            for x in s.items.iter().filter(|x| matches!(x.shape, Shape::Icon { .. })) {
                let at = x.shape.bounds();
                let own = || s.items.iter().filter(|o| o.part == x.part);
                assert!(own().filter(|o| matches!(o.shape, Shape::Text { .. })).all(|o| !o.shape.bounds().meets(&at)), "{kind} {i}: a text is on the icon of {}", x.part);
                assert!(own().any(|o| matches!(o.shape, Shape::Rect { .. }) && o.shape.bounds().holds(&at)), "{kind} {i}: the icon of {} is outside", x.part);
            }
        }
    }
    // Lines have the color of the theme, and a cloud icon looks the same in every theme.
    let shows = |icon: &str, theme: usize, color: &str| {
        let d = good("architecture", json!({ "nodes": [{ "key": "a", "name": "", "icon": icon }] }));
        let at = d.scene.items.iter().find(|i| matches!(i.shape, Shape::Icon { .. })).unwrap().shape.bounds();
        let picture = tiny_skia::Pixmap::decode_png(&png(&d.svg("", "", "x", Paint::Theme(&THEMES[theme])), 4.0, 4096).unwrap()).unwrap();
        let (x, y) = (((at.x - d.view.x) * 4.0) as u32, ((at.y - d.view.y) * 4.0) as u32);
        let want: Vec<u8> = (0..3).map(|i| u8::from_str_radix(&color[1 + 2 * i..3 + 2 * i], 16).unwrap()).collect();
        (0..(at.w * 4.0) as u32).any(|i| (0..(at.h * 4.0) as u32).any(|j| picture.pixel(x + i, y + j).is_some_and(|p| [p.red(), p.green(), p.blue()] == want[..])))
    };
    for (i, t) in THEMES.iter().enumerate() {
        assert!(shows("general/user", i, t.color(Role::Ink)) && shows("logo/github", i, t.color(Role::Ink)), "{}", t.id);
        assert!(shows("aws/dynamodb", i, "#ffffff") && shows("gcp/pubsub", i, "#aecbfa"), "{}", t.id);
    }
}

/// On every page and in every picture an icon must bring nothing but shapes, and it must be there.
#[test]
fn every_icon_can_be_drawn() {
    let all = icons::search("", usize::MAX);
    assert!(all.len() > 7000);
    for page in all.chunks(400) {
        let mut s = Scene::default();
        for (i, icon) in page.iter().enumerate() {
            let at = Rect::new((i % 20) as f64 * 20.0, (i / 20) as f64 * 20.0, 20.0, 20.0);
            s.add("", Depth::Front, Shape::Icon { at, icon, color: Role::Ink.full() });
        }
        let svg = layers_core::scene::svg(&s, Rect::new(0.0, 0.0, 400.0, 400.0), "", "", "x", Paint::Theme(&THEMES[0]));
        for bad in ["<script", "<style", "<image", "<foreignObject", "http:", "https:", " on", "~"] {
            assert!(!svg[60..].contains(bad), "{bad}");
        }
        let picture = tiny_skia::Pixmap::decode_png(&png(&svg, 1.0, 400).unwrap()).unwrap();
        let paper = picture.pixel(399, 399).filter(|_| page.len() < 400);
        for (i, icon) in page.iter().enumerate() {
            let at = |k: usize| picture.pixel((i % 20 * 20 + k % 20) as u32, (i / 20 * 20 + k / 20) as u32).unwrap();
            let first = paper.unwrap_or_else(|| at(0));
            assert!((0..400).any(|k| at(k) != first), "{} cannot be seen", icon.id());
        }
    }
}

/// Two texts of which one covers the other.
fn on_each_other(s: &Scene) -> Option<(String, String)> {
    let all: Vec<_> = s.items.iter().filter(|i| i.depth != Depth::Back).filter_map(|i| if let Shape::Text { text, .. } = &i.shape { Some((text, i.shape.bounds().grow(-1.0))) } else { None }).collect();
    all.iter().enumerate().find_map(|(i, a)| all[i + 1..].iter().find(|b| a.1.meets(&b.1)).map(|b| (a.0.clone(), b.0.clone())))
}

/// `what`: 1 is texts and a little of the numbers, 2 is all but texts, 3 is everything.
/// The example with other texts, fewer and more parts, and other numbers. Sometimes it is wrong then, like what an agent sends.
fn change(v: &mut Value, name: &str, what: usize, d: &mut Dice) {
    match v {
        Value::Array(all) => {
            while what != 1 && all.len() > 1 && d.next(6) == 0 {
                all.remove(d.next(all.len()));
            }
            if what != 1 && !all.is_empty() && d.next(4) == 0 {
                let mut more = all[d.next(all.len())].clone();
                if let Some(k) = more.get_mut("key") {
                    *k = json!(format!("new{}", d.next(1000)));
                }
                all.insert(d.next(all.len() + 1), more);
            }
            all.iter_mut().for_each(|v| change(v, name, what, d));
        }
        Value::Object(all) => {
            for (k, v) in all.iter_mut() {
                change(v, k, what, d);
            }
        }
        Value::String(t) => {
            let text = ["name", "detail", "text", "label", "title", "problem", "effect", "writes", "tool", "input", "output", "tag", "role", "unit", "note", "phase", "value", "low", "high", "before", "after", "version", "was"].contains(&name);
            // These are keys in some types.
            let text = text && !(["role", "after"].contains(&name) && t.chars().all(|c| c.is_ascii_lowercase()));
            if what != 2 && text && d.next(3) == 0 {
                *t = d.text();
            }
        }
        Value::Bool(b) => *b ^= d.next(5) == 0,
        Value::Number(n) if what == 1 && d.next(4) == 0 => {
            let n = n.as_f64().unwrap();
            let less = n * [0.8, 0.9, 1.0][d.next(3)];
            *v = json!(if n.fract() == 0.0 { less.round() } else { less });
        }
        Value::Number(n) if what > 1 && d.next(4) == 0 => {
            let n = n.as_f64().unwrap();
            *v = [json!(0), json!(-n), json!(n * 1000.0), json!(n / 7.0), json!(n + 1.0), json!(n * 0.5)][d.next(6)].clone();
        }
        _ => {}
    }
}
#[test]
fn changed_examples_never_break_anything() {
    let only = env::var("ONLY").unwrap_or_default();
    let mut bad = vec![];
    for t in TYPES.iter().filter(|t| t.key().contains(&only)) {
        let mut d = Dice(17);
        let (mut fine, mut covered, mut first) = (0, 0, None);
        for i in 0..300 {
            let mut data: Value = serde_json::from_str(t.example).unwrap();
            for _ in 0..1 + d.next(3) {
                change(&mut data, "", 1 + i % 3, &mut d);
            }
            let one = match draw(t.id, &data) {
                Ok(one) => one,
                Err(e) => {
                    assert!(!e.why.is_empty(), "{}: {e:?}", t.key());
                    if env::var("SAVE").is_ok() && !only.is_empty() { println!("{i} {}: {}", e.at, e.why); }
                    continue;
                }
            };
            fine += 1;
            let text = svg(&one);
            assert_eq!(text, svg(&good(t.id, data.clone())), "{} {i} is not the same twice", t.key());
            assert!(!text.contains("NaN") && !text.contains("inf") && !text.contains("<b>") && !text.contains('\u{0}'), "{} {i}: {data}", t.key());
            assert!(one.view.w < 30_000.0 && one.view.h < 30_000.0, "{} {i} is too large: {:?}", t.key(), one.view);
            for x in &one.scene.items {
                let at = x.shape.bounds();
                assert!(one.view.holds(&at) && at.w >= 0.0 && at.h >= 0.0, "{} {i}: {x:?} is outside of {:?}\n{data}", t.key(), one.view);
            }
            if let Some(pair) = on_each_other(&one.scene).filter(|_| !one.findings().iter().any(|f| ["name_covers", "labels_meet", "label_on_box"].contains(&&*f.code))) {
                covered += 1;
                first.get_or_insert((i, pair, data.clone()));
            }
            if i % 40 == 0 {
                assert!(png(&one.svg("T", "", "x", Paint::Theme(&THEMES[1])), 1.0, 2000).is_some(), "{} {i} has no picture", t.key());
            }
        }
        if fine < 40 || covered > 0 {
            bad.push(format!("{}: {fine} could be drawn, texts on each other in {covered}, e.g. {:?}", t.key(), first.as_ref().map(|f| (f.0, &f.1))));
                if let (Ok(to), Some((i, _, data))) = (env::var("SAVE"), &first) {
                    fs::write(format!("{to}/{}-{i}.json", t.key()), data.to_string()).unwrap();
                }
        }
    }
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn the_guide_describes_every_field() {
    for t in TYPES {
        let text = t.schema().to_string();
        assert!(!t.rules.is_empty() && !t.about.is_empty() && text.contains("properties"), "{}", t.key());
        assert!(!text.contains("int64"), "{}: only plain numbers", t.key());
    }
}

#[test]
fn errors_say_where_and_what() {
    let e = wrong("nothing", json!({}));
    assert_eq!(e.at, "type");
    let e = wrong("architecture", json!({ "nodes": [{ "key": "a", "name": "A" }], "arrows": [{ "from": "a", "to": "b" }] }));
    assert_eq!((&*e.at, &*e.why), ("arrows[0].to", "There is nothing with the key \"b\". The keys are: a."));
    let e = wrong("architecture", json!({ "nodes": [{ "key": "a", "name": "A", "color": "red" }] }));
    assert!(e.at.starts_with("nodes[0]") && e.why.contains("color"), "{e:?}");
    for (kind, at, data) in [
        ("architecture", "nodes", json!({ "nodes": [] })),
        ("architecture", "nodes[1].key", json!({ "nodes": [{ "key": "a", "name": "" }, { "key": "a", "name": "" }] })),
        ("architecture", "groups[0].group", json!({ "nodes": [{ "key": "a", "name": "" }], "groups": [{ "key": "g", "name": "", "group": "h" }, { "key": "h", "name": "", "group": "g" }] })),
        ("architecture", "arrows[0]", json!({ "nodes": [{ "key": "a", "name": "", "group": "g" }], "groups": [{ "key": "g", "name": "" }], "arrows": [{ "from": "g", "to": "a" }] })),
        ("architecture", "arrows[1]", json!({ "nodes": [{ "key": "a", "name": "" }, { "key": "b", "name": "" }], "arrows": [{ "from": "a", "to": "b" }, { "from": "a", "to": "b" }] })),
        ("swimlane", "steps[0].lane", json!({ "lanes": [{ "key": "l", "name": "" }], "steps": [{ "key": "s", "lane": "x", "name": "" }] })),
        ("sequence", "steps[0].message.to", json!({ "actors": [{ "key": "a", "name": "" }], "steps": [{ "message": { "key": "m", "from": "a", "to": "b", "text": "" } }] })),
        ("sequence", "steps[0].frame.parts", json!({ "actors": [{ "key": "a", "name": "" }], "steps": [{ "frame": { "key": "f", "kind": "alt", "parts": [] } }] })),
        ("quadrant", "items[0].x", json!({ "x": { "low": "", "high": "" }, "y": { "low": "", "high": "" }, "items": [{ "key": "a", "name": "", "x": 1.1, "y": 0 }] })),
        ("bar", "bars[0].value", json!({ "bars": [{ "key": "a", "name": "", "value": 1e300 }] })),
        ("exploded", "parts[0].width", json!({ "parts": [{ "key": "a", "name": "", "width": 0 }] })),
        ("exploded", "parts[0].top[0]", json!({ "parts": [{ "key": "a", "name": "", "top": [{ "width": 500, "depth": 5 }] }] })),
    ] {
        assert_eq!(wrong(kind, data).at, at, "{kind}");
    }
}

#[test]
fn each_finding_has_a_reason() {
    let node = |k: &str| json!({ "key": k, "name": k });
    let has = |kind: &str, code: &str, data: Value| {
        let d = good(kind, data);
        assert!(codes(&d).contains(&code), "{kind} without {code}: {:?}", d.findings());
    };
    let axes = |items: Value| json!({ "x": { "low": "", "high": "" }, "y": { "low": "", "high": "" }, "items": items });
    has("architecture", "empty_group", json!({ "nodes": [node("a")], "groups": [{ "key": "g", "name": "G" }] }));
    has("architecture", "too_much", json!({ "nodes": (0..16).map(|i| node(&format!("n{i}"))).collect::<Vec<_>>() }));
    has("architecture", "too_many_important", json!({ "nodes": (0..3).map(|i| json!({ "key": format!("n{i}"), "name": "", "important": true })).collect::<Vec<_>>() }));
    has("architecture", "text_cut", json!({ "nodes": [{ "key": "a", "name": "word ".repeat(40) }] }));
    has("architecture", "letters", json!({ "nodes": [{ "key": "a", "name": "支付" }] }));
    has("architecture", "simple_layout", json!({ "nodes": (0..301).map(|i| node(&format!("n{i}"))).collect::<Vec<_>>() }));
    has("swimlane", "empty_lane", json!({ "lanes": [{ "key": "l", "name": "" }, { "key": "m", "name": "M" }], "steps": [{ "key": "s", "lane": "l", "name": "" }] }));
    has("sequence", "silent_actor", json!({ "actors": [node("a"), node("b")], "steps": [{ "message": { "key": "m", "from": "a", "to": "a", "text": "" } }] }));
    has("quadrant", "on_the_line", axes(json!([{ "key": "a", "name": "A", "x": 0.5, "y": 0.1 }])));
    has("quadrant", "same_place", axes(json!([{ "key": "a", "name": "A", "x": 0.2, "y": 0.1 }, { "key": "b", "name": "B", "x": 0.2, "y": 0.1 }])));
    has("quadrant", "name_covers", axes((0..30).map(|i| json!({ "key": format!("{i}"), "name": "A rather long name", "x": 0.2 + f64::from(i % 6) * 0.02, "y": 0.2 + f64::from(i / 6) * 0.03 })).collect()));
    has("exploded", "parts_meet", json!({ "parts": [{ "key": "a", "name": "A" }, { "key": "b", "name": "B", "beside": true }] }));

    // Those about the drawing itself, on one that is made to be bad.
    use layers_core::{scene::{Head, Wire, p, stroke}, theme::Color};
    let mut s = Scene::default();
    let block = |x: f64, w: f64, h: f64| Shape::Rect { at: Rect::new(x, 0.0, w, h), round: 0.0, fill: Some(Color(Role::Ink, 1.0)), stroke: None };
    let line = |points: Vec<_>| Shape::Wire(Wire { points, stroke: stroke(Role::Ink.full(), 1.0).unwrap(), head: Head::Full, hops: vec![], from: "a".into(), to: "c".into() });
    s.add_as("a", Depth::Box, What::Box, block(0.0, 50.0, 50.0));
    s.add_as("b", Depth::Box, What::Box, block(40.0, 50.0, 50.0));
    s.add_as("c", Depth::Box, What::Box, block(200.0, 50.0, 50.0));
    s.add("w", Depth::Wire, line(vec![p(50.0, 25.0), p(200.0, 25.0)]));
    s.add("v", Depth::Wire, line(vec![p(50.0, 25.0), p(200.0, 25.0)]));
    s.add_as("w", Depth::Label, What::Label, block(60.0, 80.0, 40.0));
    s.add_as("v", Depth::Label, What::Label, block(120.0, 20.0, 40.0));
    look(&mut s);
    let found: Vec<&str> = s.findings.iter().map(|f| f.code).collect();
    for code in ["boxes_meet", "label_on_box", "labels_meet", "label_on_arrow", "arrow_through_box", "arrows_meet"] {
        assert!(found.contains(&code), "{code} is missing in {found:?}");
    }
}

/// Everything an agent could send that is allowed.
fn random(kind: &str, d: &mut Dice) -> Value {
    let key = |i: usize| format!("k{i}");
    let weights = ["normal", "call", "weak"];
    let arrows = |d: &mut Dice, n: usize, count: usize, texts: bool| {
        let all = (0..count).filter_map(|i| {
            let (a, b) = (d.next(n), d.next(n));
            let label = if texts { d.text().chars().take(60).collect() } else { ["", "HTTP", "query"][d.next(3)].to_string() };
            (a != b).then(|| json!({ "key": format!("a{i}"), "from": key(a), "to": key(b), "label": label, "kind": weights[d.next(3)], "important": d.next(9) == 0 }))
        });
        all.collect::<Vec<_>>()
    };
    const ICONS: [&str; 6] = ["aws/lambda", "azure/openai", "gcp/pubsub", "logo/kafka", "logo/aws", "general/user"];
    let icon = |d: &mut Dice| if d.next(2) == 0 { json!(ICONS[d.next(6)]) } else { Value::Null };
    match kind {
        "architecture" => {
            let (n, g) = (1 + d.next(14), d.next(4));
            let group = |d: &mut Dice, below: usize| if below > 0 && d.next(3) > 0 { json!(format!("g{}", d.next(below))) } else { Value::Null };
            let groups: Vec<_> = (0..g).map(|i| json!({ "key": format!("g{i}"), "name": d.short(), "icon": icon(d), "group": group(d, i) })).collect();
            let nodes: Vec<_> = (0..n).map(|i| json!({ "key": key(i), "name": d.text(), "detail": d.text(), "tag": (["", "API", "DB"][d.next(3)]), "kind": (["service", "store", "external", "optional"][d.next(4)]), "icon": icon(d), "group": group(d, g) })).collect();
            let count = d.next(n + 4);
            json!({ "direction": (["right", "down"][d.next(2)]), "nodes": nodes, "groups": groups, "arrows": arrows(d, n, count, true) })
        }
        "swimlane" => {
            let (n, l) = (1 + d.next(14), 1 + d.next(5));
            let steps: Vec<_> = (0..n).map(|i| json!({ "key": key(i), "lane": format!("l{}", d.next(l)), "name": d.text(), "detail": d.text(), "icon": icon(d) })).collect();
            let count = d.next(n + 3);
            json!({ "lanes": (0..l).map(|i| json!({ "key": format!("l{i}"), "name": d.short() })).collect::<Vec<_>>(), "steps": steps, "arrows": arrows(d, n, count, true) })
        }
        "sequence" => {
            let n = 1 + d.next(6);
            let mut id = 0;
            fn steps(d: &mut Dice, n: usize, id: &mut usize, deep: usize) -> Vec<Value> {
                (0..1 + d.next(5)).map(|_| {
                    *id += 1;
                    let me = *id;
                    if deep < 3 && d.next(4) == 0 {
                        let kind = d.next(3);
                        let parts: Vec<_> = (0..if kind == 0 { 2 + d.next(3) } else { 1 }).map(|_| json!({ "when": d.short(), "steps": steps(d, n, id, deep + 1) })).collect();
                        json!({ "frame": { "key": format!("f{me}"), "kind": (["alt", "opt", "loop"][kind]), "parts": parts } })
                    } else {
                        json!({ "message": { "key": format!("m{me}"), "from": format!("k{}", d.next(n)), "to": format!("k{}", d.next(n)), "text": d.short(), "kind": (["call", "return", "async"][d.next(3)]) } })
                    }
                }).collect()
            }
            let steps = steps(d, n, &mut id, 0);
            json!({ "actors": (0..n).map(|i| json!({ "key": key(i), "name": d.short(), "detail": d.short(), "icon": icon(d) })).collect::<Vec<_>>(), "steps": steps })
        }
        "quadrant" => {
            let items: Vec<_> = (0..1 + d.next(20)).map(|i| json!({ "key": key(i), "name": d.short(), "x": d.next(101) as f64 / 100.0, "y": d.next(101) as f64 / 100.0 })).collect();
            json!({ "x": { "low": d.text().chars().take(40).collect::<String>(), "high": "" }, "y": { "low": "", "high": "Y" }, "fields": { "top_left": "Do", "important": "bottom_right" }, "items": items })
        }
        "bar" => {
            let size = 10_f64.powi(d.next(12) as i32 - 5);
            let bars: Vec<_> = (0..1 + d.next(20)).map(|i| json!({ "key": key(i), "name": d.short(), "value": (d.next(2001) as f64 - 700.0) * size })).collect();
            json!({ "unit": d.text().chars().take(60).collect::<String>(), "direction": (["up", "across"][d.next(2)]), "bars": bars })
        }
        "exploded" => {
            let parts: Vec<_> = (0..1 + d.next(6)).map(|i| {
                let (w, h) = (20 + d.next(300), 20 + d.next(300));
                json!({ "key": key(i), "name": d.text().chars().take(60).collect::<String>(), "detail": d.text().chars().take(100).collect::<String>(), "width": w, "depth": h, "height": 2 + d.next(60), "round": d.next(200), "beside": i > 0 && d.next(3) == 0, "x": d.next(100) as f64 - 50.0, "top": [{ "width": w / 2, "depth": h / 2, "round": d.next(9) }] })
            }).collect();
            json!({ "parts": parts })
        }
        other => panic!("{other} has no random data"),
    }
}

#[test]
fn random_data_never_break_anything() {
    for t in ["architecture", "swimlane", "sequence", "quadrant", "bar", "exploded"].map(|k| TYPES.iter().find(|t| t.key() == k).unwrap()) {
        let mut d = Dice(7);
        for i in 0..150 {
            let data = random(t.id, &mut d);
            let one = good(t.id, data.clone());
            let text = svg(&one);
            assert_eq!(text, svg(&good(t.id, data.clone())), "{} {i} is not the same twice", t.id);
            assert!(!text.contains("NaN") && !text.contains("inf\"") && !text.contains("<b>") && !text.contains('\u{0}'), "{} {i}: {data}", t.id);
            for x in &one.scene.items {
                assert!(one.view.holds(&x.shape.bounds()), "{} {i}: {x:?} is outside of {:?}", t.id, one.view);
            }
            if i % 15 == 0 {
                let real = one.svg("T", "", "x", Paint::Theme(&THEMES[1]));
                assert!(png(&real, 1.0, 2000).is_some(), "{} {i} has no picture", t.id);
            }
        }
    }
}

/// What makes a drawing wrong rather than only not nice.
#[test]
fn boxes_and_arrows_never_get_in_each_others_way() {
    let bad = ["boxes_meet", "arrow_through_box", "arrows_meet"];
    for kind in ["architecture", "swimlane"] {
        let mut d = Dice(3);
        let mut worse = 0;
        for i in 0..300 {
            let data = random(kind, &mut d);
            let one = good(kind, data.clone());
            let found: Vec<_> = one.findings().iter().filter(|f| bad.contains(&f.code)).collect();
            if !found.is_empty() {
                worse += 1;
                println!("{kind} {i}: {found:?}");
            }
            for x in &one.scene.items {
                if let Shape::Wire(w) = &x.shape {
                    assert!(w.points.windows(2).all(|p| (p[0].x - p[1].x).abs() < 0.01 || (p[0].y - p[1].y).abs() < 0.01), "{kind} {i} has an arrow that is not straight: {:?}", w.points);
                }
            }
        }
        println!("{kind}: {worse} of 300");
        // In a very tangled swimlane two arrows sometimes find no free way: 45 of 6000 on 26 December 2026, with or without icons. The
        // agent gets a finding then.
        assert!(worse <= if kind == "swimlane" { 3 } else { 0 }, "{kind}: {worse}");
    }
}

#[test]
fn arrows_begin_and_end_at_their_boxes() {
    for kind in ["architecture", "swimlane"] {
        let mut d = Dice(11);
        for i in 0..150 {
            let one = good(kind, random(kind, &mut d));
            let all = boxes(&one.scene);
            for x in &one.scene.items {
                let Shape::Wire(w) = &x.shape else { continue };
                for (at, end) in [(w.points[0], &w.from), (w.points[w.points.len() - 1], &w.to)] {
                    let b = all.iter().find(|b| b.0 == *end).unwrap().1;
                    let edge = [(at.x - b.x).abs(), (at.x - b.right()).abs(), (at.y - b.y).abs(), (at.y - b.bottom()).abs()].into_iter().fold(f64::MAX, f64::min);
                    assert!(b.grow(0.6).holds(&Rect::new(at.x, at.y, 0.0, 0.0)) && edge < 0.6, "{kind} {i}: {} is not at {end} {b:?} {at:?}", x.part);
                }
            }
        }
    }
}

#[test]
fn harmful_text_stays_text() {
    let evil = "</text><script>alert(1)</script>\" onload=\"x";
    let d = good("architecture", json!({ "nodes": [{ "key": evil, "name": evil, "detail": evil }], "groups": [] }));
    let text = d.svg(evil, evil, evil, Paint::Theme(&THEMES[0]));
    assert!(!text.contains("<script") && !text.contains("\" onload") && text.contains("&lt;script&gt;"));
}

#[test]
fn every_theme_can_be_read() {
    let part = |c: &str, i: usize| f64::from(u8::from_str_radix(&c[1 + 2 * i..3 + 2 * i], 16).unwrap()) / 255.0;
    let light = |c: &str| {
        let v: Vec<f64> = (0..3).map(|i| part(c, i)).map(|v| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) }).collect();
        0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    };
    for t in &THEMES {
        for role in [Role::Ink, Role::Muted, Role::Soft, Role::Accent, Role::Link] {
            let (a, b) = (light(t.color(role)), light(t.color(Role::Paper)));
            let ratio = (a.max(b) + 0.05) / (a.min(b) + 0.05);
            assert!(ratio >= 4.5, "{} on paper in {}: {ratio:.2}", role.name(), t.id);
        }
    }
    assert!(ROLES.iter().enumerate().all(|(i, r)| r.0 as usize == i));
}

/// One box more should not throw everything around. It cannot be avoided completely: on 26 December 2026 it was 81% for these graphs,
/// which are more tangled than real ones. Forcing the order gives 86%, but almost four times as many crossings.
#[test]
fn a_small_change_keeps_the_order() {
    let mut d = Dice(5);
    let (mut kept, mut all) = (0, 0);
    for _ in 0..100 {
        let mut data = random("architecture", &mut d);
        let before = boxes(&good("architecture", data.clone()).scene);
        data["nodes"].as_array_mut().unwrap().push(json!({ "key": "new", "name": "New" }));
        data["arrows"].as_array_mut().unwrap().push(json!({ "key": "newer", "from": "k0", "to": "new" }));
        let after = boxes(&good("architecture", data).scene);
        let find = |k: &str| after.iter().find(|a| a.0 == k).unwrap().1.middle();
        for (i, (a, x)) in before.iter().enumerate() {
            for (b, y) in &before[i + 1..] {
                // Whether two boxes still are on the same side of each other.
                let (x, y, v, w) = (x.middle(), y.middle(), find(a), find(b));
                let same = |a: f64, b: f64, c: f64, d: f64| (b - a).abs() < 30.0 || (b - a).signum() == (d - c).signum();
                all += 1;
                kept += usize::from(same(x.x, y.x, v.x, w.x) && same(x.y, y.y, v.y, w.y));
            }
        }
    }
    println!("{kept} of {all} pairs keep their order");
    assert!(kept * 100 >= all * 80, "only {kept} of {all}");
}

#[test]
fn the_largest_allowed_data_work() {
    // 100 groups inside each other, and many arrows between few boxes.
    let groups: Vec<_> = (0..100).map(|i| json!({ "key": format!("g{i}"), "name": "G", "group": if i > 0 { json!(format!("g{}", i - 1)) } else { Value::Null } })).collect();
    let nodes: Vec<_> = (0..200).map(|i| json!({ "key": format!("n{i}"), "name": "N", "group": format!("g{}", i % 100) })).collect();
    let arrows: Vec<_> = (0..200).map(|i| json!({ "key": format!("a{i}"), "from": format!("n{i}"), "to": format!("n{}", (i * 7 + 1) % 200) })).filter(|a| a["from"] != a["to"]).collect();
    good("architecture", json!({ "nodes": nodes, "groups": groups, "arrows": arrows }));
    let steps: Vec<_> = (0..200).map(|i| json!({ "key": format!("s{i}"), "lane": format!("l{}", i % 20), "name": "S" })).collect();
    let arrows: Vec<_> = (0..200).map(|i| json!({ "key": format!("a{i}"), "from": format!("s{i}"), "to": format!("s{}", (i + 3) % 200) })).collect();
    let start = std::time::Instant::now();
    good("swimlane", json!({ "lanes": (0..20).map(|i| json!({ "key": format!("l{i}"), "name": "L" })).collect::<Vec<_>>(), "steps": steps, "arrows": arrows }));
    println!("200 steps with 200 arrows took {:?}", start.elapsed());
    assert!(start.elapsed().as_secs() < 10);
}

#[test]
fn texts_of_bars_do_not_touch() {
    let bars: Vec<_> = (0..12).map(|i| json!({ "key": format!("b{i}"), "name": format!("Name {i}"), "value": f64::from(i - 6) * 1_234_567.25 })).collect();
    for direction in ["up", "across"] {
        let d = good("bar", json!({ "direction": direction, "bars": bars }));
        let texts: Vec<_> = d.scene.items.iter().filter(|i| !i.part.is_empty() && matches!(i.shape, Shape::Text { .. })).map(|i| i.shape.bounds()).collect();
        for (i, a) in texts.iter().enumerate() {
            assert!(texts[i + 1..].iter().all(|b| !a.meets(b)), "{direction}: {a:?}");
        }
    }
}
