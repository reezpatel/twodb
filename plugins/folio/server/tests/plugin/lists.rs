//! Lists, groups and totals, compared with a slow and simple calculation.
use crate::{databases::*, *};
use std::{cmp::Ordering, collections::BTreeSet};

const TEXTS: [&str; 9] = ["apple", "Äpfel", "Apfel", "zebra", "Zoo", "10", "9", "ümlaut 'x' \"y\" %_", "éclair"];
const NUMBERS: [f64; 7] = [-2.5, 0.0, 1.0, 0.1, 10.0, 9.0, 123456789.125];
const DAYS: [&str; 7] = ["2026-12-27", "2026-12-28", "2026-12-31", "2027-01-01", "2027-01-31", "2024-02-29", "2026-01-01"];
/// Midnight of 31 December in Kolkata, which is 18:30 in UTC.
const MIDNIGHT: i64 = 1_798_655_400_000;
pub const TODAY: &str = "2026-12-31 Asia/Kolkata";

type Cells = BTreeMap<C, Cell>;
/// The columns of the sample, and what is in each row.
struct Sample {
    db: D,
    columns: Vec<(C, ColumnKind)>,
    choices: Vec<Id<Choice>>,
    rows: Vec<(P, String, Cells)>,
}
pub fn roll(seed: &mut u64, n: usize) -> usize {
    *seed ^= *seed << 13;
    *seed ^= *seed >> 7;
    *seed ^= *seed << 17;
    (*seed % n as u64) as usize
}
pub fn rounds(n: u64) -> u64 {
    std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(n)
}

async fn sample(t: &T, seed: &mut u64, count: usize) -> Sample {
    let kinds = [ColumnKind::Text, number(), ColumnKind::Checkbox, ColumnKind::Day, ColumnKind::Time, ColumnKind::Choice, ColumnKind::Choices, ColumnKind::People];
    let (db, ids) = t.database("Things", &kinds).await;
    let mut columns: Vec<_> = ids.into_iter().zip(kinds).collect();
    let names = ["Todo", "Doing", "Done", "Äh"];
    let mut choices = t.choices(columns[5].0, &names).await;
    choices.extend(t.choices(columns[6].0, &names).await);
    columns.insert(0, (t.title_of(db).await, ColumnKind::Title));
    let people = [user("asha"), user("bob")].map(|p| p.to_string());
    t.bob().call(Start {}).await.unwrap();
    let mut rows = vec![];
    for n in 0..count {
        let mut cells = Cells::new();
        for (i, (c, _)) in columns.iter().enumerate() {
            if roll(seed, 4) == 0 { continue; }
            let some = |seed: &mut u64, from: &[String]| {
                let all: BTreeSet<_> = (0..1 + roll(seed, 3)).map(|_| from[roll(seed, from.len())].clone()).collect();
                Cell::Many(all.into_iter().collect())
            };
            let own: Vec<_> = choices[4..].iter().map(|c| c.to_string()).collect();
            cells.insert(*c, match i {
                0 | 1 => Cell::Text(TEXTS[roll(seed, TEXTS.len())].into()),
                2 => Cell::Number(NUMBERS[roll(seed, NUMBERS.len())]),
                3 => Cell::Yes(true),
                4 => Cell::Text(DAYS[roll(seed, DAYS.len())].into()),
                5 => Cell::Time(MIDNIGHT + (roll(seed, 9) as i64 - 4) * 43_200_000 - roll(seed, 2) as i64),
                6 => Cell::Text(choices[roll(seed, 4)].to_string()),
                7 => some(seed, &own),
                _ => some(seed, &people),
            });
        }
        rows.push((P::new(), format!("a{}", 1 + (n * 7) % 9), cells));
    }
    let add = rows.iter().map(|(id, place, cells)| NewRow { id: *id, place: place.clone(), cells: cells.clone(), from: None, template: false }).collect();
    t.save(db, add, vec![]).await;
    Sample { db, columns, choices, rows }
}

