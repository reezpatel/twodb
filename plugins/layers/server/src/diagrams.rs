use crate::{Cx, Layers, Tx, boards, changes, invalid, limit, line, live, slow, tables::*};
use layers_api::*;
use layers_core::{Drawing, Finding, Paint, TYPES, Type, Wrong, board, merge, scene::{Rect, escape}};
use serde_json::{Value, json};
use twodb_sdk::prelude::*;

pub const MOST: usize = 100;
const TEXT_BYTES: usize = 100_000;
const DATA_BYTES: usize = 700_000;
/// How often it is tried again if others change the same diagram meanwhile.
const TRIES: usize = 8;
/// A person can drag a diagram as far as this.
const FAR: f64 = 1e6;

pub fn register(r: &mut Registrar<Layers>) {
    r.method(put);
    r.method(get);
    r.method(move_it);
    r.method(delete);
}

pub fn id(board: Id<Board>, key: &str) -> Id<Diagram> {
    Id::derived("layers.diagram", &format!("{board}/{key}"))
}
/// As one reads them: row by row, from the left.
pub fn of(tx: &Tx, board: Id<Board>) -> Result<Vec<DiagramRow>> {
    let mut left = tx.all(DiagramRow::query().filter(DiagramRow::BOARD_ID.eq(board)).all_spaces())?;
    left.sort_by(|a, b| a.y.total_cmp(&b.y).then(a.x.total_cmp(&b.x)));
    let mut out = Vec::with_capacity(left.len());
    while let Some(first) = left.first() {
        // Placed by hand, they are never at exactly the same height.
        let middle = first.y + first.height / 2.0;
        let (mut row, rest): (Vec<_>, Vec<_>) = left.into_iter().partition(|d| d.y <= middle);
        row.sort_by(|a, b| a.x.total_cmp(&b.x));
        out.append(&mut row);
        left = rest;
    }
    Ok(out)
}
pub fn find(tx: &Tx, board: Id<Board>, key: &str) -> Result<DiagramRow> {
    boards::board(tx, board)?;
    if let Some(d) = tx.get::<DiagramRow>(&id(board, key))? {
        return Ok(d);
    }
    let all: Vec<String> = of(tx, board)?.into_iter().map(|d| d.key).collect();
    Err(Error::new("layers.not_found", format!("There is no diagram \"{key}\" on this board. There are: {}.", if all.is_empty() { "none".into() } else { all.join(", ") })))
}
fn json_of(d: &DiagramRow) -> Result<Value> {
    serde_json::from_str(&d.data).map_err(Error::internal)
}
fn form(data: &Value) -> String {
    data.get("form").and_then(Value::as_str).unwrap_or_default().replace('_', "-")
}
pub fn info(d: DiagramRow) -> Result<DiagramInfo> {
    let data = json_of(&d)?;
    let form = form(&data);
    let parts = merge::all(&data).into_iter().filter(|(k, _)| d.svg.contains(&format!("data-part=\"{}\"", escape(k)))).map(|(key, name)| PartInfo { key, name }).collect();
    Ok(DiagramInfo { id: d.id, key: d.key, kind: d.kind, form, title: d.title, text: d.text, x: d.x, y: d.y, width: d.width, height: d.height, svg: d.svg, parts, version: d.version, edited_by: d.edited_by, agent: d.agent, edited_at: d.edited_at })
}
pub fn state(d: &DiagramRow) -> Result<State> {
    Ok(State { kind: d.kind.clone(), title: d.title.clone(), data: json_of(d)?, text: d.text.clone(), x: d.x, y: d.y })
}
pub fn at(d: &DiagramRow) -> Rect {
    Rect::new(d.x, d.y, d.width, d.height)
}
pub fn findings(all: &[Finding]) -> Vec<FindingInfo> {
    all.iter().map(|f| FindingInfo { code: f.code.into(), parts: f.parts.clone(), text: f.text.clone() }).collect()
}

