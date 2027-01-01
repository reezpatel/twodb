//! Contract and server integration, including actual offline db-sync devices.
mod offline;
use twodb_sdk::{Error, Id, Result};
use twodb_sdk_test::{Caller, TestDevice, TestKernel, user};
use unpack::Unpack;
use unpack_api::*;

#[track_caller]
fn refused<T>(r: Result<T>, code: &str) -> Error {
    match r {
        Err(e) if e.code == code => e,
        Err(e) => panic!("{} instead of {code}", e.code),
        Ok(_) => panic!("worked instead of {code}"),
    }
}
struct T {
    k: TestKernel,
    _folder: Option<tempfile::TempDir>,
}
impl T {
    async fn start() -> T {
        T { k: TestKernel::start(|k| k.plugin::<Unpack>()).await, _folder: None }
    }
    fn who(&self, name: &str) -> Caller<'_> {
        self.k.as_user(name)
    }
    async fn phone(&self, name: &str) -> TestDevice<'_> {
        let mut d = self.k.device::<Contract>(name).await;
        d.sync().await;
        d
    }
    async fn location(&self, name: &str, parent: Option<Id<LocationRow>>) -> LocationRow {
        self.who("asha")
            .call(SaveLocation {
                location: LocationRow {
                    id: Id::new(),
                    name: name.into(),
                    parent_id: parent,
                    kind: "other".into(),
                    note: String::new(),
                    photo: None,
                    details: Default::default(),
                },
            })
            .await
            .unwrap()
    }
    async fn item(&self, name: &str, location: Option<Id<LocationRow>>, quantity: i64) -> ItemRow {
        self.who("asha")
            .call(SaveItem {
                item: ItemRow {
                    id: Id::new(),
                    name: name.into(),
                    description: String::new(),
                    quantity,
                    unit: "piece".into(),
                    location_id: location,
                    code: None,
                    note: String::new(),
                    created_by: user("asha"),
                    created_at: 1,
                    edited_at: 1,
                    quantity_milli: 0,
                    details: Default::default(),
                },
            })
            .await
            .unwrap()
    }
}
#[tokio::test]
async fn crud_tree_quantity_and_codes() {
    let t = T::start().await;
    let room = t.location("Room", None).await;
    let shelf = t.location("Shelf", Some(room.id)).await;
    let rack = t.location("Rack", Some(shelf.id)).await;
    let bx = t.location("Box", Some(rack.id)).await;
    let mut item = t.item("AA batteries", Some(bx.id), 4).await;
    assert_eq!(t.who("asha").call(ChangeQuantity { item: item.id, delta_milli: -1000, reason: "test".into() }).await.unwrap().quantity, 3);
    item.code = Some(" 0012 ".into());
    item.description = "For the remote".into();
    item = t.who("bob").call(SaveItem { item }).await.unwrap();
    assert_eq!((item.quantity, item.code.as_deref(), item.created_by), (3, Some("0012"), user("asha")));
    assert_eq!(t.who("bob").call(FindCode { code: "0012".into() }).await.unwrap().items.len(), 1);
    let all = t.who("bob").call(Inventory {}).await.unwrap();
    assert_eq!((all.locations.len(), all.items.len()), (4, 1));
    assert_eq!(t.who("asha").call(ChangeQuantity { item: item.id, delta_milli: -3000, reason: "test".into() }).await.unwrap().quantity, 0);
    refused(t.who("asha").call(ChangeQuantity { item: item.id, delta_milli: -1000, reason: "test".into() }).await, "unpack.quantity");
}

#[tokio::test]
async fn location_cycles_and_creator_are_refused() {
    let t = T::start().await;
    let a = t.location("A", None).await;
    let mut b = t.location("B", Some(a.id)).await;
    let mut a = t.who("asha").call(Inventory {}).await.unwrap().locations.into_iter().find(|l| l.id == a.id).unwrap();
    a.parent_id = Some(b.id);
    refused(t.who("asha").call(SaveLocation { location: a }).await, "unpack.location_cycle");
    let mut item = t.item("Item", None, 1).await;
    item.created_by = user("bob");
    refused(t.who("bob").call(SaveItem { item }).await, "unpack.invalid");
    b.name = " ".into();
    refused(t.who("asha").call(SaveLocation { location: b }).await, "unpack.invalid");
}

