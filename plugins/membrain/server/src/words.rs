//! What `<@id>` in a text stands for.
use crate::{Cx, tables::*};
use membrain_api::*;
use membrain_core::words::mentions;
use std::collections::HashMap;
use twodb_sdk::prelude::*;

pub type Names = HashMap<String, Reference>;

/// All that these texts name, as far as this user may see it.
pub fn names<'a>(tx: &crate::Tx, texts: impl IntoIterator<Item = &'a str>) -> Result<Names> {
    let mut out = Names::new();
    let mut people = None;
    for id in texts.into_iter().flat_map(mentions) {
        if out.contains_key(id) {
            continue;
        }
        let people = match &mut people {
            Some(p) => p,
            p => p.insert(tx.members()?),
        };
        let one = |kind, name| Reference { kind, id: id.into(), name };
        let found = if let Some(m) = people.iter().find(|m| m.user.to_string() == id) {
            Some(one(ReferenceKind::Person, m.name.clone()))
        } else if let Some(n) = id.parse().ok().map(|id| tx.get::<NiriRow>(&id)).transpose()?.flatten() {
            Some(one(ReferenceKind::Niri, n.name))
        } else {
            id.parse().ok().map(|id| tx.get::<SurfaceRow>(&id)).transpose()?.flatten().map(|s| one(ReferenceKind::Surface, s.title))
        };
        out.extend(found.map(|r| (id.to_owned(), r)));
    }
    Ok(out)
}

pub async fn find(cx: Cx, q: FindReferences) -> Result<Vec<Reference>> {
    cx.user()?;
    let text = q.text.trim().to_lowercase();
    cx.db()
        .tx(move |tx| {
            let people = tx.members()?.into_iter().map(|m| (ReferenceKind::Person, m.user.to_string(), m.name));
            let niris = tx.all(NiriRow::query().order(NiriRow::USED_AT.desc()).limit(300))?.into_iter().map(|n| (ReferenceKind::Niri, n.id.to_string(), n.name));
            let surfaces = SurfaceRow::query().filter(SurfaceRow::ARCHIVED.eq(false)).order(SurfaceRow::CHANGED_AT.desc()).limit(300);
            let surfaces = tx.all(surfaces)?.into_iter().map(|s| (ReferenceKind::Surface, s.id.to_string(), s.title));
            let fits = people.chain(niris).chain(surfaces).filter(|x| x.2.to_lowercase().contains(&text));
            Ok(fits.take(20).map(|(kind, id, name)| Reference { kind, id, name }).collect())
        })
        .await
}
