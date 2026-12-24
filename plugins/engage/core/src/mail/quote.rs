//! Where the text of older mails begins.
use super::html::{Dom, Kind, NodeId, ROOT, Text};
use regex::Regex;
use std::sync::LazyLock;

/// Elements that mail programs put around the mail they answer.
const CLASSES: &[&str] =
    &["gmail_quote", "gmail_quote_container", "moz-cite-prefix", "yahoo_quoted", "protonmail_quote", "zmail_extra", "tutanota_quote", "ms-outlook-mobile-reference-message"];

static LINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*-{3,}\s*(\p{L}[\p{L} .]{3,40}?)\s*-{3,}\s*$").expect("it is tested"));
/// `From:` in a few languages, as the first of several such lines.
static FROM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\W{0,3}(from|von|de|da|van|fra|från|od|发件人|寄件者|差出人|보낸 사람|от)\W{0,3}[:：]\W{0,3}\s*\S").expect("it is tested"));
static HEADER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\W{0,3}\p{L}[\p{L} \-]{0,24}\W{0,3}[:：]").expect("it is tested"));

/// `On Monday, Asha <asha@x.org> wrote:`, in any language: a date or an address, and a colon at the end.
fn introduces(text: &str) -> bool {
    let t = text.trim().trim_start_matches('>').trim();
    let end = t.ends_with([':', '：']) || t.ends_with(":*");
    let word = ["wrote", "schrieb", "écrit", "escribió", "scritto", "escreveu", "skrev", "schreef", "写道"].iter().any(|w| t.contains(w));
    end && t.chars().count() < 400 && (word || (t.contains('@') && t.contains(|c: char| c.is_ascii_digit())))
}
fn is_forward(text: &str) -> bool {
    let t = super::short(text.trim_start(), 200).to_lowercase();
    ["forwarded message", "begin forwarded message", "weitergeleitete", "message transféré", "mensaje reenviado", "messaggio inoltrato", "doorgestuurd"]
        .iter()
        .any(|w| t.contains(w))
}

/// Byte at which the older mails begin. `None` if there are none, if they were forwarded, if the user
/// wrote between them, or if there is nothing else.
pub fn quoted_at(text: &str) -> Option<usize> {
    let mut lines = vec![];
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        lines.push((at, line.trim_end()));
        at += line.len();
    }
    let found = [headers(&lines), arrows(&lines)].into_iter().flatten().min()?;
    if let Some(forward) = lines.iter().find(|(_, l)| l.contains("---") && is_forward(l) || l.to_lowercase().starts_with("begin forwarded message"))
        && forward.0 <= found
    {
        return None;
    }
    (!text[..found].trim().is_empty()).then_some(found)
}
/// Outlook: a line, or the headers of the older mail.
fn headers(lines: &[(usize, &str)]) -> Option<usize> {
    let is_block = |i: usize| {
        FROM.is_match(lines[i].1) && lines[i + 1..].iter().filter(|(_, l)| !l.trim().is_empty()).take(4).filter(|(_, l)| HEADER.is_match(l)).count() >= 2
    };
    for (i, (at, l)) in lines.iter().enumerate() {
        if LINE.is_match(l) {
            return Some(*at);
        }
        let rule = l.trim().len() >= 20 && l.trim().chars().all(|c| c == '_');
        if rule && (i + 1..lines.len().min(i + 4)).any(is_block) || is_block(i) {
            return Some(*at);
        }
    }
    None
}
/// Lines with `>` until the end, and the line that introduces them.
fn arrows(lines: &[(usize, &str)]) -> Option<usize> {
    let arrow = |l: &str| l.starts_with('>');
    let mut i = lines.len();
    while i > 0 && (arrow(lines[i - 1].1) || lines[i - 1].1.trim().is_empty()) {
        i -= 1;
    }
    let mut first = i + lines[i..].iter().position(|(_, l)| arrow(l))?;
    let end = (0..first).rev().find(|j| !lines[*j].1.trim().is_empty())?;
    // The line may be broken into up to three. The date is in the first of them.
    for from in (end.saturating_sub(2)..=end).rev() {
        let intro = lines[from..=end].iter().map(|(_, l)| *l).collect::<Vec<_>>().join(" ");
        if introduces(&intro) {
            first = first.min(end);
            if intro.contains(|c: char| c.is_ascii_digit()) {
                first = from;
                break;
            }
        }
    }
    // Answers between the quoted lines belong together with them.
    if first > end && lines[..first].iter().any(|(_, l)| arrow(l)) {
        return None;
    }
    Some(lines[first].0)
}