fn wrong(w: Wrong) -> Error {
    let text = if w.at.is_empty() { w.why.clone() } else { format!("{}: {}", w.at, w.why) };
    Error { data: Some(json!({ "at": w.at, "why": w.why })), ..Error::new("layers.data", text) }
}
/// The drawing of a state. Takes a while.
pub struct Drawn {
    pub findings: Vec<Finding>,
    pub width: f64,
    pub height: f64,
    pub svg: String,
    pub words: String,
}
pub async fn draw(id: Id<Diagram>, state: &State) -> Result<Drawn> {
    let (kind, title, data) = (state.kind.clone(), state.title.clone(), state.data.clone());
    slow(move || {
        let d: Drawing = layers_core::draw(&kind, &data).map_err(wrong)?;
        let svg = d.svg(&title, "", &format!("d{}", id.to_string().to_lowercase()), Paint::Roles);
        let mut findings = d.findings().to_vec();
        if title.is_empty() {
            findings.push(Finding { code: "no_title", parts: vec![], text: "This diagram has no title. Give it one in `title`, so people find it on the board.".into() });
        }
        Ok(Drawn { findings, width: d.view.w, height: d.view.h, svg, words: d.words() })
    }).await?
}
pub fn row(id: Id<Diagram>, board: Id<Board>, key: &str, s: &State, d: &Drawn, version: i64, who: (UserId, String), now: i64) -> Result<DiagramRow> {
    Ok(DiagramRow {
        id, board_id: board, key: key.into(), kind: s.kind.clone(), title: s.title.clone(), data: serde_json::to_string(&s.data).map_err(Error::internal)?, text: s.text.clone(),
        x: s.x, y: s.y, width: d.width, height: d.height, svg: d.svg.clone(), words: d.words.clone(), version, edited_by: who.0, agent: who.1, edited_at: now,
    })
}
/// Saves it, and moves others that would be below it. The ids of all that are different now.
pub fn save(tx: &Tx, new: &DiagramRow, old: Option<&DiagramRow>) -> Result<Vec<Id<Diagram>>> {
    match old {
        None => tx.insert(new)?,
        Some(_) => tx.edit(&new.id, |d: &mut DiagramRow| *d = new.clone()).map(drop)?,
    }
    let mut told = vec![new.id];
    // If it only became smaller, or stayed as it is, the others stay too. A person may have put them close to it.
    if old.is_none_or(|o| new.width > o.width || new.height > o.height) {
        let others: Vec<DiagramRow> = of(tx, new.board_id)?.into_iter().filter(|d| d.id != new.id).collect();
        for (i, to) in board::make_room(at(new), &others.iter().map(at).collect::<Vec<_>>()) {
            tx.edit(&others[i].id, |d: &mut DiagramRow| (d.x, d.y) = (to.x, to.y))?;
            told.push(others[i].id);
        }
    }
    boards::edited(tx, new.board_id)?;
    Ok(told)
}
/// Who draws: the name the agent gives itself, else the plugin it works for.
pub fn agent(cx: &Cx, given: &str) -> Result<String> {
    let given = line("The name of the agent", given, 60)?;
    Ok(match cx.caller() {
        Principal::Agent { plugin, .. } if given.is_empty() => plugin.to_string(),
        _ => given,
    })
}

fn check(r: &PutDiagram) -> Result<()> {
    let fine = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-';
    if r.key.is_empty() || r.key.len() > 60 || !r.key.chars().all(fine) {
        return Err(invalid("The key of a diagram has 1 to 60 small letters, digits and \"-\", e.g. checkout-flow."));
    }
    if let Some(k) = &r.kind && !TYPES.iter().any(|t| t.id == *k) {
        return Err(wrong(Type::choose(k, &json!({})).err().unwrap_or(Wrong { at: "kind".into(), why: "Unknown.".into() })));
    }
    if r.data.as_ref().is_some_and(|d| !d.is_object()) {
        return Err(invalid("`data` must be a JSON object, as in the example of layers.guide."));
    }
    if r.replace && r.data.is_none() {
        return Err(invalid("With `replace`, `data` is needed."));
    }
    if r.text.as_ref().is_some_and(|t| t.len() > TEXT_BYTES) {
        return Err(limit("The text beside a diagram has at most 100 KB."));
    }
    Ok(())
}
/// What the diagram becomes. Its place is not known yet if it is new.
fn wanted(r: &PutDiagram, old: Option<&State>) -> Result<State> {
    let mut data = match old {
        Some(s) if !r.replace => s.data.clone(),
        _ => json!({}),
    };
    if let Some(new) = &r.data {
        merge::merge(&mut data, new.clone());
    }
    if !r.remove.is_empty() {
        let missing = merge::remove(&mut data, &r.remove);
        if !missing.is_empty() {
            return Err(Error { data: Some(json!({ "at": "remove", "missing": missing })), ..Error::new("layers.data", format!("remove: There are no parts with these keys: {}.", missing.join(", "))) });
        }
    }
    if data.to_string().len() > DATA_BYTES {
        return Err(limit("The data of a diagram are too large. Make several diagrams."));
    }
    let Some(kind) = r.kind.clone().or_else(|| old.map(|s| s.kind.clone())) else {
        return Err(invalid(format!("There is no diagram \"{}\" yet. For a new one `kind` and `data` are needed, see layers.guide.", r.key)));
    };
    let title = r.title.as_deref().map(|t| line("A title", t, 200)).transpose()?;
    Ok(State {
        kind, data,
        title: title.or_else(|| old.map(|s| s.title.clone())).unwrap_or_default(),
        text: r.text.clone().or_else(|| old.map(|s| s.text.clone())).unwrap_or_default(),
        x: old.map_or(0.0, |s| s.x),
        y: old.map_or(0.0, |s| s.y),
    })
}

