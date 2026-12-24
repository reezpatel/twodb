//! The lines in `quick.json`, which also test the TypeScript of the web app. Without `today`, it is Thursday, the 24th of
//! December 2026.
use serde::Deserialize;
use tacktick_core::{day, quick::read};

#[derive(Deserialize, Debug, Default, PartialEq)]
#[serde(default, deny_unknown_fields)]
struct Line {
    text: String,
    today: Option<String>,
    plain: Vec<usize>,
    title: String,
    day: Option<String>,
    time: Option<String>,
    priority: Option<String>,
    labels: Vec<String>,
    assignee: Option<String>,
    board: Option<String>,
    repeats: Option<String>,
}

#[test]
fn every_line_means_what_it_says() {
    let all: Vec<Line> = serde_json::from_str(include_str!("quick.json")).unwrap();
    let mut wrong = vec![];
    for want in &all {
        let l = read(&want.text, day(want.today.as_deref().unwrap_or("2026-12-24")).unwrap(), &want.plain);
        let is = Line {
            text: want.text.clone(), today: want.today.clone(), plain: want.plain.clone(), title: l.title, day: l.due_on.map(|d| d.to_string()), time: l.due_time,
            priority: l.priority.map(Into::into), labels: l.labels, assignee: l.assignee, board: l.board, repeats: l.repeats,
        };
        if is != *want {
            wrong.push(format!("{is:#?}\ninstead of {want:#?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n\n"));
}

#[test]
fn chips_know_their_words() {
    let l = read("Pay rent on fri at 5pm #home every 2 weeks", day("2026-12-24").unwrap(), &[]);
    let chips: Vec<_> = l.chips.iter().map(|c| (c.kind, c.words.clone())).collect();
    assert_eq!(chips, [("day", 2..4), ("time", 4..6), ("label", 6..7), ("repeat", 7..10)]);
}

/// Whatever is typed: no crash, and no word is lost.
#[test]
fn anything_can_be_typed() {
    let words = ["every", "mon,", "and", "in", "3", "next", "week", "fri", "!", "!!!!", "#", "#é", "@", "@@", "/ab", "16", "feb", "29th", "5", "pm", "5pm", "pm", ":", "17:30", "é", "ıst", "at", "on", "daily", ",", ")", "9999", "!é", "#a,", "日", "2026-12-31", "sat", "am"];
    let mut n = 1usize;
    let mut next = || {
        n = n.wrapping_mul(1_103_515_245).wrapping_add(12_345) & 0x7fff_ffff;
        n >> 8
    };
    for today in ["2026-12-24", "1900-01-01", "9999-12-31", "2028-02-29"] {
        for _ in 0..50_000 {
            let line: Vec<&str> = (0..next() % 7).map(|_| words[next() % words.len()]).collect();
            let plain = if next() % 3 == 0 { vec![next() % 7] } else { vec![] };
            let l = read(&line.join(" "), day(today).unwrap(), &plain);
            let in_chips: usize = l.chips.iter().map(|c| c.words.len()).sum();
            assert_eq!(l.title.split_whitespace().count() + in_chips, line.len(), "{line:?} {l:?}");
            assert!(l.chips.is_sorted_by(|a, b| a.words.end <= b.words.start) && l.chips.iter().all(|c| plain.iter().all(|p| !c.words.contains(p))), "{line:?} {l:?}");
        }
    }
}
