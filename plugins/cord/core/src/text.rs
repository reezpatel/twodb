//! What is inside the text of a message.
use twodb_contract::UserId;

/// `<@01K8..>` and `<@all>` in a text, each with what is between `<@` and `>`.
fn marks(text: &str) -> impl Iterator<Item = (usize, &str)> {
    text.match_indices("<@").filter_map(|(at, _)| {
        let rest = &text[at + 2..];
        // An id has 26 letters.
        let end = rest.bytes().take(27).position(|b| b == b'>')?;
        Some((at, &rest[..end]))
    })
}
/// Who is named in it, each once.
pub fn mentions(text: &str) -> Vec<UserId> {
    let mut found = vec![];
    for id in marks(text).filter_map(|(_, m)| m.parse().ok()) {
        if !found.contains(&id) {
            found.push(id);
        }
    }
    found
}
pub fn mentions_all(text: &str) -> bool {
    marks(text).any(|(_, m)| m == "all")
}

/// As one line without signs for bold and so on, for a notification. `name` gives the name of somebody.
pub fn plain(text: &str, name: impl Fn(UserId) -> Option<String>) -> String {
    let mut named = String::with_capacity(text.len());
    let mut done = 0;
    for (at, m) in marks(text) {
        let shown = if m == "all" { Some("all".to_string()) } else { m.parse().ok().map(|id| name(id).unwrap_or_else(|| "somebody".into())) };
        if let Some(shown) = shown {
            named.push_str(&text[done..at]);
            named.push('@');
            named.push_str(&shown);
            done = at + m.len() + 3;
        }
    }
    named.push_str(&text[done..]);

    let all: Vec<char> = named.chars().collect();
    let mut line = String::with_capacity(named.len());
    for (i, c) in all.iter().enumerate() {
        let (before, after) = (i.checked_sub(1).map(|i| all[i]), all.get(i + 1).copied());
        // `snake_case` and `2 * 3` stay.
        let inside = before.is_some_and(char::is_alphanumeric) && after.is_some_and(char::is_alphanumeric);
        let alone = before.is_none_or(char::is_whitespace) && after.is_none_or(char::is_whitespace);
        if !("*_~`".contains(*c) && !inside && !alone) {
            line.push(*c);
        }
    }
    line.split_whitespace().collect::<Vec<_>>().join(" ")
}
/// Cut between two letters, with `…` at the end.
pub fn short(text: &str, most: usize) -> String {
    if text.chars().count() <= most { text.into() } else { text.chars().take(most - 1).chain(['…']).collect() }
}

/// The beginning of a longer text. A mention is there as a whole or not at all.
pub fn excerpt(text: &str, most: usize) -> String {
    let Some((end, _)) = text.char_indices().nth(most) else { return text.into() };
    let cut = &text[..end];
    let cut = cut.rfind("<@").filter(|at| !cut[*at..].contains('>')).map_or(cut, |at| &cut[..at]);
    format!("{cut}…")
}

/// Whether there is an address of a website in it.
pub fn has_link(text: &str) -> bool {
    ["https://", "http://"].iter().any(|start| {
        let begins = |at: usize| !text[..at].ends_with(char::is_alphanumeric) && text[at + start.len()..].starts_with(char::is_alphanumeric);
        text.match_indices(start).any(|(at, _)| begins(at))
    })
}

/// One emoji, or at least nothing that can be read as a word.
pub fn is_emoji(text: &str) -> bool {
    let sign = |c: char| match c {
        // For the keys 0 to 9, # and *.
        '0'..='9' | '#' | '*' => true,
        '©' | '®' | '㊗' | '㊙' => true,
        // Other languages, not signs.
        '\u{3040}'..='\u{D7FF}' | '\u{E000}'..='\u{FDFF}' | '\u{FE70}'..='\u{1EFFF}' | '\u{20000}'..='\u{3FFFF}' => false,
        // Would turn around what is written behind it.
        '\u{2028}'..='\u{202F}' | '\u{2066}'..='\u{2069}' => false,
        c => c >= '\u{200D}',
    };
    text.len() <= 64 && text.chars().all(|c| sign(c)) && text.chars().any(|c| !c.is_ascii() && !['\u{200D}', '\u{FE0F}', '\u{20E3}'].contains(&c) || c == '\u{20E3}')
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "01MAJ6C0R1KRBVVA1EQY6RVA61";
    const B: &str = "01MAJ6C0R1KRBVVA1EQY6RVA62";

    #[test]
    fn who_is_mentioned() {
        let ids = |text: &str| mentions(text).iter().map(|i| i.to_string()).collect::<Vec<_>>();
        assert_eq!(ids(&format!("<@{A}>, look: (<@{B}>)<@{A}>")), [A, B]);
        assert_eq!(ids(&format!("<@{A} <@{B}x> <{A}> @{A} <@> <@é> <@")), Vec::<String>::new());
        assert_eq!(ids(&format!("<@<@{A}>")), [A]);
        assert!(mentions_all("hi <@all>!") && !mentions_all("<@all") && !mentions_all("@all <@All>"));
    }
    #[test]
    fn as_a_line() {
        let show = |text: &str| plain(text, |id| (id.to_string() == A).then(|| "Asha".into()));
        assert_eq!(show(&format!("Hi <@{A}>, <@{B}>\n\nand <@all>")), "Hi @Asha, @somebody and @all");
        assert_eq!(show("**bold** _x_ ~~no~~ `code`, 2 * 3, snake_case <@x>"), "bold x no code, 2 * 3, snake_case <@x>");
        assert_eq!(show(""), "");
        let text = format!("höher <@{A}> x");
        assert_eq!((excerpt(&text, 40), excerpt(&text, 35), excerpt(&text, 20)), (text.clone(), format!("höher <@{A}>…"), "höher …".into()));
        assert_eq!((short("höher", 5), short("höhere", 5)), ("höher".into(), "höhe…".to_string()));
    }
    #[test]
    fn links() {
        for yes in ["https://a.b", "see (http://a.b/c)", "[x](https://a)", "ahttps://a https://b"] {
            assert!(has_link(yes), "{yes}");
        }
        for no in ["", "https://", "https:// a", "xhttps://a", "ftp://a", "www.a.b"] {
            assert!(!has_link(no), "{no}");
        }
    }
    #[test]
    fn emoji() {
        for yes in ["👍", "❤️", "1️⃣", "#️⃣", "👩‍👩‍👧‍👦", "🇩🇪", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "©️", "🅰️", "ℹ️", "Ⓜ️", "👍🏽", "㊙️", "‼️", "⌚"] {
            assert!(is_emoji(yes), "{yes}");
        }
        for no in ["", "1", "*", "a", "ok", "👍ok", "👍 ", "é", "да", "猫", "안", "\u{200D}", "\u{FE0F}", "\n", "\u{202E}👍", &"👍".repeat(17)] {
            assert!(!is_emoji(no), "{no}");
        }
    }
}
