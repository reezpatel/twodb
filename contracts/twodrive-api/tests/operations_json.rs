//! Parent integration: add `mod operations_json;` to `tests/json.rs` (or include this file
//! from another integration test) after exporting the new modules from `twodrive-api`.

use twodb_contract::{Id, Request, Returns};
use twodrive_api::*;

#[test]
fn new_requests_and_replies_match_ui_json_names() {
    let node: Id<Node> = Id::derived("test", "node");
    let drive: Id<Drive> = Id::derived("test", "drive");
    let copy = CopyNodes { ids: vec![node], destination_drive_id: drive, destination_parent_id: None, operation_key: "copy".into() };
    assert_eq!(CopyNodes::NAME, "twodrive.nodes.copy");
    assert_eq!(
        serde_json::to_value(copy).unwrap(),
        serde_json::json!({
            "ids": [node], "destination_drive_id": drive, "destination_parent_id": null, "operation_key": "copy"
        })
    );
    assert_eq!(serde_json::to_value(OperationState::Cancelled).unwrap(), "cancelled");
    assert_eq!(serde_json::to_value(OperationKind::MountScan).unwrap(), "mount_scan");
    assert_eq!(serde_json::to_value(ArchiveState::Expired).unwrap(), "expired");
    assert_eq!(serde_json::to_value(BatchEntryState::Finishing).unwrap(), "finishing");
    assert_eq!(MoveNodes::NAME, "twodrive.nodes.move");
    assert_eq!(GetOperation::NAME, "twodrive.operation.get");
    assert_eq!(ListOperations::NAME, "twodrive.operation.list");
    assert_eq!(CancelOperation::NAME, "twodrive.operation.cancel");
    assert_eq!(CreateBatch::NAME, "twodrive.batch.create");
    assert_eq!(ListBatches::NAME, "twodrive.batch.list");
    assert_eq!(GetBatch::NAME, "twodrive.batch.get");
    assert_eq!(EnsureFolder::NAME, "twodrive.folder.ensure");
    assert_eq!(CreateArchive::NAME, "twodrive.archive.create");
    assert_eq!(GetArchive::NAME, "twodrive.archive.get");
    assert_eq!(CancelArchive::NAME, "twodrive.archive.cancel");
    assert_eq!(DownloadArchive::NAME, "twodrive.archive.download");
    fn name<M: Returns>() -> String {
        std::any::type_name::<M::Output>().into()
    }
    assert!(name::<MoveNodes>().contains("OperationInfo"));
    assert!(name::<ListBatches>().contains("Page"));
    assert!(name::<DownloadArchive>().contains("FileLink"));
}
