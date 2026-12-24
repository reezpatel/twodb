use crate::calendar::day_start;
use chrono::NaiveDate;

/// What the user looks for. Everything has to fit.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Query {
    pub words: Vec<Word>,
    pub from: Vec<String>,
    pub to: Vec<String>,
    pub subject: Vec<String>,
    pub label: Vec<String>,
    /// inbox, archive, spam, trash, sent, all
    pub place: Option<String>,
    pub has_file: bool,
    /// Milliseconds since 1970. Mail from before this time.
    pub before: Option<i64>,
    /// From this time on.
    pub after: Option<i64>,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Word {
    pub text: String,
    /// It was in quotes.
    pub exact: bool,
    /// It must not be there.
    pub not: bool,
}
impl Query {
    pub fn is_empty(&self) -> bool {
        *self == Query::default()
    }
    /// The words for a search table of SQLite (FTS5). Safe with every input. `None` if there is nothing to find.
    pub fn fts(&self) -> Option<String> {
        let one = |w: &Word| format!("\"{}\"{}", w.text.replace('"', "\"\""), if w.exact { "" } else { "*" });
        let some = |not: bool| self.words.iter().filter(move |w| w.not == not && w.text.contains(char::is_alphanumeric)).map(one).collect::<Vec<_>>();
        let (yes, no) = (some(false), some(true));
        if yes.is_empty() {
            return None;
        }
        let yes = yes.join(" AND ");
        Some(if no.is_empty() { yes } else { format!("({yes}) NOT ({})", no.join(" OR ")) })
    }
}

/// Understands `from:asha to: subject: label: in:trash has:file before:2026-01-31 after: "exact words" -not`.
/// What it does not understand is a word. Days begin and end in `zone`; `after:` has the day itself in it.
pub fn search_words(text: &str, zone: &str) -> Query {
    let mut q = Query::default();
    let mut rest = super::short(text, 2000).trim_start();
    while !rest.is_empty() {
        let not = rest.starts_with('-') && rest[1..].starts_with(|c: char| c == '"' || c.is_alphanumeric());
        if not {
            rest = &rest[1..];
        }
        let key_end = rest.find(|c: char| !c.is_ascii_alphabetic()).filter(|i| rest[*i..].starts_with(':') && !not);
        if let Some(i) = key_end {
            let (value, _, after) = next(&rest[i + 1..]);
            if take(&mut q, &rest[..i].to_ascii_lowercase(), &value, zone) {
                rest = after.trim_start();
                continue;
            }
        }
        let (text, exact, after) = next(rest);
        rest = after.trim_start();
        if !text.is_empty() {
            q.words.push(Word { text, exact, not });
        }
    }
    q
}
/// A word, or what is in quotes. Without the second quote: all to the end.
fn next(s: &str) -> (String, bool, &str) {
    let clean = |s: &str| super::line(s, 500);
    match s.strip_prefix(['"', '“', '”']) {
        Some(inner) => {
            let (now, later) = inner.split_once(['"', '“', '”']).unwrap_or((inner, ""));
            (clean(now), true, later)
        }
        None => {
            let end = s.find(char::is_whitespace).unwrap_or(s.len());
            (clean(&s[..end]), false, &s[end..])
        }
    }
}
fn take(q: &mut Query, key: &str, value: &str, zone: &str) -> bool {
    if value.is_empty() {
        return false;
    }
    let day = || {
        let v = value.replace(['/', '.'], "-");
        NaiveDate::parse_from_str(&v, "%Y-%m-%d").ok().and_then(|d| day_start(d, zone))
    };
    match key {
        "from" => q.from.push(value.to_lowercase()),
        "to" => q.to.push(value.to_lowercase()),
        "subject" => q.subject.push(value.to_lowercase()),
        "label" => q.label.push(value.to_string()),
        "in" if ["inbox", "archive", "spam", "trash", "sent", "all"].contains(&value.to_ascii_lowercase().as_str()) => q.place = Some(value.to_ascii_lowercase()),
        "has" if ["file", "files", "attachment", "attachments"].contains(&value.to_ascii_lowercase().as_str()) => q.has_file = true,
        "before" => match day() {
            Some(d) => q.before = Some(q.before.map_or(d, |b| b.min(d))),
            None => return false,
        },
        "after" => match day() {
            Some(d) => q.after = Some(q.after.map_or(d, |a| a.max(d))),
            None => return false,
        },
        _ => return false,
    }
    true
}
