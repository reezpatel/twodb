//! One line for a new ticket: `pay rent tomorrow 5pm !high #home every month`.
//!
//! The web app has the same rules in TypeScript, for the chips while typing. `tests/quick.json` tests both, so change
//! them together.
use crate::{day, in_month, last_of_month, monday, plus, repeat::{Rule, Unit}};
use chrono::{Datelike, Months, NaiveDate};
use std::ops::Range;

/// What a line means.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Line {
    /// What is left.
    pub title: String,
    pub due_on: Option<NaiveDate>,
    /// `17:00`
    pub due_time: Option<String>,
    /// low, medium, high, urgent
    pub priority: Option<&'static str>,
    pub labels: Vec<String>,
    pub assignee: Option<String>,
    /// As typed, without the `/`.
    pub board: Option<String>,
    pub repeats: Option<String>,
    /// In the order of the text.
    pub chips: Vec<Chip>,
}
/// Words that were understood.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chip {
    /// day, time, priority, label, assignee, board, repeat
    pub kind: &'static str,
    /// Which words, from 0. Give them as `plain` to make them text again.
    pub words: Range<usize>,
}

enum Means {
    Day(NaiveDate),
    Time(String),
    Priority(&'static str),
    Label(String),
    Assignee(String),
    Board(String),
    Repeat(Rule),
}
impl Means {
    fn kind(&self) -> &'static str {
        match self {
            Means::Day(_) => "day",
            Means::Time(_) => "time",
            Means::Priority(_) => "priority",
            Means::Label(_) => "label",
            Means::Assignee(_) => "assignee",
            Means::Board(_) => "board",
            Means::Repeat(_) => "repeat",
        }
    }
}
struct Found {
    means: Means,
    words: usize,
    /// Often a normal word, as in "the cat sat on it" or "daily report". It only counts if nothing but other
    /// chips comes after it.
    weak: bool,
}
fn found(means: Means, words: usize) -> Option<Found> {
    Some(Found { means, words, weak: false })
}

const WEEKDAYS: [&str; 7] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTHS: [&str; 12] = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/// The whole name or its first three letters, for some also usual others.
fn one_of(names: &[&str], word: &str) -> Option<u32> {
    let usual = match word {
        "tues" => "tue",
        "weds" => "wed",
        "thur" | "thurs" => "thu",
        "sept" => "sep",
        w => w,
    };
    names.iter().position(|n| *n == usual || n[..3] == *usual).map(|n| n as u32)
}
fn number(word: &str, most: u32) -> Option<u32> {
    word.parse().ok().filter(|n| (1..=most).contains(n) && word.bytes().all(|c| c.is_ascii_digit()))
}
/// `16`, `16th`
fn month_day(word: &str) -> Option<u32> {
    let digits = ["st", "nd", "rd", "th"].iter().find_map(|e| word.strip_suffix(e)).unwrap_or(word);
    number(digits, 31).filter(|_| digits.len() <= 2)
}
/// `5pm`, `5:30pm`, `17:30`, and `5 pm` as two words.
fn time(word: &str, next: &str) -> Option<(String, usize)> {
    let half = |w: &str| if w.ends_with("am") { Some(0) } else if w.ends_with("pm") { Some(12) } else { None };
    let (digits, add, words) = match half(word) {
        Some(add) => (&word[..word.len() - 2], Some(add), 1),
        None if ["am", "pm"].contains(&next) => (word, half(next), 2),
        None => (word, None, 1),
    };
    let (h, m) = digits.split_once(':').unwrap_or((digits, "00"));
    let all_digits = |s: &str, n: Range<usize>| n.contains(&s.len()) && s.bytes().all(|c| c.is_ascii_digit());
    if !all_digits(h, 1..3) || !all_digits(m, 2..3) || (add.is_none() && !digits.contains(':')) {
        return None;
    }
    let (h, m): (u32, u32) = (h.parse().ok()?, m.parse().ok()?);
    let h = match add {
        Some(add) if (1..=12).contains(&h) => h % 12 + add,
        Some(_) => return None,
        None => h,
    };
    (h < 24 && m < 60).then(|| (format!("{h:02}:{m:02}"), words))
}
/// This day in this month, this year or the next one in which it exists.
fn coming(today: NaiveDate, month: u32, d: u32) -> Option<NaiveDate> {
    (today.year()..=today.year() + 8).filter_map(|y| NaiveDate::from_ymd_opt(y, month, d)).find(|x| *x >= today && x.year() <= 9999)
}
fn on_or_after(today: NaiveDate, weekday: u32) -> Option<NaiveDate> {
    (0..7).filter_map(|n| plus(today, n)).find(|d| d.weekday().num_days_from_monday() == weekday)
}

