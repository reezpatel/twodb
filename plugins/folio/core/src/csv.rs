//! Lines of a CSV, as spreadsheets read them: commas, `"` around what needs it, and CRLF at the end.

/// At the start of the file, or Excel takes `ä` for something else.
pub const START: &str = "\u{feff}";

/// A text that a spreadsheet would run as a formula gets a `'`. Numbers never go through this, so `-3` stays a number.
///
/// One that looks like that already gets another, so leaving out the first `'` always gives back the text.
pub fn guard(text: &str) -> String {
    if text.trim_start_matches('\'').starts_with(['=', '+', '-', '@', '\t', '\n', '\r']) { format!("'{text}") } else { text.into() }
}
pub fn line(cells: &[String]) -> String {
    let mut out = String::new();
    for (i, c) in cells.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        // A line with one empty cell would be no line at all.
        if c.contains([',', ';', '"', '\n', '\r', '\t']) || c.starts_with(' ') || c.ends_with(' ') || cells.len() == 1 && c.is_empty() {
            out.push('"');
            out.push_str(&c.replace('"', "\"\""));
            out.push('"');
        } else {
            out.push_str(c);
        }
    }
    out + "\r\n"
}
