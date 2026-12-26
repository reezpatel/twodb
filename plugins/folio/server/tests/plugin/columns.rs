//! Changing the type of a column, deleting it, and undoing that.
use crate::{databases::*, lists::{roll, rounds}, *};
use std::collections::BTreeSet;

const TEXTS: [&str; 22] = [
    "1,200.50", "1,200", "1,200,000", "12abc", "1.200,50", "-3", " 7 ", "1e5", "NaN", "123456789012345678", "2026-12-31", "2026-02-31", "03/04/2026", "2026-12-31 14:30", "yes", "NO", "x", "a, b, a", "https://twodb.io",
    "javascript:1", ", ,", "'; --",
];

/// What each text becomes, written down by hand. All others are lost.
#[tokio::test]
async fn texts_into_other_types() {
    let n = |n: f64| json!({ "Number": n });
    let yes = json!({ "Yes": true });
    for (kind, kept) in [
        (number(), vec![(0, n(1200.5)), (2, n(1.2e6)), (5, n(-3.0)), (6, n(7.0))]),
        (ColumnKind::Day, vec![(10, json!({ "Text": "2026-12-31" }))]),
        (ColumnKind::Time, vec![(10, json!({ "Time": 1_798_675_200_000i64 })), (13, json!({ "Time": 1_798_727_400_000i64 }))]),
        (ColumnKind::Link, vec![(18, json!({ "Text": "https://twodb.io" }))]),
        // "NO" is an empty cell, but nothing is lost.
        (ColumnKind::Checkbox, vec![(14, yes.clone()), (15, json!(null)), (16, yes)]),
    ] {
        let t = T::start().await;
        let (db, c) = t.database("x", &[ColumnKind::Text]).await;
        let rows = t.fill(db, c[0], &TEXTS.map(text)).await;
        let before = t.all(db).await;
        let lost = (TEXTS.len() - kept.len()) as u64;
        let p = t.preview(c[0], ColumnStep::Convert(kind.clone())).await;
        assert_eq!((p.filled, p.lost, p.examples.len()), (TEXTS.len() as u64, lost, 5), "{kind:?}");
        let convert = |agreed| ConvertColumn { id: c[0], to: kind.clone(), agreed };
        refused(t.asha().call(convert(lost - 1)).await, "folio.more_lost");
        assert_eq!(t.all(db).await, before);
        let new = t.asha().call(convert(lost)).await.unwrap();
        assert!((new.undo_until.unwrap() - folio_core::now() - 30 * DAY).abs() < MINUTE);
        for (i, r) in rows.iter().enumerate() {
            let wanted = kept.iter().find(|k| k.0 == i).map_or(json!(null), |k| k.1.clone());
            assert_eq!(t.cell(db, *r, c[0]).await, wanted, "{:?} into {kind:?}", TEXTS[i]);
        }
        // Nothing was typed since, so nothing is lost.
        t.asha().call(UndoColumn { id: c[0], agreed: 0 }).await.unwrap();
        assert_eq!(t.all(db).await, before);
        structure_fits(&t).await;
    }
}