/// A day at the start of these words, how many words it has, and whether it is weak.
fn a_day(w: &[&str], today: NaiveDate) -> Option<(NaiveDate, usize, bool)> {
    let at = |i: usize| w.get(i).copied().unwrap_or("");
    let strong = |d: Option<NaiveDate>, words| d.map(|d| (d, words, false));
    match at(0) {
        "today" => return strong(Some(today), 1),
        "tomorrow" | "tmr" | "tmrw" => return strong(plus(today, 1), 1),
        "in" => {
            let n = if at(1) == "a" { 1 } else { number(at(1), 999)? };
            return match at(2) {
                "day" | "days" => strong(plus(today, n.into()), 3),
                "week" | "weeks" => strong(plus(today, 7 * u64::from(n)), 3),
                "month" | "months" => {
                    let first = today.with_day(1)?.checked_add_months(Months::new(n)).filter(|d| d.year() <= 9999)?;
                    strong(Some(in_month(first, today.day())), 3)
                }
                _ => None,
            };
        }
        "next" => {
            let day = match at(1) {
                "week" => plus(monday(today), 7),
                "month" => plus(last_of_month(today), 1),
                "year" => NaiveDate::from_ymd_opt(today.year() + 1, 1, 1).filter(|d| d.year() <= 9999),
                // The one in the next week, not the coming one.
                name => one_of(&WEEKDAYS, name).and_then(|n| plus(monday(today), 7 + u64::from(n))),
            };
            return strong(day, 2);
        }
        "this" => return strong(one_of(&WEEKDAYS, at(1)).and_then(|n| on_or_after(today, n)), 2),
        _ => {}
    }
    if let Some(n) = one_of(&WEEKDAYS, at(0)) {
        return on_or_after(today, n).map(|d| (d, 1, ["sat", "sun", "wed"].contains(&at(0))));
    }
    if let Some(d) = day(at(0)) {
        return strong(Some(d), 1);
    }
    let (m, d) = match one_of(&MONTHS, at(0)) {
        Some(m) => (m, month_day(at(1))?),
        None => (one_of(&MONTHS, at(1))?, month_day(at(0))?),
    };
    match at(2).parse::<i32>().ok().filter(|y| (2000..=2999).contains(y) && at(2).len() == 4) {
        Some(y) => strong(NaiveDate::from_ymd_opt(y, m + 1, d), 3),
        None => strong(coming(today, m + 1, d), 2),
    }
}
/// `every day`, `every 2 weeks`, `every mon, wed and fri`, `every weekday`, `monthly`
fn a_repeat(w: &[&str]) -> Option<Found> {
    let at = |i: usize| w.get(i).copied().unwrap_or("");
    let unit = |word: &str| match word {
        "day" | "days" => Some(Unit::Day),
        "week" | "weeks" => Some(Unit::Week),
        "month" | "months" => Some(Unit::Month),
        "year" | "years" => Some(Unit::Year),
        _ => None,
    };
    let weak = |unit| Some(Found { means: Means::Repeat(Rule::new(unit, 1)), words: 1, weak: true });
    match at(0) {
        "daily" => return weak(Unit::Day),
        "weekly" => return weak(Unit::Week),
        "monthly" => return weak(Unit::Month),
        "yearly" => return weak(Unit::Year),
        "every" => {}
        _ => return None,
    }
    if let Some(unit) = unit(at(1)) {
        return found(Means::Repeat(Rule::new(unit, 1)), 2);
    }
    if let Some(n) = if at(1) == "other" { Some(2) } else { number(at(1), 999) } {
        return found(Means::Repeat(Rule::new(unit(at(2))?, n)), 3);
    }
    let mut rule = Rule::new(Unit::Week, 1);
    if ["weekday", "weekdays"].contains(&at(1)) {
        rule.days = (0..5).collect();
        return found(Means::Repeat(rule), 2);
    }
    let mut words = 1;
    loop {
        // "mon,wed" is one word.
        let and = usize::from(words > 1 && at(words) == "and");
        let Some(days) = at(words + and).split(',').map(|d| one_of(&WEEKDAYS, d)).collect::<Option<Vec<_>>>() else { break };
        rule.days.extend(days);
        words += and + 1;
    }
    rule.days.sort();
    rule.days.dedup();
    if rule.days.is_empty() { None } else { found(Means::Repeat(rule), words) }
}

