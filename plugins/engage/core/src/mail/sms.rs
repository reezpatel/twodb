use regex::Regex;
use std::sync::LazyLock;

const WORDS: &str = r"(?i)\b(?:otp|codes?|c[oó]digo|codice|kode|verification|verify|verifizierung\w*|best[aä]tigungs\w*|sicherheitscode|passcode|password|passwort|pin|tan|2fa|one[- ]time|login|log[- ]in|sign[- ]in)\b|\w*code\b|验证码|驗證碼|認証|コード|인증|код|कोड|ओटीपी";

/// The code for signing in somewhere, if this SMS has one. Without spaces and dashes.
pub fn sign_in_code(body: &str) -> Option<String> {
    static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(WORDS).expect("it is tested"));
    static DIGITS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[0-9]{3}[- ][0-9]{3}|[0-9]{4,8}").expect("it is tested"));
    static MIXED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b[A-Z0-9]{5,8}\b").expect("it is tested"));
    let body = super::short(body, 5000);
    let words: Vec<_> = WORD.find_iter(body).map(|m| (m.start(), m.end())).collect();
    if words.is_empty() {
        return None;
    }
    // The nearest to one of the words. After it is more usual than before.
    let distance = |start: usize, end: usize| {
        let to = |&(a, b): &(usize, usize)| if start >= b { start - b } else if a >= end { (a - end) * 2 } else { 0 };
        words.iter().map(to).min().unwrap_or(usize::MAX)
    };
    let best = |all: Vec<regex::Match>| all.into_iter().filter(|m| fits(body, m.start(), m.end())).min_by_key(|m| distance(m.start(), m.end())).map(|m| m.as_str().replace(['-', ' '], ""));
    best(DIGITS.find_iter(body).collect()).or_else(|| {
        let mixed = |m: &regex::Match| m.as_str().contains(|c: char| c.is_ascii_digit()) && m.as_str().contains(|c: char| c.is_ascii_alphabetic());
        best(MIXED.find_iter(body).filter(mixed).filter(|m| distance(m.start(), m.end()) < 30).collect())
    })
}
/// `G-` or `FB-`: short for who sent it. `XX-` hides a part of a number.
fn named(before: &str) -> bool {
    let word = before.trim_end_matches('-').rsplit(|c: char| !c.is_alphanumeric()).next().unwrap_or_default();
    (1..=3).contains(&word.len()) && word.bytes().all(|b| b.is_ascii_uppercase() && b != b'X')
}
/// Not part of a longer number, an amount, a date, a link, or the end of a card number.
fn fits(body: &str, start: usize, end: usize) -> bool {
    let (before, after) = (&body[..start], &body[end..]);
    let last = before.chars().next_back();
    let first = after.chars().next();
    let near = before.trim_end().to_lowercase();
    let longer = last.is_some_and(|c| c.is_ascii_digit() || matches!(c, '+' | '*' | '/' | '.' | ',' | '#' | '=' | '$' | '€' | '£' | '₹'))
        || (last == Some('-') && !near.ends_with(" -") && !named(before))
        || last.is_some_and(|c| c.is_alphabetic() && c.is_ascii())
        || first.is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '%' | '*' | '€' | '$' | '₹'));
    let goes_on = matches!(first, Some('.' | ',' | '-' | ':')) && after[1..].starts_with(|c: char| c.is_ascii_digit());
    let spaced = matches!(first, Some(' ')) && after[1..].starts_with(|c: char| c.is_ascii_digit()) || (last == Some(' ') && near.ends_with(|c: char| c.is_ascii_digit()));
    let money = ["rs", "rs.", "inr", "usd", "eur", "gbp", "$", "€", "£", "₹"].iter().any(|m| near.ends_with(m) && !near[..near.len() - m.len()].ends_with(|c: char| c.is_alphabetic()));
    let card = ["ending", "ending with", "ending in", "a/c", "acct", "account", "card", "call", "no", "no.", "xx"].iter().any(|m| near.ends_with(m) && !near[..near.len() - m.len()].ends_with(|c: char| c.is_alphabetic()));
    let sms_link = last == Some('@') || before.rsplit(char::is_whitespace).next().is_some_and(|w| w.contains("://") || w.contains('@') || w.starts_with("www."));
    !(longer || goes_on || spaced || money || card || sms_link)
}

/// A phone number for comparing, e.g. `+919876543210`. `country` (`IN`, `US`) is where the SIM is from, for
/// numbers without `+`. Short numbers and names of companies stay what they are.
pub fn plain_number(number: &str, country: &str) -> String {
    let text = super::line(number, 60);
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    if text.contains(char::is_alphabetic) {
        return super::line(&text.to_uppercase(), 60);
    }
    let country = country.trim().to_ascii_uppercase().parse().ok();
    // Fewer digits are numbers of services, which exist in one country only.
    if digits.len() > 6
        && let Ok(n) = phonenumber::parse(country, &text)
        && n.is_valid()
    {
        return format!("+{}{}{}", n.code().value(), "0".repeat(n.national().zeros().into()), n.national().value());
    }
    if text.starts_with('+') { format!("+{digits}") } else { digits }
}

/// Where a number with `+` is from, such as `IN`.
pub fn country_of(number: &str) -> Option<String> {
    let n = phonenumber::parse(None, super::line(number, 60)).ok()?;
    n.country().id().map(|c| c.as_ref().to_string())
}
