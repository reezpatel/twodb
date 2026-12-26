#![doc = include_str!("../README.md")]
#![forbid(unsafe_op_in_unsafe_fn)]

#[cfg(not(target_os = "linux"))]
compile_error!("twodb-mounts currently implements its secure backend on Linux only");

mod error;
mod linux;
mod mount;
mod path;
mod range;
mod ticket;

pub use error::{Error, ErrorCode, Result};
pub use mount::{
    AccessMode, AllowedRoot, ApprovedRoot, DeleteLimits, DeleteOutcome, EntryKind, Fingerprint, Mount, MountedRead, PendingUpload,
    RenameMode, ScanBatch, ScanCursor, ScanEntry, ScanLimits, ScanWarning, StreamOutcome, UploadMode,
};
pub use path::RelativePath;
pub use range::{ByteRange, RangeError, RangeHeader};
mod service;
pub use service::{MountHandle, Mounts, RootConfig, configured_roots, delete_limits, scan_limits};
pub use ticket::{
    Actor, ActorKind, ByteBinding, TicketAction, TicketBinding, TicketClaims, TicketError, TicketHash, TicketPolicy, TicketRecord,
    TicketSecret, TicketState, VerifiedTicket,
};

/// The largest path depth accepted by the TwoDrive mount index.
pub const MAX_DEPTH: usize = 32;