#[tokio::test]
async fn legacy_archived_data_is_permanently_purged() -> Result<()> {
    let folder = tempfile::tempdir().unwrap();
    let start = || TestKernel::start_in(folder.path(), |k| k.plugin::<Unpack>());
    let t = T { k: start().await, _folder: None };
    let keep = t.location("Keep", None).await;
    let old = t.location("Old", None).await;
    let nested = t.location("Nested", Some(old.id)).await;
    let gone = t.item("Gone", Some(nested.id), 1).await;
    let keep_item = t.item("Keep item", Some(keep.id), 2).await;
    let mut device = t.phone("asha").await;
    device.sync().await;
    let photo = Id::<ItemPhotoRow>::new();
    let file = twodb_sdk::FileId::new();
    let activity = Id::<ActivityRow>::new();
    let claim: Id<LabelClaimRow> = Id::derived("label", "OLD123");
    // These are the columns and values of the retired archive version, not its removed API.
    t.k.workspace().transaction(move |db| {
        db.execute("UPDATE unpack__location SET archived = 1 WHERE id = ?1", [old.id.to_string()]).map_err(Error::internal)?;
        db.execute("UPDATE unpack__item SET archived = 1 WHERE id = ?1", [gone.id.to_string()]).map_err(Error::internal)?;
        db.execute("INSERT INTO unpack__item_photo(item_id,id,name,kind,size,file,position) VALUES(?1,?2,'old.jpg','image/jpeg',1,?3,0)", (gone.id.to_string(), photo.to_string(), file.to_string())).map_err(Error::internal)?;
        db.execute("INSERT INTO unpack__label_claim(id,code,kind,target,batch,created_at) VALUES(?1,'OLD123','item',?2,NULL,1)", (claim.to_string(), gone.id.to_string())).map_err(Error::internal)?;
        db.execute("INSERT INTO unpack__activity(id,target_kind,target,target_name,action,detail,user_id,created_at) VALUES(?1,'item',?2,'Gone','updated','{}',NULL,1)", (activity.to_string(), gone.id.to_string())).map_err(Error::internal)?;
        db.execute("UPDATE _kernel_file SET stored = 1, size = 1, kind = 'image/jpeg' WHERE id = ?1", [file.to_string()]).map_err(Error::internal)?;
        db.execute("UPDATE _kernel_migration SET done = 1 WHERE plugin = 'unpack'", []).map_err(Error::internal)?;
        assert_eq!(db.query_row("SELECT count(*) FROM unpack__location WHERE archived", [], |row| row.get::<_, i64>(0)).map_err(Error::internal)?, 1);
        assert_eq!(db.query_row("SELECT count(*) FROM unpack__item WHERE archived", [], |row| row.get::<_, i64>(0)).map_err(Error::internal)?, 1);
        Ok::<(), Error>(())
    }).await?;
    drop(device);
    drop(t);

    let t = T { k: start().await, _folder: Some(folder) };
    let rows = t.who("asha").call(Inventory {}).await?;
    assert_eq!(rows.locations.iter().map(|l| l.id).collect::<Vec<_>>(), [keep.id]);
    assert_eq!(rows.items.iter().map(|i| i.id).collect::<Vec<_>>(), [keep_item.id]);
    assert!(rows.labels.is_empty());
    assert!(rows.photos.is_empty());
    assert!(
        rows.activity
            .iter()
            .all(|a| a.target != gone.id.to_string() && a.target != old.id.to_string() && a.target != nested.id.to_string())
    );
    let device = t.phone("asha").await;
    assert!(device.all::<ItemPhotoRow>().is_empty());
    assert_eq!(device.all::<ItemRow>().iter().map(|i| i.id).collect::<Vec<_>>(), [keep_item.id]);
    t.k.workspace()
        .transaction(move |db| {
            let gone: bool = db
                .query_row("SELECT deleted IS NOT NULL AND place = '' FROM _kernel_file WHERE id = ?1", [file.to_string()], |r| r.get(0))
                .map_err(Error::internal)?;
            assert!(gone, "the retired photo is marked for framework storage cleanup");
            Ok::<(), Error>(())
        })
        .await?;
    let error =
        t.k.kernel()
            .call_from_outside(twodb_kernel::OutsideCall {
                signed_in: twodb_kernel::SignedIn::User(user("asha")),
                workspace: t.k.workspace().id(),
                spaces: vec![],
                method: "unpack.archive".into(),
                params: serde_json::json!({"kind":"item","id":keep_item.id,"archived":true}),
            })
            .await
            .unwrap_err();
    assert_eq!(error.code, "method_not_found");
    Ok(())
}

