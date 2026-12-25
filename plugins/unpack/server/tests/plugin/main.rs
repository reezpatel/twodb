//! Contract and server integration, including actual offline db-sync devices.
mod offline;
use twodb_sdk::{Error, Id, Result};
use twodb_sdk_test::{Caller, TestDevice, TestKernel, user};
use unpack::Unpack;
use unpack_api::*;

#[track_caller]
fn refused<T>(r: Result<T>, code: &str) -> Error {
    match r { Err(e) if e.code == code => e, Err(e) => panic!("{} instead of {code}", e.code), Ok(_) => panic!("worked instead of {code}") }
}
struct T { k: TestKernel }
impl T {
    async fn start() -> T { T { k: TestKernel::start(|k| k.plugin::<Unpack>()).await } }
    fn who(&self, name: &str) -> Caller<'_> { self.k.as_user(name) }
    async fn phone(&self, name: &str) -> TestDevice<'_> { let mut d = self.k.device::<Contract>(name).await; d.sync().await; d }
    async fn location(&self, name: &str, parent: Option<Id<LocationRow>>) -> LocationRow {
        self.who("asha").call(SaveLocation { location: LocationRow { id: Id::new(), name: name.into(), parent_id: parent, kind: "other".into(), note: String::new(), archived: false } }).await.unwrap()
    }
    async fn item(&self, name: &str, location: Option<Id<LocationRow>>, quantity: i64) -> ItemRow {
        self.who("asha").call(SaveItem { item: ItemRow { id: Id::new(), name: name.into(), description: String::new(), quantity, unit: "piece".into(), location_id: location, code: None, note: String::new(), created_by: user("asha"), created_at: 1, edited_at: 1, archived: false } }).await.unwrap()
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
    assert_eq!(t.who("asha").call(ChangeQuantity { item: item.id, delta: -1 }).await.unwrap().quantity, 3);
    item.code = Some(" 0012 ".into());
    item.description = "For the remote".into();
    item = t.who("bob").call(SaveItem { item }).await.unwrap();
    assert_eq!((item.quantity, item.code.as_deref(), item.created_by), (3, Some("0012"), user("asha")));
    assert_eq!(t.who("bob").call(FindCode { code: "0012".into(), archived: false }).await.unwrap().len(), 1);
    let all = t.who("bob").call(Inventory {}).await.unwrap();
    assert_eq!((all.locations.len(), all.items.len()), (4, 1));
    assert_eq!(t.who("asha").call(ChangeQuantity { item: item.id, delta: -3 }).await.unwrap().quantity, 0);
    refused(t.who("asha").call(ChangeQuantity { item: item.id, delta: -1 }).await, "unpack.quantity");
}

#[tokio::test]
async fn invalid_and_archived_locations() {
    let t = T::start().await;
    let room = t.location("Room", None).await;
    let item = t.item("Camera", Some(room.id), 1).await;
    refused(t.who("asha").call(ArchiveLocation { location: room.id, archived: true }).await, "unpack.location_not_empty");
    t.who("asha").call(ArchiveItem { item: item.id, archived: true }).await.unwrap();
    let room = t.who("asha").call(ArchiveLocation { location: room.id, archived: true }).await.unwrap();
    assert!(room.archived);
    let mut child = LocationRow { id: Id::new(), name: "Shelf".into(), parent_id: Some(room.id), kind: "shelf".into(), note: String::new(), archived: false };
    refused(t.who("asha").call(SaveLocation { location: child.clone() }).await, "unpack.location_archived");
    child.parent_id = Some(child.id);
    refused(t.who("asha").call(SaveLocation { location: child }).await, "unpack.location_cycle");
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
