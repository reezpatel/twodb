//! What follows from the saved entries. Only looks, never changes.
use super::Open;
use crate::own_tools::{self, Own};
use crate::{Call, End, Entry, Item, Output, Reply};

pub const STOPPED: &str = "Stopped by the user.";
pub const UNKNOWN: &str = "Unknown: the program was stopped while this ran. Check before doing it again.";
/// Added to a result that came too often. Not a part of it when results are compared.
const AGAIN: &str = "\n\n[You made the same calls several times, with the same results each time. Do something else, or say why you cannot go on.]";

/// Entries of the last turn, whether it is over or not.
pub fn turn(entries: &[Entry]) -> &[Entry] {
    let from = entries.iter().rposition(|e| matches!(e.item, Item::User { .. }));
    from.map_or(&[], |i| &entries[i..])
}
pub fn is_open(entries: &[Entry]) -> bool {
    let t = turn(entries);
    !t.is_empty() && !t.iter().any(|e| matches!(e.item, Item::End { .. }))
}
pub fn last_end(entries: &[Entry]) -> Option<End> {
    entries.iter().rev().find_map(|e| match &e.item {
        Item::End { end } => Some(end.clone()),
        _ => None,
    })
}
pub fn replies(entries: &[Entry]) -> impl DoubleEndedIterator<Item = (u64, &Reply)> {
    entries.iter().filter_map(|e| match &e.item {
        Item::Reply(r) => Some((e.n, r)),
        _ => None,
    })
}
/// The last text of the agent.
pub fn last_text(entries: &[Entry]) -> &str {
    replies(entries).rev().map(|(_, r)| r.text.trim()).find(|t| !t.is_empty()).unwrap_or_default()
}

/// A call without a result.
pub struct Waiting<'a> {
    pub call: &'a Call,
    pub started: bool,
    pub sleeps: Option<(i64, &'a str)>,
}
/// All of the open turn, in the order of the model.
pub fn waiting(entries: &[Entry]) -> Vec<Waiting<'_>> {
    if !is_open(entries) {
        return vec![];
    }
    let t = turn(entries);
    let Some(at) = t.iter().rposition(|e| matches!(e.item, Item::Reply(_))) else { return vec![] };
    let Item::Reply(reply) = &t[at].item else { return vec![] };
    let after = &t[at + 1..];
    let open = reply.calls.iter().filter(|c| !after.iter().any(|e| matches!(&e.item, Item::Result { call, .. } if *call == c.id)));
    open.map(|c| Waiting {
        call: c,
        started: after.iter().any(|e| matches!(&e.item, Item::Started { call } if *call == c.id)),
        sleeps: after.iter().find_map(|e| match &e.item {
            Item::Sleeping { call, until, reason } if *call == c.id => Some((*until, reason.as_str())),
            _ => None,
        }),
    })
    .collect()
}
pub fn left_open(entries: &[Entry]) -> Open {
    if !is_open(entries) {
        return Open::Nothing;
    }
    let open = waiting(entries);
    // The others run first.
    if open.is_empty() || open.iter().any(|w| !own_tools::comes_last(&w.call.name)) {
        return Open::Interrupted;
    }
    let (call, w) = (open[0].call.id.clone(), &open[0]);
    if let Some((until, reason)) = w.sleeps {
        return Open::Sleep { call, until, reason: reason.into() };
    }
    match own_tools::input(&w.call.input).and_then(own_tools::questions) {
        Ok(questions) if w.call.name == Own::AskUser.name() => Open::Question { call, questions },
        _ => Open::Interrupted,
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Why {
    /// By the run itself, which knows that nothing is unknown.
    StopNow,
    /// Later, on a turn that was left open.
    Stop,
    Message,
}
/// Results for all open calls, because the turn is ended from outside.
pub fn closing(entries: &[Entry], why: Why) -> Vec<Item> {
    let result = |w: Waiting| {
        let text = match why {
            Why::Stop | Why::Message if w.started => UNKNOWN,
            Why::Stop | Why::StopNow => STOPPED,
            Why::Message if w.call.name == Own::AskUser.name() => "The user did not answer this, but sent a message.",
            Why::Message => "Not finished: the user sent a message instead.",
        };
        Item::Result { call: w.call.id.clone(), output: Output::failed(text) }
    };
    waiting(entries).into_iter().map(result).collect()
}

/// So many calls can make up a circle.
const CIRCLE: usize = 8;
/// How often the last calls of this turn repeat themselves, with the same input and the same result: one call, or a circle of several.
/// A circle with a sleep in it only waits for something, so it does not count.
pub fn repeats(entries: &[Entry], next: Option<(&Call, &Output)>) -> usize {
    // With the place of each call, as results are saved in any order.
    let mut all: Vec<((usize, usize), &Call, &Output)> = vec![];
    let (mut round, mut calls): (usize, &[Call]) = (0, &[]);
    let place = |calls: &[Call], id: &str| calls.iter().position(|c| c.id == id);
    for e in turn(entries) {
        match &e.item {
            Item::Reply(r) => (round, calls) = (round + 1, &r.calls),
            Item::Result { call, output } => all.extend(place(calls, call).map(|i| ((round, i), &calls[i], output))),
            _ => {}
        }
    }
    all.extend(next.and_then(|(c, o)| place(calls, &c.id).map(|i| ((round, i), c, o))));
    all.sort_by_key(|(at, ..)| std::cmp::Reverse(*at));
    let text = |o: &Output| o.text.trim_end_matches(AGAIN).to_owned();
    let same = |(_, a, x): &(_, &Call, &Output), (_, b, y): &(_, &Call, &Output)| {
        a.name == b.name && a.input == b.input && x.failed == y.failed && text(x) == text(y)
    };
    let times = |long: usize| {
        let last = &all[..long];
        if long > 1 && last.iter().any(|(_, c, _)| c.name == Own::Sleep.name()) {
            return 0;
        }
        all.chunks_exact(long).take_while(|c| c.iter().zip(last).all(|(a, b)| same(a, b))).count()
    };
    (1..=CIRCLE.min(all.len())).map(times).max().unwrap_or(0)
}
pub fn add_note(o: &mut Output) {
    o.text.push_str(AGAIN);
}

/// Keeps the start and the end.
pub fn cut(text: String, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text;
    }
    let half = max.saturating_sub(60) / 2;
    let at = |n: usize| text.char_indices().nth(n).map_or(text.len(), |(i, _)| i);
    format!("{}\n[.. {} characters are left out here ..]\n{}", &text[..at(half)], count - 2 * half, &text[at(count - half)..])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Origin, Part};

    /// Calls that run side by side are done in any order.
    #[test]
    fn repeats_in_any_order() {
        let mut items = vec![Item::User { parts: vec![Part::Text { text: "Go".into() }], from: Origin::Person }];
        for round in 0..5 {
            let id = |x: usize| format!("{round}-{x}");
            let call = |x| Call { id: id(x), name: "read".into(), input: format!("{{\"x\":{x}}}"), more: Default::default() };
            items.push(Item::Reply(Reply { calls: vec![call(0), call(1), call(2)], ..Reply::default() }));
            items.extend((0..3).map(|i| (i * (round % 2 + 1) + round) % 3).map(|x| Item::Result { call: id(x), output: Output::text("same") }));
        }
        let entries: Vec<Entry> = items.into_iter().zip(1..).map(|(item, n)| Entry { n, at: 0, item }).collect();
        assert_eq!(repeats(&entries, None), 5);
    }
}
