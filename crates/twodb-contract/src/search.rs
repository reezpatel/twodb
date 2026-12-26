//! Which columns can be searched, and what a person typed.
use crate::{Json, TableInfo};

/// Longer than anything a person types. What follows is ignored.
const LONGEST: usize = 1000;
/// Each one takes time. More words than this are ignored too.
const MOST_WORDS: usize = 20;

/// A type of column that has text to search.
#[diagnostic::on_unimplemented(message = "`{Self}` has no text to search", note = "possible are String, Option<String>, and Json<..>, of which only the texts inside count")]
pub trait SearchText {
    #[doc(hidden)]
    const JSON: bool = false;
}
impl SearchText for String {}
impl<T: SearchText> SearchText for Option<T> {
    const JSON: bool = T::JSON;
}
impl<T> SearchText for Json<T> {
    const JSON: bool = true;
}

/// A table with a search, and the columns it looks into.
#[derive(Debug, Clone)]
pub struct SearchInfo {
    pub table: TableInfo,
    pub columns: Vec<SearchColumn>,
}
#[derive(Debug, Clone, Copy)]
pub struct SearchColumn {
    /// The table itself, or one whose rows have the same ids.
    pub table: TableInfo,
    pub name: &'static str,
    pub json: bool,
}
impl SearchInfo {
    /// The FTS5 table. Its `rowid` is the [`row_number`](TableInfo::row_number) of the row.
    pub fn index_name(&self) -> String {
        // No table of a plugin starts with `_`, so nothing else has this name.
        format!("_kernel__search_{}", self.table.full_name())
    }
    #[doc(hidden)]
    pub fn uses_server_table(&self) -> bool {
        !self.table.sync || self.columns.iter().any(|c| !c.table.sync)
    }
    /// The other tables it looks into, each once.
    pub fn others(&self) -> Vec<TableInfo> {
        let mut found: Vec<TableInfo> = vec![];
        for c in &self.columns {
            if c.table.name != self.table.name && !found.iter().any(|f| f.name == c.table.name) {
                found.push(c.table);
            }
        }
        found
    }
}

/// Turns what a person typed into a query for FTS5: all words must be there. A `*` at the end finds
/// everything that starts with it, from two letters on: with one, nearly every row would match and take long.
/// Quotation marks keep words together. Any text is fine. `None` if
/// there is no word in it.
pub fn search_words(text: &str) -> Option<String> {
    let mut text = text;
    if let Some((end, _)) = text.char_indices().nth(LONGEST) {
        // Not in the middle of a word, which would find nothing.
        text = &text[..end];
        text = text.rfind(char::is_whitespace).map_or(text, |i| &text[..i]);
    }
    let mut found: Vec<String> = vec![];
    let mut add = |words: &str, start_only: bool| {
        // Without a letter or digit it is no word, and FTS5 would find nothing.
        if words.chars().any(char::is_alphanumeric) {
            let words = words.replace(['\0', '"'], " ");
            let start_only = start_only && words.trim_matches(|c: char| c.is_ascii() && !c.is_ascii_alphanumeric()).len() > 1;
            let words = format!("\"{words}\"{}", if start_only { "*" } else { "" });
            if found.len() < MOST_WORDS && !found.contains(&words) {
                found.push(words);
            }
        }
    };
    // Phones write other quotation marks. Every second part is inside of them.
    let mut parts = text.split(['"', '\u{201c}', '\u{201d}', '\u{201e}']).enumerate().peekable();
    let mut taken = false;
    while let Some((i, part)) = parts.next() {
        if i % 2 == 1 {
            taken = parts.peek().is_some_and(|(_, next)| next.starts_with('*'));
            add(part, taken);
            continue;
        }
        let part = if std::mem::take(&mut taken) { &part[1..] } else { part };
        for word in part.split_whitespace() {
            add(word, word.ends_with('*'));
        }
    }
    (!found.is_empty()).then(|| found.join(" AND "))
}

#[cfg(test)]
mod tests {
    use super::search_words;

    #[test]
    fn what_people_type() {
        for (typed, wanted) in [
            ("invoice", r#""invoice""#),
            ("  Fish & chips ", r#""Fish" AND "chips""#),
            ("inv* 2024", r#""inv*"* AND "2024""#),
            (r#"a "annual report" b"#, r#""a" AND "annual report" AND "b""#),
            (r#""annual rep"* x"#, r#""annual rep"* AND "x""#),
            ("\u{201c}annual report\u{201d}", r#""annual report""#),
            (r#"x "not closed"#, r#""x" AND "not closed""#),
            ("a OR b NOT", r#""a" AND "OR" AND "b" AND "NOT""#),
            ("asha@example.com", r#""asha@example.com""#),
            ("a\0b", r#""a b""#),
            ("a* ab* -a* 猫*", r#""a*" AND "ab*"* AND "-a*" AND "猫*"*"#),
        ] {
            assert_eq!(search_words(typed).as_deref(), Some(wanted), "{typed}");
        }
        for nothing in ["", "  ", "*", "\"", "\"\"*", "&", "- ( ) : ^ {}", "\0"] {
            assert_eq!(search_words(nothing), None, "{nothing}");
        }
    }

    #[test]
    fn long_texts_are_cut_between_words() {
        let typed = format!("{}höher", " ".repeat(997));
        assert_eq!(search_words(&typed), None);
        assert_eq!(search_words(&format!("a {typed}")).unwrap(), "\"a\"");
        assert_eq!(search_words(&"höher ".repeat(5000)).unwrap(), "\"höher\"");
        let many: String = (0..100).map(|n| format!("{n}* ")).collect();
        assert_eq!(search_words(&many).unwrap().split(" AND ").count(), 20);
        assert!(search_words(&"ö".repeat(5000)).is_some());
    }
}
