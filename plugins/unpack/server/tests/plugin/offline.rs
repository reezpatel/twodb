use crate::*;

#[tokio::test]
async fn offline_quantities_from_two_devices_both_count() {
    let t = T::start().await;
    let item = t.item("Batteries", None, 4).await;
    let (mut a, mut b) = (t.phone("asha").await, t.phone("bob").await);
    a.run(&format!("UPDATE unpack__item SET quantity = quantity + 2 WHERE id = '{}'", item.id));
    b.run(&format!("UPDATE unpack__item SET quantity = quantity - 1 WHERE id = '{}'", item.id));
    assert!(a.sync().await.refused.is_empty());
    assert!(b.sync().await.refused.is_empty());
    a.sync().await;
    assert_eq!(a.all::<ItemRow>()[0].quantity, 5);
    b.sync().await;
    assert_eq!(b.all::<ItemRow>()[0].quantity, 5);
    assert_eq!(t.who("asha").call(FindCode { code: "not here".into() }).await.unwrap().items.len(), 0);
}

#[tokio::test]
async fn offline_rows_and_refusals() {
    let t = T::start().await;
    let room = t.location("Room", None).await;
    let mut d = t.phone("asha").await;
    let item = ItemRow {
        id: Id::new(),
        name: "Lamp".into(),
        description: String::new(),
        quantity: 1,
        unit: "piece".into(),
        location_id: Some(room.id),
        code: Some("0123".into()),
        note: String::new(),
        created_by: user("asha"),
        created_at: 1,
        edited_at: 1,
        archived: false,
        quantity_milli: 0,
        details: Default::default(),
    };
    d.insert(&item, &[]);
    assert!(d.sync().await.refused.is_empty());
    d.run(&format!("UPDATE unpack__item SET created_by = '{}' WHERE id = '{}'", user("bob"), item.id));
    let refused = d.sync().await.refused;
    assert!(refused.iter().any(|r| r.code == "unpack.invalid"), "{refused:?}");
    assert_eq!(d.all::<ItemRow>()[0].created_by, user("asha"));
}

#[tokio::test]
async fn offline_two_devices_add_photos_to_one_item() {
    let t = T::start().await;
    let item = t.item("Camera", None, 1).await;
    let (mut a, mut b) = (t.phone("asha").await, t.phone("bob").await);
    for (d, position) in [(&mut a, 0), (&mut b, 1)] {
        d.insert(
            &ItemPhotoRow {
                item_id: item.id,
                id: Id::new(),
                name: "photo.jpg".into(),
                kind: "image/jpeg".into(),
                size: 100,
                file: Some(twodb_sdk::FileId::new()),
                position,
            },
            &[],
        );
        assert!(d.sync().await.refused.is_empty());
    }
    a.sync().await;
    assert_eq!(a.all::<ItemPhotoRow>().len(), 2);
}

#[tokio::test]
async fn offline_archive_and_new_item_are_recoverable() {
    let t = T::start().await;
    let room = t.location("Room", None).await;
    let (mut a, mut b) = (t.phone("asha").await, t.phone("bob").await);
    let item = ItemRow {
        id: Id::new(),
        name: "Offline lamp".into(),
        description: String::new(),
        quantity: 1,
        unit: "piece".into(),
        location_id: Some(room.id),
        code: None,
        note: String::new(),
        created_by: user("bob"),
        created_at: 1,
        edited_at: 1,
        archived: false,
        quantity_milli: 0,
        details: Default::default(),
    };
    b.insert(&item, &[]);
    a.run(&format!("UPDATE unpack__location SET archived = 1 WHERE id = '{}'", room.id));
    assert!(a.sync().await.refused.is_empty());
    let refused = b.sync().await.refused;
    assert!(refused.iter().any(|r| r.code == "unpack.location_archived"), "{refused:?}");
    a.sync().await;
    assert!(a.all::<ItemRow>().is_empty());
    t.who("asha").call(SetArchived { kind: "location".into(), id: room.id.to_string(), archived: false }).await.unwrap();
    b.insert(&ItemRow { id: Id::new(), ..item }, &[]);
    assert!(b.sync().await.refused.is_empty());
}

#[tokio::test]
async fn offline_photo_checks_apply() {
    let t = T::start().await;
    let item = t.item("Camera", None, 1).await;
    let mut d = t.phone("asha").await;
    d.insert(
        &ItemPhotoRow {
            item_id: item.id,
            id: Id::new(),
            name: "bad.svg".into(),
            kind: "image/svg+xml".into(),
            size: 1,
            file: Some(twodb_sdk::FileId::new()),
            position: 0,
        },
        &[],
    );
    let refused = d.sync().await.refused;
    assert!(refused.iter().any(|r| r.code == "unpack.photo_limit"), "{refused:?}");
    assert!(d.all::<ItemPhotoRow>().is_empty());
}
