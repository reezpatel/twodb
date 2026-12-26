use crate::{Cx, Layers, Tx, boards, diagrams, limit, live, not_found, tables::*};
use layers_api::{Change, *};
use layers_core::merge::Counts;
use twodb_sdk::prelude::*;

/// Of each diagram. The oldest go first.
const KEPT: usize = 200;
const LISTED: u32 = 300;
const TRIES: usize = 8;

pub fn register(r: &mut Registrar<Layers>) {
    r.method(list);
    r.method(async |cx: Cx, r: UndoChange| swap(cx, r.id, false).await);
    r.method(async |cx: Cx, r: RedoChange| swap(cx, r.id, true).await);
}

/// The oldest first.
fn of(tx: &Tx, diagram: Id<Diagram>) -> Result<Vec<ChangeRow>> {
    tx.all(ChangeRow::query().filter(ChangeRow::DIAGRAM_ID.eq(diagram)).order(ChangeRow::NUMBER.asc()).all_spaces())
}
fn text(s: &State) -> Result<String> {
    serde_json::to_string(s).map_err(Error::internal)
}
/// `d` is the diagram after the change, or the one that is deleted. `before` is what was there.
pub fn add(tx: &Tx, d: &DiagramRow, before: Option<&DiagramRow>, what: ChangeKind, n: Counts, (label, made_by, agent): (String, UserId, String)) -> Result<Id<Change>> {
    let mut all = of(tx, d.id)?;
    // What was undone cannot come back after this.
    for c in all.extract_if(.., |c| c.undone) {
        tx.delete::<ChangeRow>(&c.id)?;
    }
    let too_many = (all.len() + 1).saturating_sub(KEPT);
    for c in &all[..too_many] {
        tx.delete::<ChangeRow>(&c.id)?;
    }
    let id = Id::new();
    tx.insert(&ChangeRow {
        id, board_id: d.board_id, diagram_id: d.id, number: all.last().map_or(1, |c| c.number + 1), key: d.key.clone(), title: d.title.clone(),
        what: match what { ChangeKind::Created => "created", ChangeKind::Changed => "changed", ChangeKind::Deleted => "deleted" }.into(),
        added: n.added as u32, changed: n.changed as u32, removed: n.removed as u32, label, made_by, agent, at: tx.now(), undone: false,
        state: before.map(|b| text(&diagrams::state(b)?)).transpose()?,
    })?;
    Ok(id)
}
/// The next one to undo, and the next one to bring back.
fn next(all: &[ChangeRow]) -> (Option<Id<Change>>, Option<Id<Change>>) {
    (all.iter().rev().find(|c| !c.undone).map(|c| c.id), all.iter().find(|c| c.undone).map(|c| c.id))
}

async fn list(cx: Cx, r: ListChanges) -> Result<Vec<ChangeInfo>> {
    cx.db().tx(move |tx| {
        boards::board(tx, r.board)?;
        let mut q = ChangeRow::query().filter(ChangeRow::BOARD_ID.eq(r.board)).order(ChangeRow::AT.desc()).order(ChangeRow::NUMBER.desc()).limit(LISTED).all_spaces();
        if let Some(k) = &r.key {
            q = q.filter(ChangeRow::DIAGRAM_ID.eq(diagrams::id(r.board, k)));
        }
        let all = tx.all(q)?;
        let mut nexts = std::collections::BTreeMap::new();
        for c in &all {
            if let std::collections::btree_map::Entry::Vacant(e) = nexts.entry(c.diagram_id) {
                e.insert(next(&of(tx, c.diagram_id)?));
            }
        }
        Ok(all.into_iter().map(|c| {
            let (undo, redo) = nexts[&c.diagram_id];
            let what = match &*c.what { "created" => ChangeKind::Created, "deleted" => ChangeKind::Deleted, _ => ChangeKind::Changed };
            ChangeInfo { next: if c.undone { redo } else { undo } == Some(c.id), id: c.id, key: c.key, title: c.title, what, added: c.added, changed: c.changed, removed: c.removed, label: c.label, by: c.made_by, agent: c.agent, at: c.at, undone: c.undone }
        }).collect())
    }).await
}

/// Swaps the diagram with the state on the other side of the change.
async fn swap(cx: Cx, id: Id<Change>, undone: bool) -> Result<Swapped> {
    let me = cx.user()?;
    for _ in 0..TRIES {
        // The change as it is, and the version of the diagram.
        let (c, version) = cx.db().tx(move |tx| {
            let c = tx.get::<ChangeRow>(&id)?.ok_or_else(not_found)?;
            boards::open(tx, c.board_id)?;
            allowed(tx, &c, undone)?;
            let version = tx.get::<DiagramRow>(&c.diagram_id)?.map(|d| d.version);
            Ok::<_, Error>((c, version))
        }).await?;
        let to: Option<State> = c.state.as_deref().map(serde_json::from_str).transpose().map_err(Error::internal)?;
        let drawn = match &to {
            Some(s) => Some(diagrams::draw(c.diagram_id, s).await?),
            None => None,
        };
        let done = cx.db().tx(move |tx| {
            boards::open(tx, c.board_id)?;
            let Some(c) = tx.get::<ChangeRow>(&c.id)? else { return Err(not_found()) };
            allowed(tx, &c, undone)?;
            let old = tx.get::<DiagramRow>(&c.diagram_id)?;
            if old.as_ref().map(|d| d.version) != version {
                return Ok(None);
            }
            let other = old.as_ref().map(|d| text(&diagrams::state(d)?)).transpose()?;
            let told = match (to, drawn) {
                (Some(mut s), Some(drawn)) => {
                    match &old {
                        Some(o) => (s.x, s.y) = (o.x, o.y),
                        None if diagrams::of(tx, c.board_id)?.len() >= diagrams::MOST => return Err(limit(format!("A board has at most {} diagrams.", diagrams::MOST))),
                        None => {}
                    }
                    let now = tx.now();
                    let version = old.as_ref().map_or(now, |o| now.max(o.version + 1));
                    let new = diagrams::row(c.diagram_id, c.board_id, &c.key, &s, &drawn, version, (me, String::new()), now)?;
                    diagrams::save(tx, &new, old.as_ref())?
                }
                _ => {
                    if old.is_some() {
                        tx.delete::<DiagramRow>(&c.diagram_id)?;
                    }
                    boards::edited(tx, c.board_id)?;
                    vec![c.diagram_id]
                }
            };
            tx.edit(&c.id, |c: &mut ChangeRow| (c.state, c.undone) = (other, !undone))?;
            live::tell(tx, c.board_id, News::Diagrams { ids: told })?;
            Ok(Some(Swapped { there: tx.get::<DiagramRow>(&c.diagram_id)?.is_some(), key: c.key }))
        }).await?;
        if let Some(done) = done {
            return Ok(done);
        }
    }
    Err(Error::new("layers.busy", "Others are changing this diagram all the time. Try again in a moment."))
}
fn allowed(tx: &Tx, c: &ChangeRow, undone: bool) -> Result<()> {
    let (undo, redo) = next(&of(tx, c.diagram_id)?);
    match (undone, c.undone) {
        (false, true) => Err(Error::new("layers.not_next", "This change is undone already.")),
        (true, false) => Err(Error::new("layers.not_next", "This change is not undone.")),
        _ if if undone { redo } else { undo } == Some(c.id) => Ok(()),
        (false, _) => Err(Error::new("layers.not_next", "This diagram was changed again since. Undo the newer changes first.")),
        (true, _) => Err(Error::new("layers.not_next", "Bring back the change that was before it first.")),
    }
}
