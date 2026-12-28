use agent_core::{
    Call, End, Entry, Image, Item, Message, ModelInfo, Origin, Output, Part, Reply, ToolInfo,
    context::{Shorten, estimate, max_output, messages, shorten, summary_request},
    testing::check_messages,
};
use serde_json::{Map, json};

fn list(items: Vec<Item>) -> Vec<Entry> {
    (1..).zip(items).map(|(n, item)| Entry { n, at: 0, item }).collect()
}
fn text(t: &str) -> Part {
    Part::Text { text: t.into() }
}
fn user(t: &str) -> Item {
    Item::User { parts: vec![text(t)], from: Origin::Person }
}
fn call(id: &str) -> Call {
    Call { id: id.into(), name: "read".into(), input: "{\"a\":1}".into(), more: Map::new() }
}
fn reply(t: &str, calls: &[&str]) -> Item {
    Item::Reply(Reply { model: "m".into(), text: t.into(), calls: calls.iter().map(|c| call(c)).collect(), ..Reply::default() })
}
fn started(call: &str) -> Item {
    Item::Started { call: call.into() }
}
fn result(call: &str, t: &str) -> Item {
    Item::Result { call: call.into(), output: Output::text(t) }
}
fn done() -> Item {
    Item::End { end: End::Done }
}
/// Checked, and short: `u:text`, `a:text`, `id=text`, with `!` for a failed one.
fn seen(e: &[Entry]) -> Vec<String> {
    let all = messages(e, "m");
    check_messages(&all, "m").unwrap_or_else(|why| panic!("{why}\n{all:#?}"));
    all.iter().map(show).collect()
}
fn show(m: &Message) -> String {
    match m {
        Message::User(p) => format!("u:{}", p.iter().map(|p| if let Part::Text { text } = p { text } else { "[image]" }).collect::<Vec<_>>().join("|")),
        Message::Reply(r) => format!("a:{}", r.text),
        Message::Result { call, text, failed, .. } => format!("{call}={}{text}", if *failed { "!" } else { "" }),
    }
}
fn info(context: u64) -> ModelInfo {
    ModelInfo { context: Some(context), ..ModelInfo::default() }
}
fn size(e: &[Entry]) -> u64 {
    estimate("", &[], &messages(e, "m"))
}
const UNKNOWN: &str = "Unknown: the program was stopped while this ran. Check before doing it again.";

#[test]
fn every_call_has_a_result_after_a_crash() {
    let e = list(vec![user("go"), reply("", &["a", "b", "c"]), started("a"), result("a", "1"), started("b")]);
    let expected = ["u:go".into(), "a:".into(), "a=1".into(), format!("b=!{UNKNOWN}"), "c=!It was not run.".into()];
    assert_eq!(seen(&e), expected);
    // At each earlier point it is valid too.
    for n in 1..e.len() {
        seen(&e[..n]);
    }
}

#[test]
fn results_are_put_in_order_and_the_first_counts() {
    let e = list(vec![user("go"), reply("", &["a", "b"]), result("b", "2"), result("nobody", "x"), user("more"), result("a", "1"), result("a", "again"), reply("ok", &[])]);
    assert_eq!(seen(&e), ["u:go", "a:", "a=1", "b=2", "u:more", "a:ok"]);
}

#[test]
fn the_same_id_in_two_replies() {
    let e = list(vec![user("go"), reply("", &["a", "a"]), result("a", "1"), result("a", "2"), reply("", &["a"]), started("a"), result("a", "3")]);
    assert_eq!(seen(&e), ["u:go", "a:", "a=1", "a_2_1=2", "a:", "a_5_0=3"]);
    // One left open does not get the result of the next.
    let e = list(vec![user("go"), reply("", &["a"]), reply("", &["a"]), result("a", "3")]);
    assert_eq!(seen(&e), ["u:go", "a:", "a=!It was not run.", "a:", "a_3_0=3"]);
}

#[test]
fn wrong_input_stays_valid() {
    let mut calls = vec![call("a"), call("b"), call("c"), call(""), call("e")];
    calls[0].input = "{\"cut".into();
    calls[1].input = "[1]".into();
    calls[2].input = " ".into();
    calls[4].name = "no such tool!".into();
    let e = list(vec![user("go"), Item::Reply(Reply { model: "m".into(), calls, ..Reply::default() }), result("b", "told")]);
    let expected = ["u:go", "a:", "a=!The input was not a JSON object. It was not run.", "b=told", "c=!It was not run.", "call_2_3=!It was not run.", "e=!It was not run."];
    assert_eq!(seen(&e), expected);
    let Message::Reply(r) = &messages(&e, "m")[1] else { panic!() };
    assert_eq!(r.calls.iter().map(|c| (&*c.name, &*c.input)).collect::<Vec<_>>(), [("read", "{}"), ("read", "{}"), ("read", "{}"), ("read", "{\"a\":1}"), ("no_such_tool_", "{\"a\":1}")]);
}

