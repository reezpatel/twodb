use twodb_contract::{Id, Request, Returns};
use twodrive_api::*;

#[test]
fn json_is_stable_and_typed() {
    let request = CreateFolder { parent_id: Id::derived("test", "parent"), name: "Receipts".into(), operation_key: "one".into() };
    let json = serde_json::to_value(&request).unwrap();
    assert_eq!(json["parent_id"], request.parent_id.to_string());
    assert_eq!(json["operation_key"], "one");
    assert_eq!(CreateFolder::NAME, "twodrive.folder.create");
    assert_eq!(serde_json::to_value(DriveKind::Personal).unwrap(), "personal");
    assert_eq!(serde_json::to_value(AccessRole::Manage).unwrap(), "manage");
}

#[test]
fn page_and_upload_have_clean_json_types() {
    let page: Page<NodeInfo> = Page { items: vec![], next: None };
    assert_eq!(serde_json::to_value(page).unwrap(), serde_json::json!({ "items": [], "next": null }));
    fn output<M: Returns>() -> String {
        std::any::type_name::<M::Output>().into()
    }
    assert!(output::<StartUpload>().contains("TransferLink"));
}
