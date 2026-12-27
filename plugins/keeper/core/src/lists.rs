//! Pure list/search implementation shared by the hub and offline clients.
use crate::{invalid, store::Rows};
use keeper_api::*;
use std::cmp::Ordering;
use twodb_contract::{Id, Result, Row};

pub fn page_size(count: u32) -> usize {
    if count == 0 { 50 } else { count.min(100) as usize }
}
fn offset(after: Option<&str>) -> Result<usize> {
    let Some(after) = after else { return Ok(0) };
    let n = after.parse::<usize>().map_err(|_| invalid("The page cursor is invalid."))?;
    if n > 1_000_000 { Err(invalid("The page cursor is invalid.")) } else { Ok(n) }
}
fn next(at: usize, total: usize, count: usize) -> Option<String> {
    (at + count < total).then(|| (at + count).to_string())
}

fn descendant(s: &impl Rows, root: Id<BookmarkFolderRow>, candidate: Option<Id<BookmarkFolderRow>>) -> Result<bool> {
    let mut at = candidate;
    let mut seen = std::collections::BTreeSet::new();
    while let Some(id) = at {
        if id == root {
            return Ok(true);
        }
        if !seen.insert(id) {
            return Ok(false);
        }
        at = s.get::<BookmarkFolderRow>(&id)?.and_then(|f| f.parent_id);
    }
    Ok(false)
}

pub fn bookmarks(s: &impl Rows, r: ListBookmarks) -> Result<BookmarkPage> {
    crate::one_of(&r.sort, &["created", "title", "place", "url"], "The bookmark sort")?;
    let count = page_size(r.count);
    let at = offset(r.after.as_deref())?;
    if let Some(folder) = r.folder {
        s.get::<BookmarkFolderRow>(&folder)?.ok_or_else(crate::not_found)?;
    }
    let mut rows = Vec::new();
    for b in s.all(BookmarkRow::query().filter(BookmarkRow::ARCHIVED.eq(r.archived)))? {
        if let Some(folder) = r.folder {
            let inside = if r.recursive { descendant(s, folder, b.folder_id)? } else { b.folder_id == Some(folder) };
            if !inside {
                continue;
            }
        }
        if !r.tags.is_empty() {
            let links = s.all(BookmarkTagLinkRow::query().filter(BookmarkTagLinkRow::BOOKMARK_ID.eq(b.id)))?;
            if !r.tags.iter().all(|tag| links.iter().any(|l| l.tag_id == *tag)) {
                continue;
            }
        }
        rows.push(b);
    }
    rows.sort_by(|a, b| {
        let order = match &*r.sort {
            "title" => display_title(&a.title, &a.resolved_title, &a.url)
                .to_lowercase()
                .cmp(&display_title(&b.title, &b.resolved_title, &b.url).to_lowercase()),
            "place" => a.place.cmp(&b.place),
            "url" => a.url.cmp(&b.url),
            _ => b.created_at.cmp(&a.created_at),
        };
        order.then_with(|| a.id.cmp(&b.id))
    });
    let total = rows.len();
    let bookmarks = rows.into_iter().skip(at).take(count).collect();
    Ok(BookmarkPage { bookmarks, next: next(at, total, count) })
}

pub fn display_title<'a>(title: &'a str, resolved: &'a str, url: &'a str) -> &'a str {
    if !title.trim().is_empty() {
        title
    } else if !resolved.trim().is_empty() {
        resolved
    } else {
        url
    }
}
fn contains(haystack: &str, needle: &str) -> bool {
    haystack.to_lowercase().contains(needle)
}
fn score(title: &str, url: &str, note: &str, tags: &[String], query: &str) -> Option<(u8, String)> {
    if query.is_empty() {
        return Some((9, String::new()));
    }
    let display = display_title(title, "", url);
    let lower = display.to_lowercase();
    let rank = if lower == query || url.to_lowercase() == query {
        0
    } else if lower.starts_with(query) {
        1
    } else if contains(url, query) {
        2
    } else if contains(display, query) {
        3
    } else if contains(note, query) {
        4
    } else if tags.iter().any(|t| contains(t, query)) {
        5
    } else {
        return None;
    };
    Some((rank, lower))
}

pub fn search(s: &impl Rows, r: Search) -> Result<SearchPage> {
    crate::one_of(&r.scope, &["bookmarks", "pins", "all"], "The search scope")?;
    crate::bounded(&r.text, 512, "The search text")?;
    let count = page_size(r.count);
    let at = offset(r.after.as_deref())?;
    let query = r.text.trim().to_lowercase();
    if let Some(board) = r.board {
        crate::checks::board_of(s, board)?;
    }
    let mut found = Vec::<((u8, String), i64, String, SearchResult)>::new();
    if r.scope != "pins" {
        for b in s.all(BookmarkRow::query().filter(BookmarkRow::ARCHIVED.eq(false)))? {
            let links = s.all(BookmarkTagLinkRow::query().filter(BookmarkTagLinkRow::BOOKMARK_ID.eq(b.id)))?;
            let mut tags = Vec::new();
            for link in links {
                if let Some(t) = s.get::<BookmarkTagRow>(&link.tag_id)? {
                    tags.push(t.name);
                }
            }
            if let Some(rank) = score(display_title(&b.title, &b.resolved_title, &b.url), &b.url, &b.note, &tags, &query) {
                found.push((rank, b.created_at, format!("b:{}", b.id), SearchResult::Bookmark(b)));
            }
        }
    }
    if r.scope != "bookmarks" {
        for p in s.all(PinRow::query().filter(PinRow::ARCHIVED.eq(false)))? {
            if r.board.is_some_and(|b| p.board_id != b) {
                continue;
            }
            let Some(board) = s.get::<BoardRow>(&p.board_id)? else { continue };
            if board.archived {
                continue;
            }
            let links = s.all(PinTagRow::query().filter(PinTagRow::BOARD_ID.eq(p.board_id)).filter(PinTagRow::PIN_ID.eq(p.id)))?;
            let mut names = Vec::new();
            let mut ids = Vec::new();
            for link in links {
                if let Some(t) = s.get::<BoardTagRow>(&(p.board_id, link.tag_id))? {
                    names.push(t.name);
                    ids.push(t.id);
                }
            }
            if let Some(rank) = score(display_title(&p.title, &p.resolved_title, &p.url), &p.url, &p.note, &names, &query) {
                found.push((
                    rank,
                    p.created_at,
                    format!("p:{}:{}", p.board_id, p.id),
                    SearchResult::Pin(PinInfo { pin: p, board_name: board.name, tags: ids }),
                ));
            }
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)).then_with(|| a.2.cmp(&b.2)));
    let total = found.len();
    let results = found.into_iter().skip(at).take(count).map(|(_, _, _, result)| result).collect();
    Ok(SearchPage { results, next: next(at, total, count) })
}

pub fn compare_places(a: &str, b: &str) -> Ordering {
    a.cmp(b)
}