fn key(t: &str) -> String {
    t.to_lowercase().replace('ä', "a").replace('ü', "u").replace('é', "e")
}
/// The day of a time in Kolkata, as days since 1970. The other days count in the same way.
fn day_of(ms: i64) -> i64 {
    (ms + 19_800_000).div_euclid(86_400_000)
}
fn number_of(day: &str) -> i64 {
    folio_core::day::parse_time(day).unwrap() / 86_400_000
}
fn ids_of(c: Option<&Cell>) -> BTreeSet<String> {
    match c {
        Some(Cell::Text(t)) => [t.clone()].into(),
        Some(Cell::Many(m)) => m.iter().cloned().collect(),
        _ => BTreeSet::new(),
    }
}
impl Sample {
    fn kind(&self, column: C) -> &ColumnKind {
        &self.columns.iter().find(|c| c.0 == column).unwrap().1
    }
    fn fits(&self, f: &Filter, row: &Cells) -> bool {
        let (column, how, value) = match f {
            Filter::All(all) => return all.iter().all(|f| self.fits(f, row)),
            Filter::Any(all) => return all.is_empty() || all.iter().any(|f| self.fits(f, row)),
            Filter::One { column, how, value } => (column, how.as_str(), value),
        };
        let (cell, kind) = (row.get(column), self.kind(*column));
        match how {
            "empty" => return cell.is_none(),
            "not_empty" => return cell.is_some(),
            _ => {}
        }
        let (positive, how) = match how { "is_not" => (false, "is"), "contains_not" => (false, "contains"), "none_of" => (false, "any_of"), h => (true, h) };
        let compared = |o: Ordering| match how { "is" => o.is_eq(), "less" => o.is_lt(), "more" => o.is_gt(), "from" => o.is_ge(), "to" => o.is_le(), _ => panic!("{how}") };
        let today = number_of("2026-12-31");
        let yes = if matches!(kind, ColumnKind::Choice | ColumnKind::Choices | ColumnKind::People) {
            let has = ids_of(cell);
            let wanted = match value.as_ref().unwrap() { FilterValue::Me => [user("asha").to_string()].into(), FilterValue::Fixed(c) => ids_of(Some(c)), v => panic!("{v:?}") };
            match how { "is" => has == wanted, "all_of" => wanted.is_subset(&has), _ => !wanted.is_disjoint(&has) }
        } else {
            match (cell, value.as_ref().unwrap(), kind) {
                (c, FilterValue::Fixed(Cell::Yes(y)), _) => c.is_some() == *y,
                (None, ..) => false,
                (Some(Cell::Number(a)), FilterValue::Fixed(Cell::Number(b)), _) => compared(a.partial_cmp(b).unwrap()),
                (Some(Cell::Time(a)), FilterValue::Fixed(Cell::Time(b)), _) => compared(a.cmp(b)),
                (Some(Cell::Time(a)), FilterValue::Fixed(Cell::Text(b)), _) => compared(day_of(*a).cmp(&number_of(b))),
                (Some(Cell::Time(a)), FilterValue::FromToday(n), _) => compared(day_of(*a).cmp(&(today + *n as i64))),
                (Some(Cell::Text(a)), FilterValue::FromToday(n), _) => compared(number_of(a).cmp(&(today + *n as i64))),
                (Some(Cell::Text(a)), FilterValue::Fixed(Cell::Text(b)), ColumnKind::Day) => compared(number_of(a).cmp(&number_of(b))),
                (Some(Cell::Text(a)), FilterValue::Fixed(Cell::Text(b)), _) => {
                    let (a, b) = (key(a), key(b));
                    match how { "is" => a == b, "contains" => a.contains(&b), _ => a.starts_with(&b) }
                }
                x => panic!("{x:?}"),
            }
        };
        yes == positive
    }
    /// Where a value is among others. None for an empty cell.
    fn rank(&self, column: C, cell: Option<&Cell>) -> Option<(f64, String)> {
        let first = |order: Vec<String>| cell.map(|c| (ids_of(Some(c)).iter().map(|i| order.iter().position(|a| a == i).unwrap()).min().unwrap() as f64, String::new()));
        match self.kind(column) {
            ColumnKind::Checkbox => Some((cell.is_some() as u8 as f64, String::new())),
            ColumnKind::Choice | ColumnKind::Choices => first(self.choices.iter().map(|c| c.to_string()).collect()),
            ColumnKind::People => first(vec![user("asha").to_string(), user("bob").to_string()]),
            _ => cell.map(|c| match c {
                Cell::Number(n) => (*n, String::new()),
                Cell::Time(t) => (*t as f64, String::new()),
                Cell::Text(t) => (0.0, key(t)),
                c => panic!("{c:?}"),
            }),
        }
    }
    fn sorted(&self, filter: &Filter, sort: &[Sort]) -> Vec<P> {
        let mut all: Vec<_> = self.rows.iter().filter(|r| self.fits(filter, &r.2)).collect();
        all.sort_by(|a, b| {
            for s in sort {
                let o = match (self.rank(s.column, a.2.get(&s.column)), self.rank(s.column, b.2.get(&s.column))) {
                    (None, None) => Ordering::Equal,
                    // Empty ones are last, in both directions.
                    (None, _) => Ordering::Greater,
                    (_, None) => Ordering::Less,
                    (Some(a), Some(b)) => { let o = a.partial_cmp(&b).unwrap(); if s.down { o.reverse() } else { o } }
                };
                if o.is_ne() { return o; }
            }
            (&a.1, a.0).cmp(&(&b.1, b.0))
        });
        all.into_iter().map(|r| r.0).collect()
    }
    fn condition(&self, seed: &mut u64) -> Filter {
        let (column, kind) = &self.columns[roll(seed, self.columns.len())];
        let pick = |seed: &mut u64, all: &[&str]| all[roll(seed, all.len())].to_string();
        if roll(seed, 5) == 0 {
            return Filter::One { column: *column, how: pick(seed, &["empty", "not_empty"]), value: None };
        }
        let compare = ["is", "is_not", "less", "more", "from", "to"];
        let several = ["is", "is_not", "contains", "contains_not", "any_of", "all_of", "none_of"];
        let fixed = FilterValue::Fixed;
        let (how, value) = match kind {
            ColumnKind::Title | ColumnKind::Text => (pick(seed, &["is", "is_not", "contains", "contains_not", "starts_with"]), fixed(Cell::Text(pick(seed, &["A", "apfel", "Z", "1", "'", "%", "É", "\"y\""])))),
            ColumnKind::Number { .. } => (pick(seed, &compare), fixed(Cell::Number(NUMBERS[roll(seed, NUMBERS.len())]))),
            ColumnKind::Checkbox => (pick(seed, &["is", "is_not"]), fixed(Cell::Yes(roll(seed, 2) == 0))),
            ColumnKind::Day => (pick(seed, &compare), if roll(seed, 2) == 0 { FilterValue::FromToday(roll(seed, 5) as i32 - 2) } else { fixed(Cell::Text(pick(seed, &DAYS))) }),
            ColumnKind::Time => (pick(seed, &compare), match roll(seed, 3) {
                0 => FilterValue::FromToday(roll(seed, 5) as i32 - 2),
                1 => fixed(Cell::Text(pick(seed, &DAYS))),
                _ => fixed(Cell::Time(MIDNIGHT + (roll(seed, 5) as i64 - 2) * 43_200_000)),
            }),
            ColumnKind::People if roll(seed, 2) == 0 => (pick(seed, &several), FilterValue::Me),
            ColumnKind::People => (pick(seed, &several), fixed(Cell::Many(vec![user("asha").to_string(), user("bob").to_string()]))),
            _ => {
                let own = if matches!(kind, ColumnKind::Choice) { &self.choices[..4] } else { &self.choices[4..] };
                let ids: BTreeSet<_> = (0..1 + roll(seed, 2)).map(|_| own[roll(seed, 4)].to_string()).collect();
                (pick(seed, &several), fixed(Cell::Many(ids.into_iter().collect())))
            }
        };
        Filter::One { column: *column, how, value: Some(value) }
    }
    fn filter(&self, seed: &mut u64) -> Filter {
        let some = |seed: &mut u64| (0..roll(seed, 3)).map(|_| self.condition(seed)).collect::<Vec<_>>();
        let inner = Filter::Any(some(seed));
        let mut all = some(seed);
        all.push(inner);
        Filter::All(all)
    }
}
pub fn request(database: D) -> ListRows {
    ListRows { database, filter: None, sort: vec![], group: None, typed: None, trashed: false, today: TODAY.into(), after: None, count: 200 }
}

