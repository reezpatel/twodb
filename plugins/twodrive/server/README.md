# TwoDrive server

Online-only personal and shared drives, with read-only/read-write server and NAS mounts. All tables are `visible = "server"`; confidentiality comes from the explicit effective-access resolver used by reads and mutations, not from table visibility. File bytes use the framework storage API and are owned by `NodeRow`'s current/pending file columns.

The plugin includes My Files, shared drives and recovery, folders, normalized rename/move/copy, per-user stars/recents, ACL-filtered search, trash and permanent deletion, idempotent upload batches, replacement, ticketed preview/download, member sharing with inherited effective access, hash-only public links, streamed ZIP archives and aggregate storage usage.

Fixed browser HTTP routes carry file streams, never arbitrary anonymous RPC. Public tokens are exchanged for scoped HttpOnly cookies; every request rechecks expiry, revocation and live ancestry. Public archive jobs hold only opaque archive IDs and recheck their link while building.

Mounts are restricted to server-configured `TWODB_MOUNT_ROOTS`. Linux descriptor-relative, no-follow filesystem operations protect host traversal. Scans are bounded and only a complete generation prunes stale index entries. Read-only mounts reject every mutation. Mounted public reads and archives stream through the same live-link and mount-fingerprint checks.