pub async fn put(cx: Cx, r: PutDiagram) -> Result<PutReply> {
    check(&r)?;
    let (label, agent, request) = (line("The label", &r.label, 200)?, agent(&cx, &r.agent)?, line("The request", &r.request, 100)?);
    let (me, id) = (cx.user()?, id(r.board, &r.key));
    for _ in 0..TRIES {
        let board = r.board;
        let old = cx.db().tx(move |tx| { boards::open(tx, board)?; tx.get::<DiagramRow>(&id) }).await?;
        let before = old.as_ref().map(state).transpose()?;
        let new = wanted(&r, before.as_ref())?;
        let drawn = draw(id, &new).await?;
        let found = findings(&drawn.findings);
        if before.as_ref() == Some(&new) {
            return Ok(PutReply { id, created: false, added: 0, changed: 0, removed: 0, words_changed: false, findings: found, change: None });
        }
        let words_changed = before.as_ref().is_some_and(|s| (&s.title, &s.text) != (&new.title, &new.text));
        let counts = merge::compare(before.as_ref().map_or(&Value::Null, |s| &s.data), &new.data);
        let (key, beside, label, agent, request) = (r.key.clone(), r.beside.clone(), label.clone(), agent.clone(), request.clone());
        let done = cx.db().tx(move |tx| {
            boards::open(tx, board)?;
            let now_there = tx.get::<DiagramRow>(&id)?;
            if now_there.as_ref().map(|d| d.version) != old.as_ref().map(|d| d.version) {
                return Ok(None);
            }
            let mut new = new;
            match &now_there {
                // Somebody may have moved it since.
                Some(d) => (new.x, new.y) = (d.x, d.y),
                None => {
                    let others = of(tx, board)?;
                    if others.len() >= MOST {
                        return Err(limit(format!("A board has at most {MOST} diagrams. Make another board.")));
                    }
                    let place = match &beside {
                        Some(k) => board::beside(&at(&find(tx, board, k)?), drawn.width, drawn.height),
                        None => board::free_place(&others.iter().map(at).collect::<Vec<_>>(), drawn.width, drawn.height),
                    };
                    (new.x, new.y) = (place.x, place.y);
                }
            }
            let now = tx.now();
            let version = now_there.as_ref().map_or(now, |d| now.max(d.version + 1));
            let new = row(id, board, &key, &new, &drawn, version, (me, agent.clone()), now)?;
            let told = save(tx, &new, now_there.as_ref())?;
            let change = changes::add(tx, &new, now_there.as_ref(), if now_there.is_some() { ChangeKind::Changed } else { ChangeKind::Created }, counts, changes::Who { request, label, by: me, agent })?;
            live::tell(tx, board, News::Diagrams { ids: told })?;
            Ok(Some((change, now_there.is_none())))
        }).await?;
        if let Some((change, created)) = done {
            return Ok(PutReply { id, created, added: counts.added as u32, changed: counts.changed as u32, removed: counts.removed as u32, words_changed, findings: found, change: Some(change) });
        }
    }
    Err(Error::new("layers.busy", "Others are changing this diagram all the time. Try again in a moment."))
}
pub async fn get(cx: Cx, r: GetDiagram) -> Result<DiagramData> {
    let d = cx.db().tx(move |tx| find(tx, r.board, &r.key)).await?;
    let s = state(&d)?;
    let findings = findings(&draw(d.id, &s).await?.findings);
    Ok(DiagramData { diagram: info(d)?, data: s.data, findings })
}
pub async fn move_it(cx: Cx, r: MoveDiagram) -> Result<()> {
    if !(r.x.abs() <= FAR && r.y.abs() <= FAR) {
        return Err(invalid("This is too far away."));
    }
    cx.db().tx(move |tx| {
        boards::open(tx, r.board)?;
        let d = find(tx, r.board, &r.key)?;
        tx.edit(&d.id, |d: &mut DiagramRow| (d.x, d.y) = (r.x, r.y))?;
        boards::edited(tx, r.board)?;
        live::tell(tx, r.board, News::Diagrams { ids: vec![d.id] })
    }).await
}
pub async fn delete(cx: Cx, r: DeleteDiagram) -> Result<()> {
    let who = changes::Who { request: line("The request", &r.request, 100)?, label: line("The label", &r.label, 200)?, by: cx.user()?, agent: agent(&cx, &r.agent)? };
    cx.db().tx(move |tx| {
        boards::open(tx, r.board)?;
        let d = find(tx, r.board, &r.key)?;
        let counts = merge::compare(&json_of(&d)?, &Value::Null);
        changes::add(tx, &d, Some(&d), ChangeKind::Deleted, counts, who)?;
        tx.delete::<DiagramRow>(&d.id)?;
        boards::edited(tx, r.board)?;
        live::tell(tx, r.board, News::Diagrams { ids: vec![d.id] })
    }).await
}