/// Every type into every other: what the preview counts is lost, and nothing else. Undoing gives the same back.
#[tokio::test]
async fn every_type_into_every_other() {
    let t = T::start().await;
    t.bob().call(Start {}).await.unwrap();
    let kinds = [ColumnKind::Text, number(), ColumnKind::Checkbox, ColumnKind::Day, ColumnKind::Time, ColumnKind::Choice, ColumnKind::Choices, ColumnKind::People, ColumnKind::Link, ColumnKind::Files];
    let name = |k: &ColumnKind| serde_json::to_string(k).unwrap().chars().filter(|c| c.is_alphabetic()).take(6).collect::<String>();
    let mut losses = BTreeMap::new();
    for from in &kinds {
        let (db, c) = t.database("x", std::slice::from_ref(from)).await;
        let c = c[0];
        let choices = if matches!(from, ColumnKind::Choice | ColumnKind::Choices) { t.choices(c, &["z", "a, b"]).await } else { vec![] };
        let (asha, bob) = (user("asha").to_string(), user("bob").to_string());
        let one = |i: usize| choices[i].to_string();
        let cells = match from {
            ColumnKind::Text => TEXTS.map(text).to_vec(),
            ColumnKind::Number { .. } => vec![Cell::Number(0.0), Cell::Number(-1.5), Cell::Number(1e300), Cell::Number(0.1 + 0.2)],
            ColumnKind::Checkbox => vec![Cell::Yes(true)],
            ColumnKind::Day => vec![text("2026-12-31"), text("0001-01-01")],
            ColumnKind::Time => vec![Cell::Time(1_798_675_200_000), Cell::Time(1), Cell::Time(-1)],
            ColumnKind::Choice => vec![text(&one(0)), text(&one(1))],
            ColumnKind::Choices => vec![Cell::Many(vec![one(1)]), Cell::Many(vec![one(0), one(1)])],
            ColumnKind::People => vec![Cell::Many(vec![asha.clone()]), Cell::Many(vec![bob, asha])],
            ColumnKind::Link => vec![text("https://twodb.io"), text("mailto:a@b.c")],
            _ => vec![],
        };
        let mut rows = t.fill(db, c, &cells).await;
        if matches!(from, ColumnKind::Files) {
            rows = t.fill(db, t.title_of(db).await, &[text("a")]).await;
            let f = Id::new();
            t.asha().call(AddFile { id: f, page: rows[0], cell: Some((c, rows[0])), name: "a.txt".into(), size: 3, kind: "text/plain".into() }).await.unwrap();
            t.save(db, vec![], vec![edit_cell(rows[0], c, None, Some(Cell::Many(vec![f.to_string()])))]).await;
        }
        let before = t.all(db).await;
        for to in kinds.iter().filter(|to| !folio_core::cell::same_type(from, to)) {
            let what = format!("{from:?} into {to:?}");
            let p = t.preview(c, ColumnStep::Convert(to.clone())).await;
            assert_eq!(p.filled, rows.len() as u64, "{what}");
            losses.insert((name(from), name(to)), p.lost);
            if p.lost > 0 { refused(t.asha().call(ConvertColumn { id: c, to: to.clone(), agreed: p.lost - 1 }).await, "folio.more_lost"); }
            t.asha().call(ConvertColumn { id: c, to: to.clone(), agreed: p.lost }).await.unwrap_or_else(|e| panic!("{what}: {e} {:?}", e.detail));
            let after = t.all(db).await;
            // Something that is typed now is lost with the undo.
            if let ColumnKind::Text = to {
                let old = after[&rows[0]].get(&c).map(|v| serde_json::from_value(v.clone()).unwrap());
                t.save(db, vec![], vec![edit_cell(rows[0], c, old, Some(text("typed")))]).await;
                let p = t.preview(c, ColumnStep::Undo).await;
                assert_eq!((p.lost, p.examples), (1, vec!["typed".to_string()]), "{what}");
                refused(t.asha().call(UndoColumn { id: c, agreed: 0 }).await, "folio.more_lost");
                t.asha().call(UndoColumn { id: c, agreed: 1 }).await.unwrap();
            } else {
                t.asha().call(UndoColumn { id: c, agreed: 0 }).await.unwrap_or_else(|e| panic!("{what}, undo: {e}"));
            }
            assert_eq!(t.all(db).await, before, "{what}, and back");
        }
        structure_fits(&t).await;
    }
    // By hand, from the table of the plan. All others lose everything.
    let lost = |a: &str, b: &str| losses[&(a.to_string(), b.to_string())];
    for k in kinds.iter().map(&name).filter(|k| k != "Text") { assert_eq!(lost(&k, "Text"), 0, "{k} into a text"); }
    for (a, b, n) in [("Text", "Choice", 0), ("Number", "Checkb", 0), ("Day", "Time", 0), ("Time", "Day", 2), ("Checkb", "Number", 1), ("People", "Choice", 2), ("Files", "Link", 1), ("Day", "Number", 2), ("Link", "Day", 2)] { assert_eq!(lost(a, b), n, "{a} into {b}"); }
    t.night().await;
    structure_fits(&t).await;
    t.fits().await;
}

