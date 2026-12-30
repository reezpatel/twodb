#![doc = include_str!("../README.md")]
mod methods;
mod tables;
pub use methods::*;
pub use tables::*;
use twodb_contract::prelude::*;

contract!(
    "keeper",
    methods = [
        Start,
        CreateBoard,
        SaveBoard,
        ChangeBoardMembers,
        TransferBoard,
        SetBoardPrivate,
        MovePin,
        AddPin,
        AddBookmark,
        SavePreference,
        ListBookmarks,
        Search,
        PreviewLink,
        RefreshLink,
        AssetUrl,
        Import,
        GetImport,
        Export,
        DownloadExport,
        RegisterProfile,
        SaveRoots,
        RevokeProfile,
        BrowserSync,
        ResolveBrowserIssue,
        Data,
        Edit,
        AttachPinFile,
        RemovePinAttachment,
    ],
    jobs = [ResolveLink, RunImport, RunExport, RepairMembership, CopyPinAttachments],
    events = [PinAdded, BookmarkAdded, LinkDead],
    tables = [
        BoardRow,
        BoardMemberRow,
        BoardSectionRow,
        BoardTagRow,
        PinRow,
        PinTagRow,
        PinAttachmentRow,
        BookmarkFolderRow,
        BookmarkRow,
        BookmarkTagRow,
        BookmarkTagLinkRow,
        BrowserProfileRow,
        BrowserRootRow,
        BrowserNodeRow,
        BrowserIssueRow,
        PreferenceRow
    ]
);