#[tokio::test]
async fn filters_sorting_and_pages() {
    for round in 0..rounds(4) {
        let mut seed = 0x51_7cc1_b727_2202u64.wrapping_mul(2 * round + 1);
        let t = T::start().await;
        let s = sample(&t, &mut seed, 70).await;
        let mut some = 0;
        for step in 0..120 {
            let filter = s.filter(&mut seed);
            let sort: Vec<_> = (0..roll(&mut seed, 4)).map(|_| Sort { column: s.columns[roll(&mut seed, s.columns.len())].0, down: roll(&mut seed, 2) == 0 }).collect();
            let wanted = s.sorted(&filter, &sort);
            some += (!wanted.is_empty() && wanted.len() < 70) as usize;
            let count = 1 + roll(&mut seed, 30) as u32;
            let (mut found, mut after, mut pages) = (vec![], None, 0);
            loop {
                let page = t.asha().call(ListRows { filter: Some(filter.clone()), sort: sort.clone(), count, after, ..request(s.db) }).await.unwrap_or_else(|e| panic!("{e} {:?} {filter:?}", e.detail));
                found.extend(page.rows.iter().map(|r| r.id));
                pages += 1;
                after = page.next;
                if after.is_none() { break; }
                assert_eq!(page.rows.len(), count as usize);
            }
            assert_eq!(found, wanted, "round {round}, step {step}: {filter:?} {sort:?}");
            assert_eq!(pages, wanted.len().div_ceil(count as usize).max(1), "no empty page at the end");
        }
        assert!(some > 40, "{some}");
    }
}