#[tokio::test]
async fn choices() {
    let t = T::start().await;
    let (db, c) = t.database("x", &[ColumnKind::Text]).await;
    let rows = t.fill(db, c[0], &["b, a", "a", "c,a", "B"].map(text)).await;
    let made = t.asha().call(ConvertColumn { id: c[0], to: ColumnKind::Choices, agreed: 0 }).await.unwrap();
    assert_eq!(made.choices.iter().map(|c| &*c.name).collect::<Vec<_>>(), ["a", "B", "b", "c"]);
    let id = |n: &str| made.choices.iter().find(|c| c.name == n).unwrap().id;
    // Back to one: the first in the order of the choices.
    let p = t.preview(c[0], ColumnStep::Convert(ColumnKind::Choice)).await;
    assert_eq!((p.lost, p.examples.into_iter().collect::<BTreeSet<_>>()), (2, ["a, b".to_string(), "a, c".into()].into()));
    t.asha().call(ConvertColumn { id: c[0], to: ColumnKind::Choice, agreed: 2 }).await.unwrap();
    assert_eq!(t.cell(db, rows[0], c[0]).await, json!({ "Text": id("a") }));
    // Gone from the cells, also from those that can come back.
    let left: Vec<_> = made.choices.iter().filter(|c| c.name != "a").cloned().collect();
    t.asha().call(SaveChoices { column: c[0], choices: left.clone() }).await.unwrap();
    assert_eq!((t.cell(db, rows[0], c[0]).await, t.cell(db, rows[3], c[0]).await), (json!(null), json!({ "Text": id("B") })));
    t.asha().call(UndoColumn { id: c[0], agreed: 0 }).await.unwrap();
    assert_eq!((t.cell(db, rows[0], c[0]).await, t.cell(db, rows[1], c[0]).await), (json!({ "Many": [id("b")] }), json!(null)));
    structure_fits(&t).await;
    let same = ChoiceInfo { id: Id::new(), ..left[0].clone() };
    refused(t.asha().call(SaveChoices { column: c[0], choices: vec![left[0].clone(), same] }).await, "folio.value");
    refused(t.asha().call(SaveChoices { column: c[0], choices: vec![ChoiceInfo { color: "red;x".into(), ..left[0].clone() }] }).await, "folio.value");
    refused(t.asha().call(SaveChoices { column: t.title_of(db).await, choices: vec![] }).await, "folio.value");
    // Texts that are all different are no choices.
    let (db, c) = t.database("y", &[ColumnKind::Text]).await;
    t.fill(db, c[0], &(0..201).map(|n| text(&n.to_string())).collect::<Vec<_>>()).await;
    refused(t.asha().call(PreviewColumn { id: c[0], step: ColumnStep::Convert(ColumnKind::Choice) }).await, "folio.limit");
    refused(t.asha().call(ConvertColumn { id: c[0], to: ColumnKind::Choice, agreed: 999 }).await, "folio.limit");
    structure_fits(&t).await;
}

