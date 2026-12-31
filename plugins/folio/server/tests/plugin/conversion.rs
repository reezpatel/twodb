use crate::{databases::*, *};

fn convert(id: P, first_row: P) -> ConvertDatabase {
    ConvertDatabase { id, first_row, columns: vec![] }
}

#[tokio::test]
async fn conversion_keeps_identity_content_and_properties() {
    let t = T::start().await;
    let parent = t.page("Parent", None).await;
    let page = t.page("Original", Some(parent)).await;
    t.asha().call(ChangePage { id: page, title: None, icon: Some("🌱".into()), template: None }).await.unwrap();
    t.asha().call(MovePage { id: page, parent: Some(parent), place: "a7".into(), agreed: 0 }).await.unwrap();
    let before = t.get(page).await.page;

    let home = t.asha().call(Start {}).await.unwrap().home;
    let state = t.add_column(home, "State", ColumnKind::Choice).await;
    let attachments = t.add_column(home, "Attachments", ColumnKind::Files).await;
    let choices = t.choices(state, &["open", "done"]).await;
    let property_file = t.file(page, "property.txt", b"property attachment").await;
    t.save(
        home,
        vec![],
        vec![RowEdit {
            id: page,
            place: None,
            cells: [
                (state, CellEdit { from: None, to: Some(text(&choices[1].to_string())) }),
                (attachments, CellEdit { from: None, to: Some(Cell::Many(vec![property_file.to_string()])) }),
            ]
            .into(),
        }],
    )
    .await;
    let file = t.file(page, "note.txt", b"attachment").await;
    t.say(page, "The original first block").await;
    t.put(page, "file", json!({ "file": file, "name": "note.txt" })).await;
    let first_block = t.get(page).await.blocks[0].id;
    t.say(page, "The original last block").await;
    let incoming = t.page("Incoming link", None).await;
    t.put(incoming, "text", json!({ "text": [{ "page": page }] })).await;
    let history = t.asha().call(ListVersions { page }).await.unwrap();

    let first_row = Id::new();
    let database = Id::from_bytes(page.to_bytes());
    let info = t.asha().call(convert(page, first_row)).await.unwrap();
    assert_eq!((info.id, info.page.id, info.rows), (database, page, 1));
    assert_eq!(info.columns[0].name, "Name");
    assert_eq!(info.columns[0].settings, ColumnKind::Title);
    let after = info.page;
    assert_eq!(
        (after.id, after.parent, after.title.clone(), after.icon.clone(), after.place),
        (before.id, before.parent, before.title.clone(), before.icon.clone(), before.place)
    );
    assert_eq!((after.kind.as_str(), after.database), ("database", None));
    // A lost reply may be sent again, but must not add a second row.
    let again = t.asha().call(convert(page, first_row)).await.unwrap();
    assert_eq!((again.id, again.page.id, again.rows), (database, page, 1));

    let row = t.get(first_row).await;
    assert_eq!((row.page.id, row.page.parent, row.page.database), (first_row, Some(page), Some(database)));
    assert_eq!(row.page.title, before.title);
    assert_eq!(row.page.icon, before.icon);
    assert_eq!(shown(&row), vec!["The original first block".to_string(), "note.txt".into(), "The original last block".into()]);
    assert_eq!(row.blocks[0].id, first_block);
    assert_eq!(t.open(file).await, b"attachment");
    let cells = &row.row.as_ref().unwrap().cells;
    assert_eq!(json!(cells[&info.columns[0].id]), json!(text("Original")));
    let new_state = info.columns.iter().find(|c| c.name == "State").unwrap();
    assert_eq!(new_state.choices.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), vec!["open", "done"]);
    let new_choice = new_state.choices.iter().find(|c| c.name == "done").unwrap();
    assert_eq!(json!(cells[&new_state.id]), json!(text(&new_choice.id.to_string())));
    let new_attachments = info.columns.iter().find(|c| c.name == "Attachments").unwrap();
    assert_eq!(json!(cells[&new_attachments.id]), json!(Cell::Many(vec![property_file.to_string()])));
    assert_eq!(t.open(property_file).await, b"property attachment");
    assert_eq!(t.asha().call(ListVersions { page: first_row }).await.unwrap(), history);
    assert!(t.asha().call(ListVersions { page }).await.unwrap().is_empty());

    // Incoming links name the unchanged page id, which now opens the database. Links in its text move with the first row.
    let backlinks = t.asha().call(Backlinks { id: page }).await.unwrap();
    assert_eq!(backlinks.iter().map(|b| b.page.id).collect::<Vec<_>>(), vec![incoming]);
    assert!(t.asha().call(Backlinks { id: first_row }).await.unwrap().is_empty());
    assert!(!t.all(home).await.contains_key(&page));
    assert_eq!(t.all(home).await.contains_key(&first_row), false);
    structure_fits(&t).await;
    t.fits().await;
}

#[tokio::test]
async fn refuses_databases_rows_and_other_spaces() {
    let t = T::start().await;
    let (database, _) = t.database("Already a database", &[]).await;
    refused(t.asha().call(convert(t.info(database).await.page.id, Id::new())).await, "folio.value");
    let row = t.save(database, vec![new_row(&[])], vec![]).await[0].id;
    refused(t.asha().call(convert(row, Id::new())).await, "folio.value");

    let foreign = t.page_in(&t.at_home(), "Other space", None).await;
    refused(t.asha().call(convert(foreign, Id::new())).await, "folio.not_found");
    assert_eq!(t.at_home().call(GetPage { id: foreign, today: None }).await.unwrap().page.kind, "page");

    let page = t.page("Only once", None).await;
    refused(t.asha().call(convert(page, page)).await, "folio.not_found");
    refused(t.asha().call(convert(page, Id::from_bytes(database.to_bytes()))).await, "folio.not_found");
    t.asha().call(convert(page, Id::new())).await.unwrap();
    refused(t.asha().call(convert(page, Id::new())).await, "folio.value");
    structure_fits(&t).await;
    t.fits().await;
}