#[tokio::test]
async fn groups_and_totals() {
    for round in 0..rounds(4) {
        let mut seed = 0x1e6c_63d0_876a_9a47u64.wrapping_mul(2 * round + 1);
        let t = T::start().await;
        let s = sample(&t, &mut seed, 70).await;
        let c = |n: usize| s.columns[n].0;
        let total = |n: usize, how: &str| ShownColumn { column: c(n), width: 0, total: Some(how.into()) };
        for (column, kind) in &s.columns {
            let periods = if matches!(kind, ColumnKind::Day | ColumnKind::Time) { vec![Some("day"), Some("week"), Some("month"), Some("year"), None] } else { vec![None] };
            for by in periods {
                let filter = s.filter(&mut seed);
                let group = Group { column: *column, by: by.map(Into::into), hide_empty: true };
                let totals = vec![total(1, "unique"), total(2, "sum"), total(3, "percent_checked"), total(4, "filled"), total(5, "largest"), total(6, "empty"), total(7, "unique"), total(8, "unique")];
                let groups = t.asha().inside().call(GroupRows { database: s.db, filter: Some(filter.clone()), group: Some(group.clone()), totals, today: TODAY.into() }).await.unwrap_or_else(|e| panic!("{e} {:?}", e.detail));
                let mut seen = BTreeSet::new();
                for g in &groups {
                    let page = t.asha().call(ListRows { filter: Some(filter.clone()), group: Some((group.clone(), g.value.clone())), ..request(s.db) }).await.unwrap();
                    let what = format!("round {round} {kind:?} {by:?} {:?} {filter:?}", g.value);
                    assert_eq!((page.rows.len() as u64, page.rows.is_empty()), (g.rows, false), "{what}");
                    // By hand from the rows in it.
                    let cells = |n: usize| page.rows.iter().filter_map(|r| r.cells.get(&c(n)).cloned()).collect::<Vec<_>>();
                    let unique = |n: usize| cells(n).iter().flat_map(|x| ids_of(Some(x))).collect::<BTreeSet<_>>().len() as f64;
                    let numbers: Vec<f64> = cells(2).iter().map(|x| match x { Cell::Number(n) => *n, x => panic!("{x:?}") }).collect();
                    let is = |n: usize| match g.totals.get(&c(n)) { Some(Cell::Number(x)) => Some(*x), Some(Cell::Time(x)) => Some(*x as f64), None => None, x => panic!("{x:?}") };
                    let texts: BTreeSet<_> = cells(1).iter().flat_map(|x| ids_of(Some(x))).map(|x| key(&x)).collect();
                    assert_eq!(is(1), Some(texts.len() as f64), "{what}");
                    assert_eq!(is(2).is_some(), !numbers.is_empty(), "{what}");
                    assert!((is(2).unwrap_or(0.0) - numbers.iter().sum::<f64>()).abs() < 1e-3, "{what}");
                    assert!((is(3).unwrap() - 100.0 * cells(3).len() as f64 / g.rows as f64).abs() < 1e-9, "{what}");
                    assert_eq!((is(4), is(6)), (Some(cells(4).len() as f64), Some((g.rows as usize - cells(6).len()) as f64)), "{what}");
                    assert_eq!(is(5), cells(5).iter().map(|x| match x { Cell::Time(t) => *t as f64, x => panic!("{x:?}") }).reduce(f64::max), "{what}");
                    assert_eq!((is(7), is(8)), (Some(unique(7)), Some(unique(8))), "{what}");
                    seen.extend(page.rows.iter().map(|r| r.id));
                }
                assert_eq!(seen, s.sorted(&filter, &[]).into_iter().collect(), "every row is in a group");
                let order: Vec<_> = groups.iter().map(|g| match (&g.value, kind) {
                    (Some(Cell::Yes(y)), _) => Some((*y as u8 as f64, String::new())),
                    (Some(Cell::Text(t)), ColumnKind::Day | ColumnKind::Time) => Some((0.0, t.clone())),
                    (v, _) => s.rank(*column, v.as_ref()).filter(|_| v.is_some()),
                }).collect();
                assert!(order.windows(2).all(|w| match (&w[0], &w[1]) { (Some(a), Some(b)) => a < b, (Some(_), None) => true, _ => false }), "{kind:?} {order:?}");
            }
        }
    }
}