type Values = BTreeMap<P, Value>;
/// What a column was before, the newest last; its values now; and whether it is deleted.
#[derive(Default)]
struct Known {
    old: Vec<Values>,
    now: Values,
    deleted: bool,
}
/// Columns are added, converted, deleted and brought back by chance, and cells change in between. A simple model keeps every state that can
/// come back.
#[tokio::test]
async fn structure_by_chance() {
    for round in 0..rounds(6) {
        let mut seed = 0x2076_1d64_78bd_642fu64.wrapping_mul(2 * round + 1);
        let t = T::start().await;
        let (db, _) = t.database("x", &[]).await;
        let title = t.title_of(db).await;
        let names = ["a", "b", "c", "d", "e"];
        let rows = t.fill(db, title, &names.map(text)).await;
        let mut model: BTreeMap<C, Known> = BTreeMap::new();
        let kinds = [ColumnKind::Text, number(), ColumnKind::Checkbox, ColumnKind::Day, ColumnKind::Choice, ColumnKind::Choices, ColumnKind::Time];
        for step in 0..70 {
            let all: Vec<C> = model.keys().copied().collect();
            let kind = kinds[roll(&mut seed, kinds.len())].clone();
            let what = roll(&mut seed, 9);
            if all.is_empty() || what < 2 && all.len() < 8 {
                let c = Id::new();
                t.asha().call(AddColumn { database: db, column: NewColumn { id: c, name: format!("n{}", step % 5), settings: kind, place: "a1".into() } }).await.unwrap();
                model.insert(c, Known::default());
                continue;
            }
            let c = all[roll(&mut seed, all.len())];
            let m = model.get_mut(&c).unwrap();
            let info = t.info(db).await.columns.into_iter().find(|x| x.id == c);
            assert_eq!(info.is_none(), m.deleted);
            match (what, info) {
                (2 | 3, None) => refused(t.asha().call(ConvertColumn { id: c, to: kind, agreed: 99 }).await, "folio.not_found"),
                (2 | 3, Some(info)) => {
                    let lost = t.preview(c, ColumnStep::Convert(kind.clone())).await.lost;
                    t.asha().call(ConvertColumn { id: c, to: kind.clone(), agreed: lost }).await.unwrap();
                    let now = t.all(db).await.into_iter().filter_map(|(r, cells)| cells.get(&c).map(|v| (r, v.clone()))).collect();
                    if !folio_core::cell::same_type(&info.settings, &kind) { m.old.push(std::mem::take(&mut m.now)); }
                    m.now = now;
                }
                (4, _) => {
                    let filled = m.now.len() as u64;
                    if !m.deleted && filled > 0 { refused(t.asha().call(DeleteColumn { id: c, agreed: filled - 1 }).await, "folio.more_lost"); }
                    t.asha().call(DeleteColumn { id: c, agreed: filled }).await.unwrap();
                    m.deleted = true;
                }
                (5, _) => {
                    let r = t.asha().call(UndoColumn { id: c, agreed: 99 }).await;
                    if m.deleted { r.unwrap(); m.deleted = false; } else if let Some(old) = m.old.pop() { r.unwrap(); m.now = old; } else { refused(r, "folio.value"); }
                }
                (_, None) => {}
                (_, Some(info)) => {
                    let (row, n) = (rows[roll(&mut seed, rows.len())], roll(&mut seed, 6));
                    let to = match info.settings {
                        _ if n == 0 => None,
                        ColumnKind::Text => Some(text(["1", "yes", "2026-12-31", "a, b", "x"][n - 1])),
                        ColumnKind::Number { .. } => Some(Cell::Number(n as f64)),
                        ColumnKind::Checkbox => Some(Cell::Yes(true)),
                        ColumnKind::Day => Some(text(&format!("2026-12-0{n}"))),
                        ColumnKind::Time => Some(Cell::Time(n as i64 * DAY)),
                        ColumnKind::Choice => info.choices.first().map(|c| text(&c.id.to_string())),
                        _ => info.choices.first().map(|c| Cell::Many(vec![c.id.to_string()])),
                    };
                    let from = m.now.get(&row).map(|v| serde_json::from_value(v.clone()).unwrap());
                    t.save(db, vec![], vec![edit_cell(row, c, from, to.clone())]).await;
                    match to { Some(v) => m.now.insert(row, json!(v)), None => m.now.remove(&row) };
                }
            }
            if roll(&mut seed, 12) == 0 { t.night().await; }
            let wanted: BTreeMap<P, BTreeMap<C, Value>> = rows.iter().zip(names).map(|(r, name)| {
                let cells = model.iter().filter(|(_, m)| !m.deleted).filter_map(|(c, m)| m.now.get(r).map(|v| (*c, v.clone())));
                (*r, cells.chain([(title, json!({ "Text": name }))]).collect())
            }).collect();
            assert_eq!(t.all(db).await, wanted, "round {round}, step {step}");
            if step % 10 == 9 { structure_fits(&t).await; }
        }
        // After 30 days nothing of it is left.
        for (table, column) in [("column", "deleted_at"), ("old_column", "until")] { t.sql(&format!("UPDATE folio__{table} SET {column} = {column} - {}", 31 * DAY)).await; }
        t.night().await;
        structure_fits(&t).await;
        assert_eq!((t.count("old_column").await, t.count("spare").await), (0, 0));
        let info = t.info(db).await;
        assert!(info.deleted.is_empty());
        let left: BTreeSet<_> = model.iter().filter(|m| !m.1.deleted).map(|m| *m.0).chain([title]).collect();
        assert_eq!(info.columns.iter().map(|c| c.id).collect::<BTreeSet<_>>(), left);
        t.fits().await;
    }
}

