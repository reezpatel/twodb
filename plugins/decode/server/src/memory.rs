//! What agents remember.
use crate::{Cx, Decode, Tx, missing, now, shared::put};
use decode_api::*;
use twodb_sdk::{Query, Row, prelude::*};

pub fn register(r: &mut Registrar<Decode>) {
    r.method(async |cx: Cx, q: ListMemories| cx.db().tx(move |tx| list(tx, &q.of)).await);
    r.method(async |cx: Cx, q: ReadMemory| cx.db().tx(move |tx| Ok(find(tx, &q.of, &q.title)?.ok_or_else(missing)?.1)).await);
    r.method(async |cx: Cx, q: SaveMemory| cx.db().tx(move |tx| save(tx, q)).await);
    r.method(async |cx: Cx, q: DeleteMemory| cx.db().tx(move |tx| delete(tx, &q.of, &q.title)).await);
}

fn principal(of: &MemoryOf) -> Option<&str> {
    match of {
        MemoryOf::Global => Some(""),
        MemoryOf::Principal { name } => Some(name),
        MemoryOf::Session { .. } => None,
    }
}
fn of(principal: String) -> MemoryOf {
    if principal.is_empty() { MemoryOf::Global } else { MemoryOf::Principal { name: principal } }
}
fn list(tx: &Tx, wanted: &[MemoryOf]) -> Result<Vec<MemoryInfo>> {
    let shared = |q: Query<MemoryRow>| Ok::<_, Error>(tx.all(q)?.into_iter().map(|m| MemoryInfo { of: of(m.principal), title: m.title, edited_by: m.edited_by, edited_at: m.edited_at }));
    let mut all: Vec<MemoryInfo> = vec![];
    if wanted.is_empty() {
        all.extend(shared(MemoryRow::query())?);
    }
    for w in wanted {
        match w {
            MemoryOf::Session { id } => {
                let q = SessionMemoryRow::query().filter(SessionMemoryRow::SESSION.eq(id.clone()));
                all.extend(tx.all(q)?.into_iter().map(|m| MemoryInfo { of: w.clone(), title: m.title, edited_by: m.user_id, edited_at: m.edited_at }));
            }
            _ => all.extend(shared(MemoryRow::query().filter(MemoryRow::PRINCIPAL.eq(principal(w).unwrap_or_default())))?),
        }
    }
    all.sort_by(|a, b| b.edited_at.cmp(&a.edited_at).then_with(|| a.title.cmp(&b.title)));
    Ok(all)
}
/// Its title as it was written, and its text.
fn find(tx: &Tx, of: &MemoryOf, title: &str) -> Result<Option<(String, String)>> {
    Ok(match of {
        MemoryOf::Session { id } => tx.get(&SessionMemoryRow::id_of(tx.user()?, id, title))?.map(|m: SessionMemoryRow| (m.title, m.text)),
        _ => tx.get(&MemoryRow::id_of(principal(of).unwrap_or_default(), title))?.map(|m: MemoryRow| (m.title, m.text)),
    })
}
fn save(tx: &Tx, q: SaveMemory) -> Result<()> {
    if let Some(was) = &q.was {
        find(tx, &q.of, was)?.ok_or_else(missing)?;
        if !decode_core::same_name(was, &q.title) {
            if find(tx, &q.of, &q.title)?.is_some() {
                return Err(Error::new("decode.name_taken", "There is already a memory with this title."));
            }
            delete(tx, &q.of, was)?;
        }
    }
    let user = tx.user()?;
    match &q.of {
        MemoryOf::Session { id } => put(tx, SessionMemoryRow { id: SessionMemoryRow::id_of(user, id, &q.title), user_id: user, session: id.clone(), title: q.title, text: q.text, edited_at: now() }),
        of => {
            let p = principal(of).unwrap_or_default();
            put(tx, MemoryRow { id: MemoryRow::id_of(p, &q.title), principal: p.into(), title: q.title, text: q.text, edited_by: user, edited_at: now() })
        }
    }
}
fn delete(tx: &Tx, of: &MemoryOf, title: &str) -> Result<()> {
    fn gone<R: Row<Contract = Contract>>(tx: &Tx, key: R::Key) -> Result<()> {
        tx.delete::<R>(&key)
    }
    match of {
        MemoryOf::Session { id } => gone::<SessionMemoryRow>(tx, SessionMemoryRow::id_of(tx.user()?, id, title)),
        _ => gone::<MemoryRow>(tx, MemoryRow::id_of(principal(of).unwrap_or_default(), title)),
    }
}