/// Somebody adds and deletes rows while somebody else reads page after page.
#[tokio::test]
async fn pages_while_others_write() {
    let mut seed = 77;
    let t = T::start().await;
    let s = sample(&t, &mut seed, 60).await;
    let sort = vec![Sort { column: s.columns[2].0, down: true }];
    let (mut after, mut found, mut gone) = (None, vec![], BTreeSet::new());
    loop {
        let page = t.asha().call(ListRows { sort: sort.clone(), count: 7, after, ..request(s.db) }).await.unwrap();
        found.extend(page.rows.iter().map(|r| r.id));
        // The last one, whose values the cursor has, and one that comes later.
        let mut ids = vec![page.rows.last().unwrap().id];
        ids.extend(s.rows.iter().map(|r| r.0).find(|r| !found.contains(r) && !gone.contains(r)));
        gone.extend(ids[1..].iter().copied());
        t.bob().call(TrashRows { database: s.db, ids }).await.unwrap();
        t.save(s.db, vec![new_row(&[])], vec![]).await;
        after = page.next;
        if after.is_none() { break; }
    }
    let unique: BTreeSet<_> = found.iter().copied().collect();
    assert_eq!(unique.len(), found.len(), "none twice");
    for (id, ..) in &s.rows { assert!(unique.contains(id) || gone.contains(id), "one is missing"); }
}

