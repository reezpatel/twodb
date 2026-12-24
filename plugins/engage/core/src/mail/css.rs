//! `style` attributes. Only known properties with harmless values are left.

const PROPERTIES: &[&str] = &[
    "background", "background-color", "border-collapse", "border-radius", "border-spacing", "box-sizing", "caption-side", "clear", "color", "direction",
    "display", "empty-cells", "float", "font", "height", "letter-spacing", "line-height", "list-style-position", "list-style-type", "margin", "max-height",
    "max-width", "min-height", "min-width", "opacity", "overflow", "overflow-wrap", "padding", "table-layout", "text-align", "text-decoration",
    "text-indent", "text-transform", "unicode-bidi", "vertical-align", "visibility", "white-space", "width", "word-break", "word-spacing", "word-wrap",
];
const SIDES: &[&str] = &["top", "right", "bottom", "left"];
const FUNCTIONS: &[&str] = &["rgb", "rgba", "hsl", "hsla", "calc", "min", "max", "clamp", ""];
const MAX: usize = 4000;

fn known(name: &str) -> bool {
    let of = |s: &str, last: &[&str]| last.contains(&s);
    PROPERTIES.contains(&name)
        || match name.split_once('-') {
            None => name == "border",
            Some(("border", s)) => match s.split_once('-') {
                None => of(s, SIDES) || of(s, &["width", "style", "color"]),
                Some((side, s)) => of(side, SIDES) && (of(s, &["width", "style", "color"]) || of(s, &["left-radius", "right-radius"])),
            },
            Some(("margin" | "padding", s)) => of(s, SIDES),
            Some(("font", s)) => of(s, &["family", "size", "stretch", "style", "variant", "weight"]),
            Some(("text", s)) => of(s, &["decoration-color", "decoration-line", "decoration-style", "decoration-thickness"]),
            _ => false,
        }
}

pub(super) fn clean(style: &str) -> String {
    let begin = super::short(style, MAX * 4);
    // Not half a value.
    let begin = if begin.len() < style.len() { &begin[..begin.rfind(';').unwrap_or(0)] } else { begin };
    // As a browser would, without its rules for strings that break off.
    let style: String = without_comments(begin).chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let mut out = String::new();
    for part in declarations(&style) {
        let Some((name, value)) = part.split_once(':') else { continue };
        let name = name.trim().to_ascii_lowercase();
        if !known(&name) {
            continue;
        }
        let value = if name == "background" { without_urls(value) } else { value.to_string() };
        let value = value.trim();
        if value.is_empty() || !harmless(value) || out.len() + name.len() + value.len() > MAX {
            continue;
        }
        if !out.is_empty() {
            out.push(';');
        }
        out.push_str(&name);
        out.push(':');
        out.push_str(value);
    }
    out
}

fn without_comments(mut s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    while let Some((before, rest)) = s.split_once("/*") {
        out.push_str(before);
        out.push(' ');
        s = rest.split_once("*/").map_or("", |(_, after)| after);
    }
    out + s
}
/// Between semicolons that are in no string and no brackets.
fn declarations(s: &str) -> impl Iterator<Item = &str> {
    let mut quote = None;
    let mut depth = 0u32;
    s.split(move |c| {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(c),
            (None, '(') => depth += 1,
            (None, ')') => depth = depth.saturating_sub(1),
            _ => {}
        }
        c == ';' && quote.is_none() && depth == 0
    })
}
/// The colour next to a picture is still wanted.
fn without_urls(value: &str) -> String {
    let mut out = String::new();
    let mut rest = value;
    // Lower case of ASCII has the same length.
    while let Some(at) = rest.to_ascii_lowercase().find("url(") {
        out.push_str(&rest[..at]);
        rest = rest[at..].split_once(')').map_or("", |(_, after)| after);
        out.push(' ');
    }
    out + rest
}
fn harmless(value: &str) -> bool {
    if value.contains(['\\', '<', '>', '@', '{', '}', '`', ';']) || ["script:", "url("].iter().any(|w| value.to_ascii_lowercase().contains(w)) {
        return false;
    }
    let mut quote = None;
    let mut depth = 0u32;
    let mut word = String::new();
    for c in value.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), _) => {}
            (None, '"' | '\'') => quote = Some(c),
            // A second property. No browser reads it like this, but it has no place here.
            (None, ':') => return false,
            (None, '(') if FUNCTIONS.contains(&word.as_str()) => depth += 1,
            (None, '(') => return false,
            (None, ')') if depth == 0 => return false,
            (None, ')') => depth -= 1,
            _ => {}
        }
        if quote.is_none() && (c.is_alphanumeric() || c == '-' || c == '_') { word.push(c.to_ascii_lowercase()) } else { word.clear() }
    }
    quote.is_none() && depth == 0
}