#[test]
fn what_providers_refuse_is_left_out() {
    let thought = Item::Reply(Reply { model: "m".into(), thinking: "hm".into(), ..Reply::default() });
    let empty = Item::User { parts: vec![], from: Origin::Person };
    let blank = Item::User { parts: vec![text(" "), text("x")], from: Origin::Person };
    assert_eq!(seen(&list(vec![empty, thought, blank, reply("ok", &[])])), ["u:(empty message)", "u:x", "a:ok"]);
    // A list that starts in the middle.
    assert_eq!(seen(&list(vec![result("a", "1"), reply("ok", &[])])), ["u:(empty message)", "a:ok"]);
    assert_eq!(messages(&[], "m"), []);
}

#[test]
fn signed_thinking_only_goes_to_its_own_model() {
    let more: Map<_, _> = [("thinking_blocks".to_string(), json!([{ "signature": "s" }]))].into_iter().collect();
    let mut c = call("a");
    c.more = more.clone();
    let r = Reply { model: "m".into(), text: "x".into(), thinking: "hm".into(), calls: vec![c], more, ..Reply::default() };
    let e = list(vec![user("go"), Item::Reply(r.clone()), result("a", "1")]);
    assert_eq!(messages(&e, "m")[1], Message::Reply(r));
    let other = messages(&e, "other");
    check_messages(&other, "other").unwrap();
    let Message::Reply(r) = &other[1] else { panic!() };
    assert_eq!((&*r.thinking, r.more.len(), r.calls[0].more.len(), &*r.text), ("", 0, 0, "x"));
}

#[test]
fn cleared_results_are_short_and_have_no_images() {
    let long = "x".repeat(500);
    let image = Image { kind: "image/png".into(), data: "AAAA".into() };
    let pictures = Item::Result { call: "b".into(), output: Output { text: "ok".into(), images: vec![image], ..Output::default() } };
    let e = list(vec![user("go"), reply("", &["a", "b", "c"]), result("a", &long), pictures, result("c", "short"), reply("", &["d"]), result("d", &long), Item::Cleared { upto: 5 }]);
    let s = seen(&e);
    assert!(s[2].starts_with("a=[This old result") && s[3].starts_with("b=[This old result"), "{s:?}");
    assert_eq!((&*s[4], &s[6]), ("c=short", &format!("d={long}")));
    assert!(matches!(&messages(&e, "m")[3], Message::Result { images, .. } if images.is_empty()));
}

#[test]
fn a_summary_stands_for_the_start() {
    let mut items = vec![user("one"), reply("1", &[]), done(), user("two"), reply("", &["a"]), result("a", "1"), reply("", &["b"]), result("b", "2")];
    // The turn of "two" is still open, and its request is in the summary.
    items.push(Item::Summary { upto: 6, text: "S".into() });
    let s = seen(&list(items.clone()));
    assert!(s[0].starts_with("u:The conversation became too long.") && s[0].ends_with("\n\nS"), "{s:?}");
    assert!(s[1].starts_with("u:This is the request") && s[1].ends_with("|two"), "{s:?}");
    assert_eq!(s[2..], ["a:", "b=2"]);
    // The start stays the same when the turn is over.
    items.extend([reply("ok", &[]), done(), user("three")]);
    let later = seen(&list(items.clone()));
    assert_eq!(later[..4], s);
    assert_eq!(later[4..], ["a:ok", "u:three"]);
    // Only the newest counts, and here the turn was over.
    items.push(Item::Summary { upto: 11, text: "T".into() });
    let s = seen(&list(items));
    assert!(s[0].ends_with("T"));
    assert_eq!(s[1..], ["u:three"]);
}

#[test]
fn a_summary_does_not_repeat_a_request_that_is_still_there() {
    let e = list(vec![user("one"), reply("1", &[]), done(), user("two"), reply("2", &[]), Item::Summary { upto: 3, text: "S".into() }]);
    assert_eq!(seen(&e)[1..], ["u:two", "a:2"]);
}

#[test]
fn a_request_that_is_the_last_one_summarised_is_repeated() {
    let e = list(vec![user("one"), reply("1", &[]), done(), user("two"), Item::Summary { upto: 4, text: "S".into() }]);
    assert!(seen(&e)[1].ends_with("|two"));
}

