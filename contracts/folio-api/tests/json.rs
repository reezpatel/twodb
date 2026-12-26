//! Every shape has to survive the way through JSON. That a type compiles does not say so.
use folio_api::*;
use serde_json::{from_value, json, to_value};
use std::collections::BTreeMap;
use twodb_contract::prelude::*;

#[test]
fn cells_filters_and_kinds() {
    let c: Id<Column> = Id::new();
    for cell in [Cell::Text("a".into()), Cell::Number(1.5), Cell::Yes(true), Cell::Time(5), Cell::Many(vec!["x".into()]), Cell::Problem("p".into())] {
        let v = to_value(&cell).unwrap_or_else(|e| panic!("{e}"));
        println!("{v}");
        assert_eq!(to_value(from_value::<Cell>(v.clone()).unwrap()).unwrap(), v);
    }
    let f = Filter::All(vec![Filter::One { column: c, how: "is".into(), value: Some(FilterValue::Me) }, Filter::Any(vec![Filter::One { column: c, how: "from".into(), value: Some(FilterValue::FromToday(-7)) }])]);
    let v = to_value(&f).unwrap();
    println!("{v}");
    assert_eq!(to_value(from_value::<Filter>(v.clone()).unwrap()).unwrap(), v);
    let edit = SaveRows { database: Id::new(), add: vec![], edit: vec![RowEdit { id: Id::new(), place: None, cells: BTreeMap::from([(c, CellEdit { from: None, to: Some(Cell::Number(2.0)) })]) }], today: "2026-12-26".into() };
    let v = to_value(&edit).unwrap();
    println!("{v}");
    assert_eq!(to_value(from_value::<SaveRows>(v.clone()).unwrap()).unwrap(), v);
    for k in [ColumnKind::Title, ColumnKind::Number { decimals: 2, unit: "€".into() }, ColumnKind::Relation { database: Id::new(), other: c, one: false }] {
        println!("{}", to_value(k).unwrap());
    }
    let _ = json!({});
}