/// About 200 characters in one line, without what is quoted.
pub fn snippet(text: &str) -> String {
    static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[<(\[]?https?://\S{30,}").expect("it is tested"));
    let new = quoted_at(text).map_or(text, |at| &text[..at]);
    let new = LINK.replace_all(super::short(new, 8000), " ");
    let one = |s: &str| super::line(&s.replace(super::invisible, ""), 200);
    let s = one(&new);
    if s.is_empty() { one(super::short(text, 2000)) } else { s }
}

/// Marks the quoted elements. Nothing is marked if nothing else would be left.
pub(super) fn mark(dom: &mut Dom) {
    let mut before = String::new();
    let mut marked = false;
    let mut next = dom.first(ROOT);
    while let Some(id) = next {
        match dom.kind(id) {
            Kind::Text(t) => {
                let all = t.trim();
                if !all.is_empty() {
                    before.push_str(&all[all.ceil_char_boundary(all.len().saturating_sub(400))..]);
                    before.push(' ');
                    if before.len() > 2000 {
                        before.drain(..before.ceil_char_boundary(before.len() - 500));
                    }
                }
            }
            Kind::Element { .. } if matches!(dom.tag(id), "head" | "script" | "style" | "title") => {
                next = dom.after(id);
                continue;
            }
            Kind::Element { .. } => {
                if let Some(start) = outlook(dom, id) {
                    marked = true;
                    rest(dom, start);
                    break;
                }
                if is_quote(dom, id, &before) {
                    if is_forward(&dom.text(id, Text { max: 200, ..Text::default() }).0) || is_forward(&before[before.ceil_char_boundary(before.len().saturating_sub(100))..]) {
                        break;
                    }
                    dom.set_quoted(id, true);
                    marked = true;
                    if let Some(intro) = std::iter::successors(dom.prev(id), |p| dom.prev(*p)).take(4).find(|p| !dom.tag(*p).is_empty() && dom.tag(*p) != "br")
                        && introduces(&dom.text(intro, Text { max: 500, ..Text::default() }).0)
                    {
                        dom.set_quoted(intro, true);
                    }
                    next = dom.after(id);
                    continue;
                }
            }
            Kind::Other => {}
        }
        next = dom.first(id).or_else(|| dom.after(id));
    }
    if marked && dom.text(ROOT, Text { unquoted: true, max: 1000, ..Text::default() }).0.trim().is_empty() {
        dom.unquote();
    }
}
fn is_quote(dom: &Dom, id: NodeId, before: &str) -> bool {
    if dom.attr(id, "class").split_ascii_whitespace().any(|c| CLASSES.contains(&c.trim_start_matches("x_"))) {
        return true;
    }
    // The text before may end with the line that introduces it.
    let end = &before[before.ceil_char_boundary(before.len().saturating_sub(200))..];
    dom.tag(id) == "blockquote" && (dom.attr(id, "type").eq_ignore_ascii_case("cite") || introduces(end))
}
/// Outlook has no element around the older mail, only a line above its headers. Gives where that begins.
fn outlook(dom: &Dom, id: NodeId) -> Option<NodeId> {
    let named = dom.attr(id, "id").trim_start_matches("x_") == "divRplyFwdMsg";
    let line = || {
        let style = dom.attr(id, "style").to_ascii_lowercase().replace(' ', "");
        dom.tag(id) == "div" && style.len() < 500 && style.contains("border-top:solid") && style.contains("border:none")
    };
    if !named && !line() {
        return None;
    }
    let text = dom.text(id, Text { max: 1000, ..Text::default() }).0;
    let lines: Vec<_> = text.lines().map(|l| (0, l)).collect();
    headers(&lines)?;
    let mut start = id;
    while let Some(p) = dom.prev(start) {
        let empty = matches!(dom.kind(p), Kind::Text(t) if t.trim().is_empty()) || dom.tag(p) == "hr" || dom.attr(p, "id").ends_with("appendonsend");
        if !empty {
            break;
        }
        start = p;
    }
    Some(start)
}
/// Everything from here to the end of the mail, also outside of the elements this one is in.
fn rest(dom: &mut Dom, start: NodeId) {
    let mut at = start;
    let mut wrap = Some(start);
    while let Some(parent) = dom.parent(at) {
        if parent == ROOT || matches!(dom.tag(parent), "html" | "table" | "tbody" | "tr" | "ul" | "ol") {
            break;
        }
        if let Some(first) = wrap {
            at = dom.quote_from(first);
        }
        at = dom.parent(at).unwrap_or(ROOT);
        wrap = dom.after(at).filter(|n| dom.parent(*n) == dom.parent(at));
        if dom.tag(at) == "body" {
            break;
        }
    }
}