#[test]
fn results_of_the_last_two_replies_stay_however_long_they_are() {
    let mut items = long(10);
    for id in ["x", "y"] {
        items.extend([reply("", &[id]), result(id, &"x".repeat(9000))]);
    }
    let e = list(items);
    // An eighth of the context is less than the last result.
    assert_eq!(shorten(&e, size(&e), None, &info(18_000), false), Shorten::Clear { upto: 21 });
}

#[test]
fn a_result_that_was_saved_late_stays_with_its_reply() {
    let e = list(vec![user("a"), reply(&"x".repeat(30_000), &["a"]), user("b"), result("a", "1"), reply("ok", &[]), user("c")]);
    assert_eq!(shorten(&e, size(&e), None, &info(100_000), true), Shorten::Summarise { upto: 4 });
}

/// Results of 1000 tokens each.
fn long(replies: usize) -> Vec<Item> {
    let mut items = vec![user("go")];
    for i in 0..replies {
        items.extend([reply("", &[&*format!("c{i}")]), result(&format!("c{i}"), &"x".repeat(3000))]);
    }
    items
}

#[test]
fn nothing_is_shortened_while_it_fits() {
    let e = list(long(20));
    assert_eq!(shorten(&e, size(&e), None, &info(100_000), false), Shorten::No);
    assert_eq!(shorten(&e, size(&e), None, &ModelInfo::default(), false), Shorten::No);
    // Less than a fifth is left.
    assert_ne!(shorten(&e, size(&e), None, &info(size(&e) * 10 / 9), false), Shorten::No);
    // Or not enough for the reply.
    let reply = ModelInfo { context: Some(size(&e) * 10 / 7), max_output: Some(20_000), sees_images: false, thinks: false };
    assert_ne!(shorten(&e, size(&e), None, &reply, false), Shorten::No);
    assert_eq!(shorten(&e, size(&e), None, &info(size(&e) * 10 / 7), false), Shorten::No);
    // Unknown sizes count as 128,000.
    let e = list(long(110));
    assert_ne!(shorten(&e, size(&e), None, &ModelInfo::default(), false), Shorten::No);
}

#[test]
fn what_the_provider_counted_is_better_than_a_guess() {
    let e = list(long(20));
    let last = e.last().unwrap().n;
    assert_ne!(shorten(&e, size(&e), Some((99_000, last)), &info(100_000), false), Shorten::No);
    assert_eq!(shorten(&e, 90_000, Some((21_000, last)), &info(100_000), false), Shorten::No);
    // Results that came later are added: 79,500 and two of them.
    assert_ne!(shorten(&e, size(&e), Some((79_500, last - 4)), &info(100_000), false), Shorten::No);
    // Once something was left out, the old count is worth nothing.
    let mut e = e;
    e.push(Entry { n: last + 1, at: 0, item: Item::Cleared { upto: 10 } });
    assert_eq!(shorten(&e, size(&e), Some((99_000, last)), &info(100_000), false), Shorten::No);
}

#[test]
fn old_results_go_first_and_the_last_ones_stay() {
    let e = list(long(20));
    let Shorten::Clear { upto } = shorten(&e, size(&e), None, &info(size(&e)), false) else { panic!() };
    assert!((20..=37).contains(&upto), "{upto}");
    let mut e = e;
    e.push(Entry { n: 42, at: 0, item: Item::Cleared { upto } });
    let s = seen(&e);
    assert!(s[2].contains("left out") && !s[38].contains("left out") && !s[40].contains("left out"));
}

#[test]
fn otherwise_a_summary() {
    // Nothing but texts, so clearing does not help.
    let mut items = vec![];
    for i in 0..20 {
        items.extend([user(&format!("q{i}")), reply(&"x".repeat(3000), &[]), done()]);
    }
    items.push(user("now"));
    let e = list(items);
    let Shorten::Summarise { upto } = shorten(&e, size(&e), None, &info(size(&e)), false) else { panic!() };
    assert!((20..60).contains(&upto), "{upto}");
    let mut e = e;
    e.push(Entry { n: 62, at: 0, item: Item::Summary { upto, text: "S".into() } });
    assert_eq!(seen(&e).last().unwrap(), "u:now");
    assert_eq!(shorten(&e, size(&e), None, &info(20_000), false), Shorten::No);
}

