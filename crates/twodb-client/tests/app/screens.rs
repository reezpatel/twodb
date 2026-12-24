use crate::common::{shop_api::*, *};
use serde_json::{Value, json};
use twodb_client::{ScreenEdit, ScreenQuery, Workspace};
use twodb_contract::Row;

fn rows(w: &Workspace, q: Value) -> Result<Vec<Value>, String> {
    let q: ScreenQuery = serde_json::from_value(q).map_err(|e| e.to_string())?;
    let n = w.screen_count(&q).map_err(|e| e.code.to_string())?;
    let all = w.screen_rows(&q).map_err(|e| e.code.to_string())?;
    if q.limit.is_none() && q.skip == 0 {
        assert_eq!(n as usize, all.len());
    }
    Ok(all)
}
fn edit(w: &Workspace, e: Value) -> Result<Vec<String>, String> {
    let e: Vec<ScreenEdit> = serde_json::from_value(if e.is_array() { e } else { json!([e]) }).map_err(|e| e.to_string())?;
    w.screen_edit(&e).map(|all| all.into_iter().map(|a| a.key.join("/")).collect()).map_err(|e| e.code.into_owned())
}
fn titles_of(all: Vec<Value>) -> String {
    all.iter().map(|r| r["title"].as_str().unwrap()).collect::<Vec<_>>().join(" ")
}

#[tokio::test(flavor = "multi_thread")]
async fn rows_look_as_in_the_contract() {
    let s = start().await;
    let phone10 = Phone::new();
    let (_c, w) = phone10.connected(&s, &s.key).await;
    let mut row = item("a");
    let space = general(&w);
    w.edit(|tx| tx.insert_in(&row, &[space])).unwrap();
    let read = || rows(&w, json!({ "table": "shop__item" })).unwrap().remove(0);
    assert_eq!(read(), serde_json::to_value(&row).unwrap());
    // Back again through JSON, with values that are easy to get wrong.
    let id = row.id.to_string();
    let values = json!({ "done": true, "color": "null", "tags": ["é", "\"x"], "price": 2, "small": 4294967295u32, "state": "open", "raw": [255], "owner": id, "seen": 9 });
    edit(&w, json!({ "do": "update", "table": "shop__item", "key": [id], "values": values })).unwrap();
    row = w.read(|r| r.get::<ItemRow>(&row.id)).unwrap().unwrap();
    assert_eq!((row.done, row.color.as_deref(), &row.tags.0[..], row.price, row.small, &row.state.0, &row.raw[..]), (true, Some("null"), &["é".to_string(), "\"x".to_string()][..], 2.0, u32::MAX, &Status::Open, &[255][..]));
    assert_eq!(read(), serde_json::to_value(&row).unwrap());
    w.sync_now().await.unwrap();
    assert!(w.refused().unwrap().is_empty());
    assert_eq!(rows(&w, json!({ "table": "kernel__space" })).unwrap()[0]["name"], "General");
    assert_eq!(rows(&w, json!({ "table": "kernel__member" })).unwrap()[0]["user"], json!(s.user()));
}

#[tokio::test(flavor = "multi_thread")]
async fn queries() {
    let s = start().await;
    let phone11 = Phone::new();
    let (_c, w) = phone11.connected(&s, &s.key).await;
    let space = general(&w);
    w.edit(|tx| {
        for (i, title) in ["a", "b", "c", "d"].into_iter().enumerate() {
            let color = (i % 2 == 0).then(|| "red".to_string());
            tx.insert_in(&ItemRow { at: i as i64, done: i > 1, color, ..item(title) }, &[space])?;
        }
        Ok::<_, twodb_contract::Error>(())
    })
    .unwrap();
    let find = |cond: Value, more: Value| {
        let mut q = json!({ "table": "shop__item", "where": cond, "order": ["-at"] });
        q.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        rows(&w, q).map(titles_of)
    };
    for (cond, found) in [
        (json!({}), "d c b a"),
        (json!({ "done": true }), "d c"),
        (json!({ "at": { "ge": 1, "lt": 3 } }), "c b"),
        (json!({ "at": { "gt": 1 }, "color": "red" }), "c"),
        (json!({ "color": null }), "d b"),
        (json!({ "color": { "ne": null } }), "c a"),
        (json!({ "title": { "in": ["a", "d", "x"] }, "at": { "le": 0 } }), "a"),
        (json!({ "title": { "in": [] } }), ""),
        (json!({ "title": "x' OR 1=1 --" }), ""),
    ] {
        assert_eq!(find(cond.clone(), json!({})), Ok(found.into()), "{cond}");
    }
    assert_eq!(find(json!({}), json!({ "limit": 2, "skip": 1 })), Ok("c b".into()));
    assert_eq!(find(json!({}), json!({ "skip": 3 })), Ok("a".into()));
    assert_eq!(find(json!({}), json!({ "order": ["done", "-title"] })), Ok("b a d c".into()));
    assert_eq!(find(json!({}), json!({ "spaces": [] })), Ok("".into()));
    // Nothing from outside becomes SQL.
    for (q, code) in [
        (json!({ "table": "sqlite_schema" }), "table.unknown"),
        (json!({ "table": "_client_note" }), "table.unknown"),
        (json!({ "table": "shop__item r; DROP TABLE shop__item" }), "table.unknown"),
        (json!({ "table": "shop__item__space" }), "table.unknown"),
        (json!({ "table": "shop__item", "where": { "_id": 1 } }), "column.unknown"),
        (json!({ "table": "shop__item", "where": { "1=1 OR title": 1 } }), "column.unknown"),
        (json!({ "table": "shop__item", "where": { "at": { "= 1 OR 1": 1 } } }), "query.invalid"),
        (json!({ "table": "shop__item", "where": { "at": { "in": 1 } } }), "query.invalid"),
        (json!({ "table": "shop__item", "where": { "at": "1" } }), "column.wrong_type"),
        (json!({ "table": "shop__item", "where": { "tags": "x" } }), "column.not_comparable"),
        (json!({ "table": "shop__item", "order": ["at DESC, (SELECT 1)"] }), "column.unknown"),
    ] {
        assert_eq!(rows(&w, q.clone()), Err(code.into()), "{q}");
    }
    assert!(rows(&w, json!({ "table": "shop__item", "sql": "x" })).unwrap_err().contains("unknown field"));
}

