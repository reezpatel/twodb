//! Matches an app's tables with the hub's, by name.
//!
//! In messages, tables and columns are numbers from the app's own schema. The app describes that
//! schema once; after that it only sends a hash of the description.
use crate::{Error, Result, Schema, wire::*};
use std::collections::HashSet;

pub(crate) struct AppTable {
    pub name: String,
    /// How many columns the app has in this table.
    pub width: usize,
    /// The hub's table, and its column for each of the app's columns. The reason if they do not fit.
    pub hub: std::result::Result<(usize, Vec<usize>), u8>,
}

pub(crate) struct App {
    pub hash: u64,
    pub tables: Vec<AppTable>,
    /// The app's table for each of the hub's tables.
    pub by_hub: Vec<Option<usize>>,
}

pub(crate) fn describe(s: &Schema) -> Vec<u8> {
    let mut w = Writer::default();
    w.uint(s.tables.iter().filter(|t| !s.retired.contains(&t.name)).count() as u64);
    for t in s.tables.iter().filter(|t| !s.retired.contains(&t.name)) {
        w.str(&t.name);
        w.str(&t.kind());
        w.uint(t.versions().0);
        w.uint(t.columns.len() as u64);
        for c in &t.columns {
            w.str(&c.name);
            w.str(&c.kind());
        }
    }
    w.done()
}

impl App {
    pub fn read(description: &[u8], s: &Schema, paused: &HashSet<String>) -> Result<App> {
        let mut r = Reader(description);
        let count = r.uint()?;
        if count > 255 {
            return Err(Error::Protocol("too many tables"));
        }
        let mut tables: Vec<AppTable> = vec![];
        let mut by_hub = vec![None; s.tables.len()];
        for i in 0..count as usize {
            let (name, kind, version, width) = (r.str()?, r.str()?, r.uint()?, r.uint()?);
            if width > 250 || tables.iter().any(|t| t.name == name) {
                return Err(Error::Protocol("invalid schema"));
            }
            let t = s.tables.iter().position(|t| t.name == name);
            let mut fits = match t {
                None if s.retired.contains(name) => Err(PAUSED),
                None => Err(HUB_OUTDATED),
                Some(_) if paused.contains(name) => Err(PAUSED),
                Some(t) if version < s.tables[t].versions().1 => Err(APP_OUTDATED),
                Some(t) if s.tables[t].kind() != kind => Err(DIFFERENT),
                Some(t) => Ok((t, vec![])),
            };
            for _ in 0..width {
                let (column, kind) = (r.str()?, r.str()?);
                let Ok((t, columns)) = &mut fits else { continue };
                match s.tables[*t].columns.iter().position(|c| c.name == column) {
                    None => fits = Err(HUB_OUTDATED),
                    Some(c) if s.tables[*t].columns[c].kind() != kind => fits = Err(DIFFERENT),
                    Some(c) if columns.contains(&c) => return Err(Error::Protocol("invalid schema")),
                    Some(c) => columns.push(c),
                }
            }
            if let Ok((t, columns)) = &fits {
                let hub = &s.tables[*t];
                if (0..hub.columns.len()).any(|c| hub.is_id(c) && !columns.contains(&c)) {
                    return Err(Error::Protocol("id columns missing"));
                }
                // Children wait together with their parent.
                if let Some((p, _, _)) = s.parent_of(hub) {
                    match by_hub[p] {
                        Some(_) => {}
                        None => fits = Err(tables.iter().find(|x| x.name == s.tables[p].name).and_then(|x| x.hub.as_ref().err()).copied().unwrap_or(DIFFERENT)),
                    }
                }
            }
            if let Ok((t, _)) = &fits {
                by_hub[*t] = Some(i);
            }
            tables.push(AppTable { name: name.into(), width: width as usize, hub: fits });
        }
        // If a table that decides who has access waits, everything it gives access to waits too.
        // Otherwise the hub would refuse, and so undo, the first message of a new chat.
        for g in &s.grants {
            let Some(reason) = tables.iter().filter(|t| g.tables.contains(&t.name)).find_map(|t| t.hub.as_ref().err().copied()) else { continue };
            for t in &mut tables {
                let Ok((hub, _)) = &t.hub else { continue };
                let (hub, kind) = (*hub, s.scope_filter(&s.tables[*hub]).0);
                let depends = kind != "all" && kind != "user" && !s.labels.contains(&kind) && g.kind.as_ref().is_none_or(|k| *k == kind);
                if depends {
                    by_hub[hub] = None;
                    t.hub = Err(reason);
                }
            }
        }
        Ok(App { hash: crate::state::hash(description), tables, by_hub })
    }

    /// The app's number and the columns it knows, for one of the hub's tables.
    pub fn table(&self, hub: usize) -> Option<(usize, &[usize])> {
        let i = self.by_hub[hub]?;
        self.tables[i].hub.as_ref().ok().map(|(_, c)| (i, c.as_slice()))
    }
}