#[test]
fn forced_gives_something_until_nothing_is_left() {
    assert_eq!(shorten(&list(vec![user("go")]), 10, None, &info(100_000), true), Shorten::No);
    assert_eq!(shorten(&[], 0, None, &info(100_000), true), Shorten::No);
    let mut e = list(long(10));
    let mut before = size(&e);
    let mut tries = 0;
    loop {
        let item = match shorten(&e, size(&e), None, &info(100_000), true) {
            Shorten::No => break,
            Shorten::Clear { upto } => Item::Cleared { upto },
            Shorten::Summarise { upto } => Item::Summary { upto, text: "S".into() },
        };
        e.push(Entry { n: e.len() as u64 + 1, at: 0, item });
        assert!(size(&e) < before, "{:?}", e.last());
        before = size(&e);
        tries += 1;
        assert!(tries < 10);
    }
    assert!(tries > 0 && before < 500, "{tries} {before}");
    // The provider refused it although we think that it is short: half of it goes at least.
    let e = list(long(10));
    assert_ne!(shorten(&e, 10, Some((10, 21)), &info(100_000), true), Shorten::No);
}

#[test]
fn an_open_question_is_not_summarised() {
    let mut items = long(10);
    items.push(reply("", &["ask"]));
    let e = list(items);
    let Shorten::Summarise { upto } = shorten(&e, 1_000_000, None, &info(3000), true) else { panic!() };
    assert!(upto < e.len() as u64);
}

#[test]
fn a_huge_request_is_repeated_in_part() {
    let huge = format!("START{}END", "x".repeat(200_000));
    let e = list(vec![user(&huge), reply("", &["a"]), result("a", "1"), Item::Summary { upto: 3, text: "S".into() }]);
    let s = seen(&e);
    assert!(s[1].contains("START") && s[1].ends_with("END") && s[1].len() < 21_000);
}

#[test]
fn the_summary_request_fits_and_has_no_calls() {
    let mut items = long(100);
    items.push(user("the last wish"));
    let e = list(items);
    for context in [4000, 16_000, 200_000] {
        let (system, m) = summary_request(&e, e.len() as u64, "m", &info(context));
        assert_eq!(m.len(), 1);
        check_messages(&m, "m").unwrap();
        assert!(estimate(&system, &[], &m) <= context * 4 / 5);
        let s = show(&m[0]);
        assert!(s.contains("the last wish") && s.contains("## User\ngo"), "{context}");
        assert!(context < 200_000 || s.matches("## Result of read").count() == 100);
    }
    // Old results are cut to their start and end.
    let e = list(vec![user("go"), reply("", &["a"]), result("a", &format!("START{}END", "x".repeat(50_000)))]);
    let s = show(&summary_request(&e, 3, "m", &info(200_000)).1[0]);
    assert!(s.contains("START") && s.contains("END") && s.len() < 6000 && s.contains("characters left out"));
}

#[test]
fn the_summary_request_has_the_last_summary_and_stops_at_upto() {
    let e = list(vec![user("one"), reply("1", &[]), done(), Item::Summary { upto: 3, text: "OLD".into() }, user("two"), reply("2", &[]), done(), user("three")]);
    let s = show(&summary_request(&e, 7, "m", &info(100_000)).1[0]);
    assert!(s.contains("OLD") && s.contains("two") && !s.contains("three") && !s.contains("one"), "{s}");
}

#[test]
fn room_for_the_reply() {
    let of = |context, max_output| ModelInfo { context, max_output, sees_images: false, thinks: false };
    assert_eq!(max_output(&of(Some(100_000), None), 10), None);
    assert_eq!(max_output(&of(Some(100_000), Some(8000)), 10), Some(8000));
    assert_eq!(max_output(&of(Some(100_000), Some(64_000)), 60_000), Some(38_000));
    assert_eq!(max_output(&of(None, Some(64_000)), 100_000), Some(25_440));
    assert_eq!(max_output(&of(Some(100_000), Some(8000)), 100_001), Some(1024));
}

#[test]
fn the_guess_is_not_too_small() {
    assert!(estimate(&"word ".repeat(1000), &[], &[]) >= 1000);
    // One letter is often a token.
    assert!(estimate(&"नमस्ते".repeat(100), &[], &[]) >= 600);
    let tool = ToolInfo { name: "t".into(), description: "d".repeat(300), input: json!({ "type": "object" }) };
    assert!(estimate("", &[tool], &[]) > 100);
    let image = Part::Image(Image { kind: "image/png".into(), data: "A".repeat(3_000_000) });
    let e = estimate("", &[], &[Message::User(vec![image])]);
    assert!((1000..5000).contains(&e));
}

/// The same numbers in every run.
struct Random(u64);
impl Random {
    fn below(&mut self, n: u64) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (self.0 >> 33) % n
    }
}