#[tokio::test(flavor = "multi_thread")]
async fn edits() {
    let s = start().await;
    let phone12 = Phone::new();
    let (_c, w) = phone12.connected(&s, &s.key).await;
    let full = |more: Value| {
        let mut v = json!({ "title": "t", "done": false, "tags": [], "at": 1, "price": 0, "small": 0, "state": "open", "seen": 0 });
        v.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        v
    };
    let insert = |values: Value| json!({ "do": "insert", "table": "shop__item", "values": values, "spaces": [general(&w)] });
    let id = edit(&w, insert(full(json!({})))).unwrap().remove(0);
    let on = |what: &str, values: Value| edit(&w, json!({ "do": what, "table": "shop__item", "key": [id], "values": values }));
    on("add", json!({ "quantity": 3 })).unwrap();
    on("add", json!({ "quantity": -1 })).unwrap();
    let row = || rows(&w, json!({ "table": "shop__item", "where": { "id": id } })).unwrap().remove(0);
    assert_eq!((&row()["quantity"], &row()["color"], &row()["raw"]), (&json!(2), &Value::Null, &json!([])));

    // The user in the owner column is filled in, and ids of several columns work.
    let note = edit(&w, json!({ "do": "insert", "table": "shop__note", "values": { "text": "n" } })).unwrap().remove(0);
    assert_eq!(w.read(|r| r.all(NoteRow::query())).unwrap()[0].user_id, s.user());
    let part = json!({ "do": "insert", "table": "shop__part", "values": { "item_id": id, "name": "p", "text": "" } });
    assert_eq!(edit(&w, part.clone()), Ok(vec![format!("{id}/p")]));
    assert_eq!(edit(&w, part), Err("already_exists".into()));

    for (what, values, code) in [
        ("update", json!({ "quantity": 5 }), "column.is_a_sum"),
        ("update", json!({ "id": note }), "invalid_id"),
        ("update", json!({ "nothing": 5 }), "column.unknown"),
        ("update", json!({ "title": null }), "column.wrong_type"),
        ("update", json!({ "title": 5 }), "column.wrong_type"),
        ("update", json!({ "done": 1 }), "column.wrong_type"),
        ("update", json!({ "at": 1.5 }), "column.wrong_type"),
        ("update", json!({ "small": -1 }), "column.wrong_type"),
        ("update", json!({ "small": 4294967296u64 }), "column.wrong_type"),
        ("update", json!({ "owner": "not an id" }), "column.wrong_type"),
        ("update", json!({ "raw": [256] }), "column.wrong_type"),
        ("add", json!({ "at": 5 }), "column.not_a_sum"),
        ("add", json!({ "quantity": "5" }), "column.wrong_type"),
    ] {
        assert_eq!(on(what, values.clone()), Err(code.into()), "{values}");
    }
    assert_eq!(edit(&w, insert(json!({ "title": "t" }))), Err("column.missing".into()));
    assert_eq!(edit(&w, insert(full(json!({ "id": "x" })))), Err("column.wrong_type".into()));
    assert_eq!(edit(&w, insert(full(json!({ "x": 1 })))), Err("column.unknown".into()));
    for table in ["kernel__space", "kernel__member", "kernel__workspace"] {
        for e in [json!({ "do": "delete", "table": table, "key": ["x"] }), json!({ "do": "insert", "table": table, "values": { "id": "x", "name": "x" } }), json!({ "do": "update", "table": table, "key": ["x"], "values": {} })] {
            assert_eq!(edit(&w, e), Err("table.read_only".into()));
        }
    }
    assert_eq!(edit(&w, json!({ "do": "delete", "table": "shop__part", "key": [id] })), Err("invalid_id".into()));
    assert_eq!(edit(&w, json!({ "do": "set_spaces", "table": "shop__note", "key": [note], "spaces": [] })), Err("table.no_spaces".into()));
    // All or nothing.
    let two = json!([{ "do": "delete", "table": "shop__item", "key": [id] }, { "do": "delete", "table": "shop__item", "key": [id] }]);
    assert_eq!(edit(&w, two), Err("not_found".into()));
    assert_eq!(row()["title"], "t");
    edit(&w, json!({ "do": "delete", "table": "shop__item", "key": [id] })).unwrap();
    assert!(w.read(|r| r.all(PartRow::query().all_spaces())).unwrap().is_empty(), "with its children");
    w.sync_now().await.unwrap();
    assert!(w.refused().unwrap().is_empty());
}