/// What begins with the first word. `raw` is as typed, `w` in small letters and without a `,` at the end.
fn look(raw: &[&str], w: &[&str], today: NaiveDate) -> Option<Found> {
    let word = w[0];
    if let Some(marks) = raw[0].strip_prefix('!') {
        let priority = match marks {
            "" => "low",
            "!" => "medium",
            "!!" => "high",
            "!!!" => "urgent",
            _ => crate::PRIORITIES.into_iter().find(|p| Some(*p) == word.strip_prefix('!'))?,
        };
        return found(Means::Priority(priority), 1);
    }
    let typed = raw[0].get(..word.len()).unwrap_or(raw[0]);
    if let Some(label) = typed.strip_prefix('#') {
        // `#42` is more likely the number of something.
        return if label.chars().all(|c| c.is_ascii_digit() || c == '#') { None } else { found(Means::Label(label.into()), 1) };
    }
    if let Some(name) = typed.strip_prefix('@').filter(|n| !n.is_empty() && !n.contains('@')) {
        return found(Means::Assignee(name.into()), 1);
    }
    if let Some(board) = typed.strip_prefix('/') {
        return if (2..=5).contains(&board.len()) && board.bytes().all(|c| c.is_ascii_alphanumeric()) { found(Means::Board(board.into()), 1) } else { None };
    }
    if let Some(repeat) = a_repeat(w) {
        return Some(repeat);
    }
    // "on friday", "at 5pm": the small word goes with it.
    let small = usize::from(["on", "by", "at", "due"].contains(&word) && w.len() > 1);
    let rest = &w[small..];
    if let Some((time, words)) = time(rest[0], rest.get(1).copied().unwrap_or("")) {
        return found(Means::Time(time), words + small);
    }
    a_day(rest, today).map(|(d, words, weak)| Found { means: Means::Day(d), words: words + small, weak: weak && small == 0 })
}

/// Reads a line. Words in `plain` stay text. If something is there twice, the last one counts and the others stay
/// text; labels can be there several times.
pub fn read(text: &str, today: NaiveDate, plain: &[usize]) -> Line {
    let raw: Vec<&str> = text.split_whitespace().collect();
    let small: Vec<String> = raw.iter().map(|w| w.trim_end_matches([',', '.', ';', ':', '?', '!', ')']).to_ascii_lowercase()).collect();
    let small: Vec<&str> = small.iter().map(String::as_str).collect();
    let mut all: Vec<(Range<usize>, Found)> = vec![];
    let mut i = 0;
    while i < raw.len() {
        let end = (i..raw.len()).find(|n| plain.contains(n)).unwrap_or(raw.len());
        match (i < end).then(|| look(&raw[i..end], &small[i..end], today)).flatten() {
            Some(f) => {
                let words = i..i + f.words;
                i = words.end;
                all.push((words, f));
            }
            None => i += 1,
        }
    }

    let mut line = Line::default();
    let mut only_chips_from = raw.len();
    let mut kept: Vec<(Range<usize>, Means)> = vec![];
    for (words, f) in all.into_iter().rev() {
        let kind = f.means.kind();
        let twice = kind != "label" && kept.iter().any(|(_, m)| m.kind() == kind);
        if twice || (f.weak && words.end != only_chips_from) {
            continue;
        }
        if words.end == only_chips_from {
            only_chips_from = words.start;
        }
        kept.push((words, f.means));
    }
    kept.reverse();
    let mut rule = None;
    for (words, means) in kept {
        line.chips.push(Chip { kind: means.kind(), words });
        match means {
            Means::Day(d) => line.due_on = Some(d),
            Means::Time(t) => line.due_time = Some(t),
            Means::Priority(p) => line.priority = Some(p),
            Means::Label(l) if line.labels.iter().any(|x| x.to_lowercase() == l.to_lowercase()) => {}
            Means::Label(l) => line.labels.push(l),
            Means::Assignee(a) => line.assignee = Some(a),
            Means::Board(b) => line.board = Some(b),
            Means::Repeat(r) => rule = Some(r),
        }
    }
    // Something that repeats, or has a time, needs a day.
    if line.due_on.is_none() {
        line.due_on = rule.as_ref().map_or_else(|| line.due_time.as_ref().map(|_| today), |r| r.first(today));
    }
    line.repeats = rule.map(|r| r.to_string());
    let is_chip = |i: &usize| line.chips.iter().any(|c| c.words.contains(i));
    line.title = (0..raw.len()).filter(|i| !is_chip(i)).map(|i| raw[i]).collect::<Vec<_>>().join(" ");
    line
}
