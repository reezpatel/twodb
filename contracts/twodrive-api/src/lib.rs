#![doc = include_str!("../README.md")]
mod archives;
mod batches;
mod methods;
mod mounts;
mod operations;
mod resolve;
mod types;
pub use archives::*;
pub use batches::*;
pub use methods::*;
pub use mounts::*;
pub use operations::*;
pub use resolve::*;
use twodb_contract::prelude::*;
pub use types::*;

contract!(
    "twodrive",
    methods = [
        Start,
        ListDrives,
        CreateSharedDrive,
        RenameDrive,
        DeleteDrive,
        RecoverDrive,
        AdminRecoverDrive,
        ListNodes,
        GetNode,
        SearchNodes,
        SharedWithMe,
        ListRecent,
        ListStarred,
        SetStar,
        RecordOpen,
        CreateFolder,
        EnsureFolder,
        RenameNode,
        MoveNodes,
        CopyNodes,
        TrashNodes,
        RestoreNodes,
        ListTrash,
        DeleteNodes,
        EmptyTrash,
        StartUpload,
        FinishUpload,
        AbortUpload,
        DownloadFile,
        PreviewFile,
        ListShares,
        ListEffectiveAccess,
        SetShare,
        RemoveShare,
        ListPublicLinks,
        CreatePublicLink,
        RevokePublicLink,
        Usage,
        ListMountNodes,
        GetOperation,
        ListOperations,
        CancelOperation,
        CreateBatch,
        ListBatches,
        GetBatch,
        CreateArchive,
        GetArchive,
        CancelArchive,
        DownloadArchive,
        ResolveDriveFile,
        ListMounts,
        CreateMount,
        UpdateMount,
        RescanMount,
        RemoveMount
    ],
    jobs = [RunArchive, RunNodeOperation, RunPublicArchive, ScanMount]
);
