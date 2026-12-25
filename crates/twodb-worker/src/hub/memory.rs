//! What agents remember. Works offline, and reaches the other machines with the next sync.
use super::{blocking, now};
use decode_api::*;
use decode_core::{folder_principal, same_name};
use twodb_client::{Rows, Tx, Workspace, contract::{Error, Result, Row}};

#[derive(Clone)]
pub struct Memory(pub(super) Workspace);

/// Whose memory a session uses.
#[derive(Debug, Clone)]
pub struct Place {
    pub session: String,
    /// The name of its folder.
    pub folder: String,
}
impl Place {
    /// `global`, `folder` or `session`.
    pub fn of(&self, level: &str) -> Result<MemoryOf> {
        match level {
            "global" => Ok(MemoryOf::Global),
            "folder" => Ok(MemoryOf::Principal { name: folder_principal(&self.folder) }),
            "session" => Ok(MemoryOf::Session { id: self.session.clone() }),
            _ => Err(Error::new("memory.level", "The level is `global`, `folder` or `session`.")),
        }
    }
}
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub level: &'static str,
    pub title: String,
    pub edited_at: i64,
}

fn missing(title: &str) -> Error {
    Error::new("memory.missing", format!("There is no memory with the title `{title}`."))
}
fn taken(title: &str) -> Error {
    Error::new("memory.exists", format!("There is already a memory with the title `{title}`. Change it with `update_memory`."))
}
fn principal(of: &MemoryOf) -> &str {
    match of {
        MemoryOf::Principal { name } => name,
        _ => "",
    }
}
/// Its title as it was written, and its text.
fn get(r: &Rows, of: &MemoryOf, title: &str) -> Result<Option<(String, String)>> {
    Ok(match of {
        MemoryOf::Session { id } => r.get(&SessionMemoryRow::id_of(r.user(), id, title))?.map(|m: SessionMemoryRow| (m.title, m.text)),
        _ => r.get(&MemoryRow::id_of(principal(of), title))?.map(|m: MemoryRow| (m.title, m.text)),
    })
}
fn put(tx: &Tx, of: &MemoryOf, title: &str, text: &str) -> Result<()> {
    decode_core::memory(title, text)?;
    let (user, at, new) = (tx.user(), now(), get(tx, of, title)?.is_none());
    let (title, text) = (title.to_string(), text.to_string());
    match of {
        MemoryOf::Session { id } => {
            let row = SessionMemoryRow { id: SessionMemoryRow::id_of(user, id, &title), user_id: user, session: id.clone(), title, text, edited_at: at };
            if new { tx.insert(&row) } else { tx.edit(&row.id, |m: &mut SessionMemoryRow| (m.title, m.text, m.edited_at) = (row.title, row.text, at)).map(drop) }
        }
        _ => {
            let p = principal(of).to_string();
            decode_core::principal(&p)?;
            let row = MemoryRow { id: MemoryRow::id_of(&p, &title), principal: p, title, text, edited_by: user, edited_at: at };
            if new { tx.insert(&row) } else { tx.edit(&row.id, |m: &mut MemoryRow| (m.title, m.text, m.edited_by, m.edited_at) = (row.title, row.text, user, at)).map(drop) }
        }
    }
}
fn take_away(tx: &Tx, of: &MemoryOf, title: &str) -> Result<()> {
    if get(tx, of, title)?.is_none() {
        return Err(missing(title));
    }
    match of {
        MemoryOf::Session { id } => tx.delete::<SessionMemoryRow>(&SessionMemoryRow::id_of(tx.user(), id, title)),
        _ => tx.delete::<MemoryRow>(&MemoryRow::id_of(principal(of), title)),
    }
}

impl Memory {
    async fn read_with<T: Send + 'static>(&self, f: impl FnOnce(&Rows) -> Result<T> + Send + 'static) -> Result<T> {
        let w = self.0.clone();
        blocking(move || w.read(f)).await
    }
    async fn edit_with<T: Send + 'static>(&self, f: impl FnOnce(&Tx) -> Result<T> + Send + 'static) -> Result<T> {
        let w = self.0.clone();
        blocking(move || w.edit(f)).await
    }

    /// Of everybody, of this folder and of this session, sorted by title.
    pub async fn list(&self, place: &Place) -> Result<Vec<Entry>> {
        let (p, session) = (folder_principal(&place.folder), place.session.clone());
        self.read_with(move |r| {
            let mut all = vec![];
            for (level, name) in [("global", String::new()), ("folder", p)] {
                let rows = r.all(MemoryRow::query().filter(MemoryRow::PRINCIPAL.eq(name)).order(MemoryRow::TITLE.asc()))?;
                all.extend(rows.into_iter().map(|m| Entry { level, title: m.title, edited_at: m.edited_at }));
            }
            let rows = r.all(SessionMemoryRow::query().filter(SessionMemoryRow::SESSION.eq(session)).order(SessionMemoryRow::TITLE.asc()))?;
            all.extend(rows.into_iter().map(|m| Entry { level: "session", title: m.title, edited_at: m.edited_at }));
            Ok(all)
        })
        .await
    }
    /// Without a level, the nearest one with this title.
    pub async fn read(&self, place: &Place, level: Option<&str>, title: &str) -> Result<String> {
        let levels = level.map_or_else(|| vec!["session", "folder", "global"], |l| vec![l]);
        let of = levels.into_iter().map(|l| place.of(l)).collect::<Result<Vec<_>>>()?;
        let title = title.trim().to_string();
        self.read_with(move |r| {
            for of in of {
                if let Some((_, text)) = get(r, &of, &title)? {
                    return Ok(text);
                }
            }
            Err(missing(&title))
        })
        .await
    }
    pub async fn add(&self, place: &Place, level: &str, title: &str, text: &str) -> Result<()> {
        let (of, title, text) = (place.of(level)?, title.trim().to_string(), text.to_string());
        self.edit_with(move |tx| if get(tx, &of, &title)?.is_some() { Err(taken(&title)) } else { put(tx, &of, &title, &text) }).await
    }
    pub async fn update(&self, place: &Place, level: &str, title: &str, new_title: Option<&str>, text: Option<&str>) -> Result<()> {
        let (of, title) = (place.of(level)?, title.trim().to_string());
        let new = new_title.map(|t| t.trim().to_string());
        let text = text.map(String::from);
        self.edit_with(move |tx| {
            let (old_title, old) = get(tx, &of, &title)?.ok_or_else(|| missing(&title))?;
            let new = new.unwrap_or(old_title);
            if !same_name(&title, &new) {
                if get(tx, &of, &new)?.is_some() {
                    return Err(taken(&new));
                }
                take_away(tx, &of, &title)?;
            }
            put(tx, &of, &new, &text.unwrap_or(old))
        })
        .await
    }
    pub async fn delete(&self, place: &Place, level: &str, title: &str) -> Result<()> {
        let (of, title) = (place.of(level)?, title.trim().to_string());
        self.edit_with(move |tx| take_away(tx, &of, &title)).await
    }
}
