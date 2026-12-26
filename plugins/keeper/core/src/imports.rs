//! Validated, bounded Netscape bookmark HTML and Keeper JSON v1 interchange.
use crate::{MAX_TEXT, invalid};
use keeper_api::{BookmarkFolderRow, BookmarkRow, BookmarkTagLinkRow, BookmarkTagRow};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use twodb_contract::{Id, Result, UserId};

/// Marker used only to make the canonical-link cache id's type distinct in core.
#[derive(Debug)]
pub enum CanonicalMarker {}
pub const MAX_IMPORT_BYTES: usize = 10 << 20;
pub const MAX_IMPORT_ROWS: usize = 100_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImportFolder {
    pub path: Vec<String>,
    pub name: String,
    pub place: String,
    pub added_at: Option<i64>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImportBookmark {
    pub path: Vec<String>,
    pub url: String,
    pub title: String,
    pub note: String,
    pub tags: Vec<String>,
    pub added_at: Option<i64>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ImportDocument {
    pub folders: Vec<ImportFolder>,
    pub bookmarks: Vec<ImportBookmark>,
}

#[derive(Debug, Clone)]
pub struct PreparedImport {
    pub document: ImportDocument,
    pub skipped: usize,
    pub errors: Vec<keeper_api::ImportError>,
}

pub fn parse(format: &str, content: &str, duplicates: &str, existing: &[BookmarkRow]) -> Result<PreparedImport> {
    if content.len() > MAX_IMPORT_BYTES {
        return Err(crate::error("keeper.limit", "Import at most 10 MiB of UTF-8 text."));
    }
    crate::one_of(duplicates, &["preserve", "skip_exact_duplicates"], "The duplicate policy")?;
    let mut document = match format {
        "html" => parse_netscape(content)?,
        "json" | "json_v1" => parse_json(content)?,
        _ => return Err(crate::error("keeper.import_invalid", "The import format must be html or json_v1.")),
    };
    if document.folders.len() + document.bookmarks.len() > MAX_IMPORT_ROWS {
        return Err(crate::error("keeper.limit", "An import can contain at most 100,000 rows."));
    }
    let mut errors = Vec::new();
    let mut valid = Vec::new();
    for (index, bookmark) in document.bookmarks.drain(..).enumerate() {
        let mut item = bookmark;
        if let Err(e) = validate_bookmark(&item) {
            errors.push(keeper_api::ImportError { row: (index + 1) as u32, code: e.code.to_string(), message: e.message.into_owned() });
            continue;
        }
        item.tags.sort_by_key(|t| t.to_lowercase());
        item.tags.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
        valid.push(item);
    }
    // Exact duplicate comparison with the destination folder happens transactionally on the
    // hub. This pure parser handles only field validation and normalization.
    document.bookmarks = valid;
    document.folders.retain(|f| !f.name.trim().is_empty() && f.name.len() <= 200 && f.path.len() < crate::MAX_DEPTH);
    let _ = existing;
    Ok(PreparedImport { document, skipped: 0, errors })
}

fn validate_bookmark(b: &ImportBookmark) -> Result<()> {
    crate::url::normalize(&b.url)?;
    crate::bounded(&b.title, 2048, "The bookmark title")?;
    crate::bounded(&b.note, MAX_TEXT, "The bookmark note")?;
    if b.path.len() >= crate::MAX_DEPTH || b.tags.len() > 100 || b.tags.iter().any(|t| t.trim().is_empty() || t.len() > 80) {
        return Err(invalid("A bookmark path or tag list is invalid."));
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct JsonEnvelope {
    version: u32,
    #[serde(default)]
    folders: Vec<ImportFolder>,
    #[serde(default)]
    bookmarks: Vec<ImportBookmark>,
}
fn parse_json(content: &str) -> Result<ImportDocument> {
    let parsed: JsonEnvelope = serde_json::from_str(content)
        .map_err(|e| crate::error("keeper.import_invalid", format!("Keeper JSON could not be parsed: {e}")))?;
    if parsed.version != 1 {
        return Err(crate::error("keeper.import_invalid", "Only Keeper JSON version 1 is supported."));
    }
    Ok(ImportDocument { folders: parsed.folders, bookmarks: parsed.bookmarks })
}

/// Non-rendering parser for Netscape's deliberately loose HTML. It decodes only text/attribute
/// entities and treats tags as markup; imported content is never rendered by this code.
pub fn parse_netscape(content: &str) -> Result<ImportDocument> {
    if !content.is_ascii() && std::str::from_utf8(content.as_bytes()).is_err() {
        return Err(crate::error("keeper.import_invalid", "Bookmarks must be UTF-8."));
    }
    let tags = tokenize(content)?;
    let mut document = ImportDocument::default();
    let mut path = Vec::<String>::new();
    let mut open_folder = false;
    let mut open_anchor: Option<(usize, String, Option<i64>)> = None;
    let mut text = String::new();
    let mut last_bookmark_path = Vec::new();
    for token in tags {
        match token {
            Token::Open { name, attrs: _ } if name == "dl" => {
                if open_folder {
                    path.push(decode_entities(text.trim()));
                }
                text.clear();
                open_folder = false;
            }
            Token::Close { name } if name == "dl" => {
                if open_folder {
                    path.push(decode_entities(text.trim()));
                }
                text.clear();
                open_folder = false;
                path.pop();
            }
            Token::Open { name, attrs } if name == "h3" => {
                let _ = attrs;
                text.clear();
                open_folder = true;
            }
            Token::Close { name } if name == "h3" => {
                // Netscape HTML permits an omitted </H3>; keep the pending title until <DL>.
            }
            Token::Open { name, attrs } if name == "a" => {
                let url = attrs.get("href").cloned().unwrap_or_default();
                let added_at = attrs.get("add_date").and_then(|v| v.parse::<i64>().ok()).map(|s| s.saturating_mul(1000));
                let tags: Vec<String> = attrs
                    .get("tags")
                    .map(|v| v.split(',').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect())
                    .unwrap_or_default();
                // tags is moved into text temporarily through a side table encoded in the URL slot.
                open_anchor = Some((document.bookmarks.len(), url, added_at));
                last_bookmark_path = path.clone();
                text.clear();
                // Store tags on a sentinel title prefix only internally, removed below.
                if !tags.is_empty() {
                    text.push_str(&format!("\u{0}{}\u{0}", tags.join("\u{1}")));
                }
            }
            Token::Close { name } if name == "a" => {
                if let Some((_, url, added_at)) = open_anchor.take() {
                    let (tags, title) = if text.starts_with('\0') { split_sentinel(&text) } else { (vec![], text.clone()) };
                    document.bookmarks.push(ImportBookmark {
                        path: last_bookmark_path.clone(),
                        url,
                        title: decode_entities(title.trim()),
                        note: String::new(),
                        tags,
                        added_at,
                    });
                }
                text.clear();
            }
            Token::Text(value) => {
                if open_anchor.is_some() || open_folder {
                    text.push_str(&value);
                }
            }
            _ => {}
        }
    }
    // Materialize unique paths as folders; actual destination assignment is done transactionally.
    let mut paths = BTreeSet::new();
    for b in &document.bookmarks {
        for depth in 0..b.path.len() {
            paths.insert(b.path[..=depth].to_vec());
        }
    }
    document.folders = paths
        .into_iter()
        .filter(|p| p.last().is_some_and(|n| !n.is_empty()))
        .map(|p| ImportFolder {
            path: p[..p.len() - 1].to_vec(),
            name: p.last().cloned().unwrap_or_default(),
            place: String::new(),
            added_at: None,
        })
        .collect();
    Ok(document)
}
fn split_sentinel(text: &str) -> (Vec<String>, String) {
    let rest = &text[1..];
    if let Some(end) = rest.find('\0') {
        let tags = rest[..end].split('\u{1}').filter(|s| !s.is_empty()).map(str::to_string).collect();
        (tags, rest[end + 1..].to_string())
    } else {
        (vec![], text.to_string())
    }
}

#[derive(Debug)]
enum Token {
    Open { name: String, attrs: BTreeMap<String, String> },
    Close { name: String },
    Text(String),
}
fn tokenize(input: &str) -> Result<Vec<Token>> {
    let mut out = Vec::new();
    let mut rest = input;
    while let Some(start) = rest.find('<') {
        if start > 0 {
            out.push(Token::Text(rest[..start].to_string()));
        }
        rest = &rest[start..];
        if rest.starts_with("<!--") {
            let end = rest.find("-->").ok_or_else(|| crate::error("keeper.import_invalid", "An HTML comment is not closed."))?;
            rest = &rest[end + 3..];
            continue;
        }
        let Some(end) = rest.find('>') else {
            return Err(crate::error("keeper.import_invalid", "An HTML tag is not closed."));
        };
        let raw = rest[1..end].trim();
        rest = &rest[end + 1..];
        if raw.starts_with('!') || raw.starts_with('?') {
            continue;
        }
        if let Some(raw) = raw.strip_prefix('/') {
            out.push(Token::Close { name: raw.trim().to_ascii_lowercase() });
            continue;
        }
        let (name, attrs) = parse_open(raw)?;
        if ["dl", "h3", "a", "p", "dt"].contains(&&*name) {
            out.push(Token::Open { name, attrs });
        }
    }
    if !rest.trim().is_empty() {
        out.push(Token::Text(rest.to_string()));
    }
    Ok(out)
}
fn parse_open(raw: &str) -> Result<(String, BTreeMap<String, String>)> {
    let mut name_end = raw.len();
    for (i, c) in raw.char_indices() {
        if c.is_whitespace() || c == '/' {
            name_end = i;
            break;
        }
    }
    let name = raw[..name_end].to_ascii_lowercase();
    let mut attrs = BTreeMap::new();
    let mut at = name_end;
    while at < raw.len() {
        while raw[at..].chars().next().is_some_and(char::is_whitespace) {
            at += raw[at..].chars().next().unwrap().len_utf8();
        }
        if at >= raw.len() || raw.as_bytes()[at] == b'/' {
            break;
        }
        let start = at;
        while at < raw.len() && !raw.as_bytes()[at].is_ascii_whitespace() && raw.as_bytes()[at] != b'=' {
            at += 1;
        }
        let key = raw[start..at].to_ascii_lowercase();
        while at < raw.len() && raw.as_bytes()[at].is_ascii_whitespace() {
            at += 1;
        }
        let mut value = String::new();
        if at < raw.len() && raw.as_bytes()[at] == b'=' {
            at += 1;
            while at < raw.len() && raw.as_bytes()[at].is_ascii_whitespace() {
                at += 1;
            }
            if at < raw.len() && (raw.as_bytes()[at] == b'"' || raw.as_bytes()[at] == b'\'') {
                let quote = raw.as_bytes()[at];
                at += 1;
                let start = at;
                while at < raw.len() && raw.as_bytes()[at] != quote {
                    at += 1;
                }
                if at >= raw.len() {
                    return Err(crate::error("keeper.import_invalid", "An HTML attribute quote is not closed."));
                }
                value = raw[start..at].to_string();
                at += 1;
            } else {
                let start = at;
                while at < raw.len() && !raw.as_bytes()[at].is_ascii_whitespace() {
                    at += 1;
                }
                value = raw[start..at].to_string();
            }
        }
        if !key.is_empty() {
            attrs.insert(key, decode_entities(&value));
        }
    }
    Ok((name, attrs))
}

pub fn decode_entities(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let Some(end) = rest[at..].find(';').map(|e| at + e) else {
            out.push_str(&rest[at..]);
            return out;
        };
        let entity = &rest[at + 1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" | "#39" => Some('\''),
            _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                u32::from_str_radix(&entity[2..], 16).ok().and_then(char::from_u32)
            }
            _ if entity.starts_with('#') => entity[1..].parse::<u32>().ok().and_then(char::from_u32),
            _ => None,
        };
        if let Some(c) = decoded.filter(|c| !c.is_control() || matches!(c, '\n' | '\t')) {
            out.push(c);
        } else {
            out.push_str(&rest[at..=end]);
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

pub fn export_json(document: &ImportDocument) -> Result<String> {
    serde_json::to_string_pretty(&JsonEnvelope { version: 1, folders: document.folders.clone(), bookmarks: document.bookmarks.clone() })
        .map_err(twodb_contract::Error::internal)
}
fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
pub fn export_netscape(document: &ImportDocument) -> String {
    let mut out = String::from(
        "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n",
    );
    let mut current = Vec::<String>::new();
    let mut entries = document.bookmarks.iter().collect::<Vec<_>>();
    entries.sort_by(|a, b| a.path.cmp(&b.path).then_with(|| a.title.cmp(&b.title)));
    for b in entries {
        while current.len() > b.path.len() || !current.iter().zip(&b.path).take(current.len().min(b.path.len())).all(|(a, b)| a == b) {
            if current.is_empty() {
                break;
            }
            current.pop();
            out.push_str("</DL><p>\n");
        }
        while current.len() < b.path.len() {
            let name = &b.path[current.len()];
            out.push_str(&format!("<DT><H3>{}</H3>\n<DL><p>\n", escape(name)));
            current.push(name.clone());
        }
        let added = b.added_at.map(|t| format!(" ADD_DATE=\"{}\"", t / 1000)).unwrap_or_default();
        let tags = if b.tags.is_empty() { String::new() } else { format!(" TAGS=\"{}\"", escape(&b.tags.join(","))) };
        out.push_str(&format!("<DT><A HREF=\"{}\"{}{}>{}</A>\n", escape(&b.url), added, tags, escape(&b.title)));
        if !b.note.is_empty() {
            out.push_str(&format!("<DD>{}\n", escape(&b.note)));
        }
    }
    for _ in 0..current.len() {
        out.push_str("</DL><p>\n");
    }
    out.push_str("</DL><p>\n");
    out
}

pub fn make_document(
    folders: &[BookmarkFolderRow],
    bookmarks: &[BookmarkRow],
    tags: &[BookmarkTagRow],
    links: &[BookmarkTagLinkRow],
    owner: UserId,
) -> Result<ImportDocument> {
    let map: BTreeMap<_, _> = folders.iter().filter(|f| f.owner_id == owner).map(|f| (f.id, f)).collect();
    let tag_names: BTreeMap<_, _> = tags.iter().filter(|t| t.owner_id == owner).map(|t| (t.id, t.name.clone())).collect();
    fn path(map: &BTreeMap<Id<BookmarkFolderRow>, &BookmarkFolderRow>, folder: Option<Id<BookmarkFolderRow>>) -> Result<Vec<String>> {
        let mut out = Vec::new();
        let mut at = folder;
        let mut seen = BTreeSet::new();
        while let Some(id) = at {
            if !seen.insert(id) {
                return Err(invalid("The folder tree contains a cycle."));
            }
            let f = map.get(&id).ok_or_else(crate::not_found)?;
            out.push(f.name.clone());
            at = f.parent_id;
        }
        out.reverse();
        Ok(out)
    }
    let mut document = ImportDocument::default();
    for f in map.values() {
        document.folders.push(ImportFolder {
            path: path(&map, f.parent_id)?,
            name: f.name.clone(),
            place: f.place.clone(),
            added_at: Some(f.created_at),
        });
    }
    for b in bookmarks.iter().filter(|b| b.owner_id == owner) {
        let names = links
            .iter()
            .filter(|l| l.bookmark_id == b.id && l.owner_id == owner)
            .filter_map(|l| tag_names.get(&l.tag_id).cloned())
            .collect();
        document.bookmarks.push(ImportBookmark {
            path: path(&map, b.folder_id)?,
            url: b.url.clone(),
            title: b.title.clone(),
            note: b.note.clone(),
            tags: names,
            added_at: Some(b.added_at),
        });
    }
    Ok(document)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn netscape_round_trip_preserves_duplicates_paths_tags_and_entities() {
        let source = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Dev &amp; Docs</H3><DL><p><DT><A HREF="https://example.com/?a=1&amp;b=2" ADD_DATE="10" TAGS="rust,two">A &lt;title&gt;</A><DD>A note<DT><A HREF="https://example.com/?a=1&amp;b=2">A &lt;title&gt;</A></DL><p></DL><p>"#;
        let doc = parse_netscape(source).unwrap();
        assert_eq!(doc.bookmarks.len(), 2);
        assert_eq!(doc.bookmarks[0].path, ["Dev & Docs"]);
        assert_eq!(doc.bookmarks[0].url, "https://example.com/?a=1&b=2");
        assert_eq!(doc.bookmarks[0].tags, ["rust", "two"]);
        assert_eq!(doc.bookmarks[0].title, "A <title>");
        let html = export_netscape(&doc);
        let again = parse_netscape(&html).unwrap();
        assert_eq!(again.bookmarks.len(), 2);
        assert_eq!(again.bookmarks[0].url, doc.bookmarks[0].url);
    }
    #[test]
    fn json_requires_version_one_and_bounds_input() {
        assert!(parse("json_v1", r#"{"version":2,"bookmarks":[]}"#, "preserve", &[]).is_err());
        let doc = ImportDocument {
            folders: vec![],
            bookmarks: vec![ImportBookmark {
                path: vec!["One".into()],
                url: "https://example.com".into(),
                title: "One".into(),
                note: "n".into(),
                tags: vec!["t".into()],
                added_at: Some(1000),
            }],
        };
        let text = export_json(&doc).unwrap();
        assert_eq!(parse("json_v1", &text, "preserve", &[]).unwrap().document, doc);
    }
}