#[tokio::test]
async fn bins_take_out_and_put_back_restore_stock_and_original_places() -> Result<()> {
    let t = T::start().await;
    let shelf = t.location("Shelf 1", None).await;
    let drawer = t.location("Drawer A", None).await;
    let meter = t.item("Multimeter", Some(shelf.id), 1).await;
    let cables = t.item("USB-C cable", Some(drawer.id), 5).await;

    // Create a bin and add both items (1 whole meter, 2 of 5 cables).
    let bin = t
        .who("asha")
        .call(SaveBin {
            bin: BinRow {
                id: Id::new(),
                name: "Field kit".into(),
                description: "On-site repairs".into(),
                created_by: user("asha"),
                created_at: 0,
                edited_at: 0,
            },
        })
        .await?;
    t.who("asha").call(SaveBinItem { bin: bin.id, item: meter.id, quantity_milli: 1000 }).await?;
    t.who("asha").call(SaveBinItem { bin: bin.id, item: cables.id, quantity_milli: 2000 }).await?;

    // Take out together.
    let out = t.who("asha").call(TakeOutBin { bin: bin.id, items: vec![] }).await?;
    assert_eq!(out.len(), 2);
    assert!(out.iter().all(|e| e.checked_out));

    let snap = t.who("asha").call(Inventory {}).await?;
    let meter_now = snap.items.iter().find(|i| i.id == meter.id).unwrap();
    let cables_now = snap.items.iter().find(|i| i.id == cables.id).unwrap();
    assert_eq!(meter_now.quantity * 1000 + meter_now.quantity_milli, 0);
    assert_eq!(meter_now.location_id, None, "fully taken-out item leaves its home place");
    assert_eq!(cables_now.quantity * 1000 + cables_now.quantity_milli, 3000);
    assert_eq!(cables_now.location_id, Some(drawer.id), "remaining stock stays in its home place");
    assert_eq!(snap.bins.len(), 1);
    assert_eq!(snap.bin_items.len(), 2);

    // Deleting bin or removing an item while taken out is refused.
    refused(t.who("asha").call(DeleteBin { bin: bin.id }).await, "unpack.bin_checked_out");
    refused(t.who("asha").call(RemoveBinItem { bin: bin.id, item: meter.id }).await, "unpack.bin_checked_out");

    // Put back only the multimeter first; verify stock and original location restored while cables stay out.
    let returned = t.who("asha").call(PutBackBin { bin: bin.id, items: vec![meter.id] }).await?;
    assert_eq!(returned.len(), 1);
    assert!(!returned[0].checked_out);
    let snap = t.who("asha").call(Inventory {}).await?;
    let meter_back = snap.items.iter().find(|i| i.id == meter.id).unwrap();
    assert_eq!(meter_back.quantity * 1000 + meter_back.quantity_milli, 1000);
    assert_eq!(meter_back.location_id, Some(shelf.id));
    let cables_entry = snap.bin_items.iter().find(|e| e.item_id == cables.id).unwrap();
    assert!(cables_entry.checked_out);

    // Sync to an offline device and verify BinRow + BinItemRow synced cleanly.
    let device = t.phone("asha").await;
    assert_eq!(device.all::<BinRow>().len(), 1);
    assert_eq!(device.all::<BinItemRow>().len(), 2);

    // Put back the remaining cables, then delete the bin.
    t.who("asha").call(PutBackBin { bin: bin.id, items: vec![cables.id] }).await?;
    let snap = t.who("asha").call(Inventory {}).await?;
    let cables_back = snap.items.iter().find(|i| i.id == cables.id).unwrap();
    assert_eq!(cables_back.quantity * 1000 + cables_back.quantity_milli, 5000);
    assert_eq!(cables_back.location_id, Some(drawer.id));

    t.who("asha").call(DeleteBin { bin: bin.id }).await?;
    let snap = t.who("asha").call(Inventory {}).await?;
    assert!(snap.bins.is_empty());
    assert!(snap.bin_items.is_empty());
    Ok(())
}
