//! Real native databases and server, offline mutations followed by synchronization and restart.
mod common;
use common::*;
use twodb_contract::{Id, UserId};
use unpack_api::*;
use unpack_client::Unpack;
use unpack_core::quantity;

fn place(parent: Option<Id<LocationRow>>) -> LocationRow {
    LocationRow {
        id: Id::new(),
        name: "Workshop".into(),
        parent_id: parent,
        kind: "room".into(),
        note: String::new(),
        photo: None,
        details: Default::default(),
    }
}
fn item(owner: UserId, location: Option<Id<LocationRow>>) -> ItemRow {
    let details = ItemDetails {
        category: "electronics".into(),
        label: Some("K7QM2X".into()),
        min_quantity_milli: Some(5_000),
        tags: vec!["bench".into()],
        barcodes: vec!["5901234123457".into()],
        specs: [("Resistance".into(), "10 kΩ".into())].into(),
        mpn: "R-10K".into(),
        manufacturer: "Example".into(),
        supplier: "Local shop".into(),
        unit_cost_milli: Some(125),
        purchase_url: "https://example.com/buy".into(),
        datasheet_url: "https://example.com/spec".into(),
        favorite: true,
    };
    ItemRow {
        id: Id::new(),
        name: "Resistors".into(),
        description: "Bench stock".into(),
        quantity: 0,
        quantity_milli: 0,
        unit: "pcs".into(),
        location_id: location,
        code: None,
        note: String::new(),
        created_by: owner,
        created_at: 1,
        edited_at: 1,
        details: twodb_contract::Json(details),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn rich_inventory_is_offline_synced_and_persistent() {
    let s = start().await;
    let a = Device::new(&s, &s.asha).await;
    let room = a.save_location(SaveLocation { location: place(None) }).await.unwrap();
    let mut inside = place(Some(room.id));
    inside.name = "Shelf A".into();
    inside.kind = "shelf".into();
    inside.details.0.description = "Small parts".into();
    let shelf = a.save_location(SaveLocation { location: inside }).await.unwrap();
    let original = a.save_item(SaveItem { item: item(s.asha.id, Some(shelf.id)) }).await.unwrap();
    assert_eq!(original.details.0.specs["Resistance"], "10 kΩ");
    assert_eq!(a.next_label(NextLabel {}).await.unwrap_err().code, "unpack.no_free_code");
    let batch =
        a.generate_labels(GenerateLabels { id: Id::new(), codes: vec!["9TRB4H".into()], count: 1, note: "Bench".into() }).await.unwrap();
    assert_eq!(a.next_label(NextLabel {}).await.unwrap(), "9TRB4H");
    a.change_quantity(ChangeQuantity { item: original.id, delta_milli: 12_500, reason: "Delivery".into() }).await.unwrap();
    s.net.set(Mode::Off);
    let offline = a.change_quantity(ChangeQuantity { item: original.id, delta_milli: -250, reason: "Used 25 cm".into() }).await.unwrap();
    assert_eq!(quantity(&offline), 12_250);
    let found = a.find_code(FindCode { code: "k7q-m2x".into() }).await.unwrap();
    assert_eq!(found.items[0].id, original.id);
    let preview = a
        .import_csv(ImportCsv { csv: "Name,Quantity,Location,Tags\nNuts,2.5,Workshop > Bin,steel\n".into(), dry_run: true })
        .await
        .unwrap();
    assert_eq!((preview.created, preview.errors.len()), (1, 0));
    a.import_csv(ImportCsv { csv: "Name,Quantity,Location,Tags\nNuts,2.5,Workshop > Bin,steel\n".into(), dry_run: false }).await.unwrap();
    let csv = a.export_csv(ExportCsv {}).await.unwrap();
    assert!(csv.contains("Resistors"));
    assert!(csv.contains("2.5"));
    s.net.set(Mode::Works);
    a.sync().await;
    let b = Device::new(&s, &s.asha).await;
    let synced = b.inventory(Inventory {}).await.unwrap();
    assert_eq!(synced.items.len(), 2);
    assert_eq!(quantity(&synced.items.iter().find(|i| i.id == original.id).unwrap()), 12_250);
    assert_eq!(synced.batches[0].id, batch.batch.id);
    assert!(synced.activity.len() >= 6);
    let server: InventoryRows = s.web(&s.asha, &[], Inventory {}).await.unwrap();
    assert_eq!(server.items.len(), 2);
    assert_eq!(quantity(&server.items.iter().find(|i| i.id == original.id).unwrap()), 12_250);
    s.legacy_quantity(original.id, 20).await;
    let server: InventoryRows = s.web(&s.asha, &[], Inventory {}).await.unwrap();
    assert_eq!(
        quantity(&server.items.iter().find(|i| i.id == original.id).unwrap()),
        20_250,
        "legacy whole-unit write keeps fractional stock"
    );
    drop(a);
    let phone = Phone::new();
    let c = phone.open().await;
    let p = pair(&s, &c, &s.asha).await;
    let persistent = Unpack::new(p);
    assert_eq!(
        quantity(&persistent.inventory(Inventory {}).await.unwrap().items.iter().find(|i| i.id == original.id).unwrap()),
        20_250,
        "a freshly paired device keeps the fractional part of a legacy whole-unit edit"
    );
    c.close();
}

#[tokio::test(flavor = "multi_thread")]
async fn generated_labels_can_be_assigned_released_and_reused_without_losing_history() {
    let s = start().await;
    let a = Device::new(&s, &s.asha).await;
    s.net.set(Mode::Off);
    let generated =
        a.generate_labels(GenerateLabels { id: Id::new(), codes: vec!["9TRB4H".into()], count: 1, note: "Batch".into() }).await.unwrap();
    let mut first = item(s.asha.id, None);
    first.details.0.label = Some("9TRB4H".into());
    let first = a.save_item(SaveItem { item: first }).await.unwrap();
    let claim = a.inventory(Inventory {}).await.unwrap().labels.into_iter().find(|c| c.code == "9TRB4H").unwrap();
    assert_eq!((claim.kind.as_str(), claim.target), ("item", first.id.to_string()));
    let mut unlabeled = first.clone();
    unlabeled.details.0.label = None;
    a.save_item(SaveItem { item: unlabeled }).await.unwrap();
    assert_eq!(a.find_code(FindCode { code: "9TRB4H".into() }).await.unwrap().generated.unwrap().target, "");
    assert_eq!(a.label_history(LabelHistory {}).await.unwrap().len(), 1);
    let mut second = item(s.asha.id, None);
    second.details.0.label = Some("9TRB4H".into());
    let second = a.save_item(SaveItem { item: second }).await.unwrap();
    assert_eq!(a.find_code(FindCode { code: "9TRB4H".into() }).await.unwrap().items[0].id, second.id);
    s.net.set(Mode::Works);
    a.sync().await;
    let server: InventoryRows = s.web(&s.asha, &[], Inventory {}).await.unwrap();
    assert_eq!(server.labels.len(), 1);
    assert_eq!(server.labels[0].batch, Some(generated.batch.id));
    assert_eq!(server.labels[0].target, second.id.to_string());
    assert_eq!(s.web(&s.asha, &[], LabelHistory {}).await.unwrap().len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn cycles_duplicates_and_rehoming_are_enforced() {
    let s = start().await;
    let a = Device::new(&s, &s.asha).await;
    let parent = a.save_location(SaveLocation { location: place(None) }).await.unwrap();
    let mut child = place(Some(parent.id));
    child.name = "Box".into();
    child.kind = "box".into();
    let child = a.save_location(SaveLocation { location: child }).await.unwrap();
    let mut cycle = parent.clone();
    cycle.parent_id = Some(child.id);
    assert_eq!(a.save_location(SaveLocation { location: cycle }).await.unwrap_err().code, "unpack.location_cycle");
    let one = a.save_item(SaveItem { item: item(s.asha.id, Some(child.id)) }).await.unwrap();
    let mut duplicate = item(s.asha.id, None);
    duplicate.name = "Other".into();
    duplicate.details.0.label = one.details.0.label.clone();
    assert_eq!(a.save_item(SaveItem { item: duplicate }).await.unwrap_err().code, "unpack.code_in_use");
    assert_eq!(
        a.delete_location(DeleteLocation { location: child.id, rehome: false }).await.unwrap_err().code,
        "unpack.location_not_empty"
    );
    a.delete_location(DeleteLocation { location: child.id, rehome: true }).await.unwrap();
    assert_eq!(a.inventory(Inventory {}).await.unwrap().items[0].location_id, Some(parent.id));
    a.delete_item(DeleteItem { item: one.id }).await.unwrap();
    assert!(a.inventory(Inventory {}).await.unwrap().items.is_empty());
}

#[tokio::test(flavor = "multi_thread")]
async fn old_archived_data_is_purged_on_the_device_and_the_hub() {
    let s = start().await;
    let phone = Phone::new();
    let client = phone.legacy().await;
    let workspace = pair(&s, &client, &s.asha).await;
    let device = Unpack::new(workspace.clone());
    let room = device.save_location(SaveLocation { location: place(None) }).await.unwrap();
    let mut nested = place(Some(room.id));
    nested.name = "Drawer".into();
    let nested = device.save_location(SaveLocation { location: nested }).await.unwrap();
    let old = device.save_item(SaveItem { item: item(s.asha.id, Some(nested.id)) }).await.unwrap();
    let mut surviving_place = place(None);
    surviving_place.name = "Keep".into();
    let surviving_place = device.save_location(SaveLocation { location: surviving_place }).await.unwrap();
    let mut keep = item(s.asha.id, Some(surviving_place.id));
    keep.details.0.label = None;
    let keep = device.save_item(SaveItem { item: keep }).await.unwrap();
    device.change_quantity(ChangeQuantity { item: keep.id, delta_milli: 250, reason: "Fraction".into() }).await.unwrap();
    let batch = device
        .generate_labels(GenerateLabels { id: Id::new(), codes: vec!["KEEP99".into()], count: 1, note: "Survives".into() })
        .await
        .unwrap();
    let file = twodb_contract::FileId::new();
    let new_file = workspace.add_file_as(file, &b"retired photo"[..], "image/jpeg").unwrap();
    let photo = ItemPhotoRow {
        item_id: old.id,
        id: Id::new(),
        name: "old.jpg".into(),
        kind: "image/jpeg".into(),
        size: 1,
        file: Some(file),
        position: 0,
    };
    let photo = device.attach_photo(AttachPhoto { photo }).await.unwrap();
    workspace.edit(|tx| tx.send_file(&new_file, &photo)).unwrap();
    device.workspace().sync_now().await.unwrap();
    workspace.sync_for(std::time::Duration::from_secs(20)).await.unwrap();
    workspace
        .screen_edit(&[
            twodb_client::ScreenEdit::Update {
                table: "unpack__location".into(),
                key: vec![room.id.to_string()],
                values: serde_json::from_value(serde_json::json!({"archived": true})).unwrap(),
            },
            twodb_client::ScreenEdit::Update {
                table: "unpack__item".into(),
                key: vec![old.id.to_string()],
                values: serde_json::from_value(serde_json::json!({"archived": true})).unwrap(),
            },
        ])
        .unwrap();
    let path = phone.folder.path().join(workspace.home().id.to_string()).join("files").join(file.to_string());
    assert!(path.exists(), "the legacy file is encrypted and queued on the device");
    let id = workspace.home().id;
    drop(device);
    drop(workspace);
    client.close();
    // An old version wrote this archive state before native migrations existed.
    phone.forget_migration(id).await;
    phone
        .with_database(id, |db| {
            assert_eq!(db.query_row("SELECT count(*) FROM unpack__location WHERE archived", [], |row| row.get::<_, i64>(0)).unwrap(), 1);
            assert_eq!(db.query_row("SELECT count(*) FROM unpack__item WHERE archived", [], |row| row.get::<_, i64>(0)).unwrap(), 1);
        })
        .await;
    let after = phone.reopen().await;
    let local = after.inventory(Inventory {}).await.unwrap();
    assert_eq!(local.locations.iter().map(|row| row.id).collect::<Vec<_>>(), [surviving_place.id]);
    assert_eq!(local.items.iter().map(|row| row.id).collect::<Vec<_>>(), [keep.id]);
    assert!(local.photos.is_empty());
    assert!(
        local
            .activity
            .iter()
            .all(|row| row.target != room.id.to_string() && row.target != nested.id.to_string() && row.target != old.id.to_string())
    );
    assert_eq!(local.batches.len(), 1);
    assert_eq!(local.batches[0].id, batch.batch.id);
    assert_eq!(after.label_history(LabelHistory {}).await.unwrap().len(), 1);
    assert!(!path.exists(), "the startup sweep removes the encrypted photo bytes");
    phone
        .with_database(id, |db| {
            assert_eq!(
                db.query_row("SELECT done FROM _client_migration WHERE plugin = 'unpack'", [], |row| row.get::<_, i64>(0)).unwrap(),
                4
            );
            assert_eq!(
                db.query_row("SELECT count(*) FROM sqlite_schema WHERE type = 'trigger' AND name = 'unpack_legacy_quantity'", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap(),
                1
            );
        })
        .await;
    after.change_quantity(ChangeQuantity { item: keep.id, delta_milli: 12_250, reason: "After upgrade".into() }).await.unwrap();
    let keep_id = keep.id;
    after
        .workspace()
        .screen_edit(&[twodb_client::ScreenEdit::Update {
            table: "unpack__item".into(),
            key: vec![keep_id.to_string()],
            values: serde_json::from_value(serde_json::json!({"quantity": 20})).unwrap(),
        }])
        .unwrap();
    let quantity_after_legacy = after.inventory(Inventory {}).await.unwrap();
    assert_eq!(quantity(quantity_after_legacy.items.iter().find(|row| row.id == keep.id).unwrap()), 20_500);
    after.sync().await;
    let remote: InventoryRows = s.web(&s.asha, &[], Inventory {}).await.unwrap();
    assert_eq!(remote.locations.iter().map(|row| row.id).collect::<Vec<_>>(), [surviving_place.id]);
    assert_eq!(remote.items.iter().map(|row| row.id).collect::<Vec<_>>(), [keep.id]);
    assert!(remote.photos.is_empty());
    assert_eq!(remote.batches.len(), 1);
    assert_eq!(quantity(remote.items.iter().find(|row| row.id == keep.id).unwrap()), 20_500);
    // The purge is once-only, and the retired archive action is gone on an existing database too.
    drop(after);
    let after = phone.reopen().await;
    let again = after.inventory(Inventory {}).await.unwrap();
    assert_eq!(again.items.len(), 1);
    assert_eq!(
        after.call_json("unpack.archive", serde_json::json!({"kind":"item","id":keep.id,"archived":true})).await.unwrap_err().code,
        "method_not_found"
    );
}