#[tokio::test]
async fn what_does_not_fit() {
    let t = T::start().await;
    let mut seed = 5;
    let s = sample(&t, &mut seed, 5).await;
    let c = |n: usize| s.columns[n].0;
    let one = |n: usize, how: &str, value: Option<Cell>| Filter::One { column: c(n), how: how.into(), value: value.map(FilterValue::Fixed) };
    let text = |t: &str| Some(Cell::Text(t.into()));
    for f in [
        one(1, "less", text("a")), one(1, "is", None), one(1, "is", Some(Cell::Number(1.0))), one(1, "contains", text("")), one(2, "contains", Some(Cell::Number(1.0))), one(2, "is", text("1")),
        one(3, "less", Some(Cell::Yes(true))), one(4, "is", text("31.12.2026")), one(4, "is", Some(Cell::Time(5))), one(6, "is", text("x")), one(6, "less", text(&s.choices[0].to_string())),
        one(7, "any_of", Some(Cell::Many(vec![]))), one(1, "'; DROP TABLE x", text("a")), Filter::One { column: c(6), how: "is".into(), value: Some(FilterValue::Me) },
        Filter::One { column: c(1), how: "is".into(), value: Some(FilterValue::FromToday(1)) },
    ] {
        refused(t.asha().call(ListRows { filter: Some(f.clone()), ..request(s.db) }).await, "folio.value");
        refused(t.asha().call(GroupRows { database: s.db, filter: Some(f), group: None, totals: vec![], today: TODAY.into() }).await, "folio.value");
    }
    // The choice of another column.
    refused(t.asha().call(ListRows { filter: Some(one(6, "is", text(&s.choices[5].to_string()))), ..request(s.db) }).await, "folio.not_found");
    let mut deep = one(1, "empty", None);
    for _ in 0..5 { deep = Filter::All(vec![deep]); }
    refused(t.asha().call(ListRows { filter: Some(deep), ..request(s.db) }).await, "folio.limit");
    refused(t.asha().call(ListRows { filter: Some(Filter::Any(vec![one(1, "empty", None); 101])), ..request(s.db) }).await, "folio.limit");
    for after in ["", "[]", "x", "[1]", "[null,null,null,null]", "{}", "[\"a\",[1]]"] {
        refused(t.asha().call(ListRows { after: Some(after.into()), ..request(s.db) }).await, "folio.value");
        refused(t.asha().call(ListRows { after: Some(after.into()), sort: vec![Sort { column: c(1), down: false }], ..request(s.db) }).await, "folio.value");
    }
    for today in ["", "x", "2026-02-30", "2026-12-31 Nowhere"] { refused(t.asha().call(ListRows { today: today.into(), ..request(s.db) }).await, "folio.value"); }
    let group = |n: usize, by: &str| Some(Group { column: c(n), by: Some(by.into()), hide_empty: false });
    for group in [group(1, "day"), group(4, "hour")] { refused(t.asha().call(GroupRows { database: s.db, filter: None, group, totals: vec![], today: TODAY.into() }).await, "folio.value"); }
    let totals = |column: C, how: &str| vec![ShownColumn { column, width: 0, total: Some(how.into()) }];
    for (n, how) in [(1, "sum"), (2, "percent_checked"), (3, "unique"), (7, "smallest"), (2, "x")] {
        refused(t.asha().call(GroupRows { database: s.db, filter: None, group: None, totals: totals(c(n), how), today: TODAY.into() }).await, "folio.value");
    }
    // Nothing in it: one group for everything, and all choices of a board.
    let (empty, ids) = t.database("Empty", &[ColumnKind::Choice, number()]).await;
    let choices = t.choices(ids[0], &["b", "a"]).await;
    let all = t.asha().call(GroupRows { database: empty, filter: None, group: None, totals: totals(ids[1], "sum"), today: TODAY.into() }).await.unwrap();
    assert!(all.len() == 1 && all[0].rows == 0 && all[0].value.is_none() && all[0].totals.is_empty());
    let board = |hide_empty| GroupRows { database: empty, filter: None, group: Some(Group { column: ids[0], by: None, hide_empty }), totals: vec![], today: TODAY.into() };
    let columns: Vec<_> = t.asha().call(board(false)).await.unwrap().into_iter().map(|g| json!(g.value)).collect();
    assert_eq!(columns, [json!({ "Text": choices[0] }), json!({ "Text": choices[1] }), json!(null)]);
    assert!(t.asha().call(board(true)).await.unwrap().is_empty());
}