#[test]
fn any_list_becomes_valid() {
    for seed in 0..20_000 {
        let r = &mut Random(seed);
        let id = |r: &mut Random| ["a", "b", "c", "", "a_3_0"][r.below(5) as usize].to_string();
        let mut e = vec![];
        for n in 1..=r.below(25) + 1 {
            let item = match r.below(12) {
                0 | 1 => user(["", "x", "y"][r.below(3) as usize]),
                2..=4 => {
                    let calls = (0..r.below(4)).map(|_| Call { id: id(r), input: ["{}", "", "{\"x", "[]"][r.below(4) as usize].into(), ..call("") });
                    let calls = calls.collect();
                    let more = [("k".to_string(), json!([1]))].into_iter().take(r.below(2) as usize).collect();
                    let (model, text) = (["m", "o"][r.below(2) as usize].into(), ["", "t"][r.below(2) as usize].into());
                    Item::Reply(Reply { model, text, calls, more, ..Reply::default() })
                }
                5..=7 => result(&id(r), "r"),
                8 => started(&id(r)),
                9 => Item::Summary { upto: r.below(n + 1), text: ["", "S"][r.below(2) as usize].into() },
                10 => Item::Cleared { upto: r.below(n + 1) },
                _ => done(),
            };
            e.push(Entry { n, at: 0, item });
        }
        let all = messages(&e, "m");
        if !all.is_empty() {
            check_messages(&all, "m").unwrap_or_else(|why| panic!("{seed}: {why}\n{e:#?}\n{all:#?}"));
        }
        let force = r.below(2) == 0;
        if let Shorten::Clear { upto } | Shorten::Summarise { upto } = shorten(&e, size(&e), None, &info(r.below(300)), force) {
            assert!(upto >= 1 && upto <= e.len() as u64);
        }
    }
}

/// Like the loop, with sizes that always leave a way.
#[test]
fn long_conversations_always_fit_and_keep_what_matters() {
    let (mut summaries, mut clears) = (0, 0);
    for seed in 0..300 {
        let r = &mut Random(seed);
        let context = 8000 + r.below(8) * 15_000;
        let info = info(context);
        // In characters, three for a token.
        let piece = context * 3 / 25;
        let mut e: Vec<Entry> = vec![];
        let push = |e: &mut Vec<Entry>, item| e.push(Entry { n: e.len() as u64 + 1, at: 0, item });
        let mut before: Vec<Message> = vec![];
        for turn in 0..6 {
            let wish = format!("wish-{turn}!");
            push(&mut e, user(&format!("{wish}{}", "u".repeat(r.below(piece) as usize))));
            for round in 0..r.below(25) + 1 {
                let mut tries = 0;
                loop {
                    let was = size(&e);
                    let item = match shorten(&e, was, None, &info, false) {
                        Shorten::No => break,
                        Shorten::Clear { upto } => {
                            clears += 1;
                            Item::Cleared { upto }
                        }
                        Shorten::Summarise { upto } => {
                            summaries += 1;
                            let (system, m) = summary_request(&e, upto, "m", &info);
                            check_messages(&m, "m").unwrap();
                            assert!(estimate(&system, &[], &m) <= context * 4 / 5);
                            Item::Summary { upto, text: "s".repeat(1500) }
                        }
                    };
                    push(&mut e, item);
                    before.clear();
                    tries += 1;
                    assert!(size(&e) < was && tries <= 3, "{seed}: no progress, {was} -> {}", size(&e));
                }
                let all = messages(&e, "m");
                check_messages(&all, "m").unwrap();
                assert!(size(&e) <= context * 4 / 5, "{seed}: {} of {context}", size(&e));
                assert!(all.iter().any(|m| show(m).contains(&wish)), "{seed}: the request is lost");
                assert_eq!(all[..before.len()], before, "{seed}: the start changed, so the cache is lost");
                // Nothing that was done just now is missing.
                assert!(round == 0 || all.iter().rev().any(|m| show(m).contains(&format!("last-{turn}-{}", round - 1))), "{seed}");
                before = all;
                let ids: Vec<_> = (0..r.below(3) + 1).map(|i| format!("c{turn}-{round}-{i}")).collect();
                push(&mut e, reply(&format!("last-{turn}-{round}{}", "a".repeat(r.below(piece / 4) as usize)), &ids.iter().map(|i| &**i).collect::<Vec<_>>()));
                for i in ids.iter().rev() {
                    push(&mut e, started(i));
                    push(&mut e, result(i, &"r".repeat(r.below(piece) as usize)));
                }
            }
            push(&mut e, reply("over", &[]));
            push(&mut e, done());
        }
    }
    assert!(summaries > 100 && clears > 100, "{summaries} {clears}");
}
