# TwoDrive integration: safe mounts and browser binary transfers

Status: **phase-0 isolated primitives only**. This pass owns `crates/twodb-mounts/**` and changes no
SDK, kernel, server, TwoDrive, root manifest, or root lockfile. The crate is Linux-only and fails at
compile time on other targets rather than falling back to insecure pathname traversal.

## 1. What this crate provides

### Filesystem boundary

- `AllowedRoot::open` is constructed from **server administration configuration**, never a Drive node
  request. It resolves an admin-approved root symlink once and rejects the filesystem root `/`.
  `AllowedRoot::approve(relative,mode)` traverses a selected descendant no-follow and returns an
  `ApprovedRoot` owning its descriptor. `Mount::open` duplicates that pinned approval; later pathname
  or symlink replacement cannot redirect registration. Every descendant operation remains no-follow.
- `RelativePath` has validated native components. It rejects absolute paths, empty components, `.`,
  `..`, `/` within names, NUL, and depth over 32. Unix non-UTF-8 names are supported. Backslash is a
  legal Unix filename byte, not treated as a separator. Do not expose this path or its `Debug` form to
  members/public callers.
- Regular-file reads reject symlinks, directories, FIFOs, sockets and devices. Open uses `O_NONBLOCK`
  first so a FIFO cannot hang the process, checks the final descriptor with `fstat`, and clears the
  flag only after proving it is a regular file.
- Hard links are readable and reported by scans, but **writes, replacement, rename and deletion of
  multiply-linked files are refused**. This prevents a Drive write from modifying/deleting a name with
  an alias outside the approved tree. Removing a hard-linked entry would not remove other names, but
  v1 deliberately uses one conservative policy.
- `PendingUpload` writes to an unpredictable `.twodb-upload-<128 random bits>` file in the destination
  directory. It accepts exactly the announced byte count, `fsync`s the file, publishes with a same-dir
  rename, and `fsync`s the parent. Drop cleans up only the one generated temp entry; no wildcard,
  recursive `rm`, or user temp path exists.
- `CreateNew` publication uses Linux `renameat2(RENAME_NOREPLACE)`, so a destination created after
  upload start wins and is not overwritten. `Replace` uses atomic POSIX substitution after a
  best-effort fingerprint check. Rename supports the same two modes.
- `delete` removes one file/empty directory. `delete_tree` is iterative, handle-relative, depth/entry/
  directory bounded, refuses links/special files, and has no path-based recursive fallback. Failures
  can be **partial and permanent**; a complete scan is required before an explicit retry.
- `scan` is depth-first with one native directory entry in flight and at most 32 directory frames.
  Each frame owns its reader and source directory descriptor (at most 64 persistent scan descriptors,
  plus short-lived operation handles), so descriptor budgets should be sized accordingly. The cursor
  owns cumulative entry/directory budgets, so a caller cannot reset limits per batch. It is live,
  non-serializable and not restartable after a crash. `complete == false`/an error never permits
  pruning unseen index rows.

### Transfer helpers

- `RangeHeader::parse` supports whole-file and one RFC 9110 `bytes` range, including suffix and
  open-ended forms. Multiple/coalesced/whitespace/malformed ranges fail. The adapter returns strict
  400/416 responses as specified below.
- `TicketPolicy::issue` uses OS randomness for a 256-bit secret. Only `TicketHash` (SHA-256) is
  persisted. `TicketSecret` has redacted `Debug`; hashes are for indexed lookup, not encryption.
- Verification hashes the presented secret and compares the 32-byte digest with `subtle::ConstantTimeEq`.
  Workspace, actor kind/id, action, node/destination/archive id, exact size, optional inclusive range,
  and expiry are persisted immutable claims and compared as one binding.
- `TicketRecord::consume` provides explicit active/consumed/revoked state transition logic. It is a
  pure helper: **single use is real only when the adapter performs the equivalent compare-and-swap in
  one DB transaction**. No in-memory registry can provide multi-process exactly-once semantics.

## 2. Exact public API for TwoDrive

```rust,ignore
use std::ffi::OsStr;
use twodb_mounts::{
    AccessMode, AllowedRoot, Mount, RelativePath, UploadMode, RenameMode,
    DeleteLimits, DeleteOutcome, ScanCursor, ScanLimits,
    ByteRange, RangeHeader, RangeError,
    Actor, ActorKind, TicketAction, TicketBinding, TicketClaims,
    ByteBinding, TicketPolicy, TicketRecord, TicketSecret, TicketState,
};

// Admin configuration only. `configured_path` is not supplied by ordinary Drive node methods.
let allowed = AllowedRoot::open(configured_path)?; // rejects `/`, pins the actual directory
let requested_relative = RelativePath::new("optional/descendant")?; // admin CreateMount only
let approved = allowed.approve(&requested_relative, AccessMode::ReadWrite)?;
let mount = Mount::open(&approved)?; // no path resolution; duplicates the approved descriptor
let relative = RelativePath::new("safe/relative/path")?; // server index -> host path only

// Reads
let opened = mount.open_file(&relative)?;
let fingerprint = opened.fingerprint();
let selected = opened.select(Some("bytes=100-199"))?; // or None
let selection = selected.selection();                  // RangeHeader::All | Single
selected.stream(|chunk| { /* bounded blocking send */ Ok::<_, MyError>(()) })?;

// Create or replace a file
let mut pending = mount.begin_upload(
    &parent_relative,
    OsStr::new("name"),
    exact_size,
    UploadMode::CreateNew, // or Replace { expected: fingerprint }
)?;
pending.write(chunk)?;
let actual_fingerprint = pending.finish()?; // consumes writer, flushes + fsyncs

// Namespace/mutations
let new_dir = mount.mkdir(&relative)?;
let after = mount.rename(&source, &destination, expected, RenameMode::CreateNew)?;
mount.delete(&file_or_empty_dir, expected)?;
let outcome: DeleteOutcome = mount.delete_tree(
    &subtree,
    expected_directory_fingerprint,
    DeleteLimits { entries: 100_000, directories: 10_000 },
)?;

// Bounded live scan. Keep the cursor only in the one mount scan worker.
let limits = ScanLimits {
    max_depth: 32,
    batch_entries: 1_000,
    generation_entries: 1_000_000, // measure and lower if required
    generation_directories: 100_000,
};
let mut cursor = ScanCursor::start(limits)?;
loop {
    let batch = mount.scan(cursor, limits)?;
    // Stage entries + (mount,generation,node) seen markers outside a long DB transaction.
    // Host paths stay in private server tables; public DTOs get opaque node ids.
    let done = batch.complete;
    cursor = batch.next_cursor;
    if done { break; }
}
// Only now may a DB transaction remove rows not seen by this completed generation.
```

`Fingerprint` fields are `device`, `inode`, `size`, `modified_ns`, `changed_ns`, and `links`.
`Fingerprint::identity()` is `(device,inode,links != 0)` for directory identity checks. A fingerprint
is a race detector, **not** a stable public id, content hash, authorization proof, or portable backup id.

`MountedRead::stream` is synchronous and invokes `emit` sequentially. `StreamOutcome::Stopped(e)`
means downstream cancellation; `Err(Error)` means host I/O/change detection failed. Dropping the
reader/channel stops the operation. Never replace it with `read_to_end` or `RawFiles::read` for mounts.

## 3. Required operation journal and concurrency model

Filesystem and SQLite are not one transaction. For every mount mutation, persist an operation id,
mount/generation, actor, action, indexed source/destination, expected fingerprint, exact bytes, state,
lease, timestamps and result category before host I/O. Do not store raw ticket secrets in the journal.

1. Recheck mount active/rw, membership/effective ACL, current index and confirmation in DB.
2. Serialize TwoDrive writes per `(mount_id,node_id)` (and destination) in the one mount worker or a DB
   operation lease. This prevents TwoDrive's own races; it cannot lock unrelated host applications.
3. Perform host I/O without an open SQLite transaction. Persist `running` and lease before starting.
4. On success, reconcile actual host state and complete the journal. On pre-rename error, cleanup is
   armed. On any error **after rename may have happened**, or a lost connection/lease, mark `uncertain`.
5. Resolve `uncertain` by a fresh safe scan and actual destination fingerprint. Never blindly rerun a
   create-new upload, rename or permanent delete. Partial tree deletion requires fresh confirmation
   and fresh fingerprints, not reuse of the original expected directory fingerprint.

### Honest race limits

`openat`/`renameat` prevent symlink escape and make namespace replacement atomic. POSIX does **not**
provide compare-and-swap `renameat`, nor a generic whole-tree snapshot. An external application can
change a destination between its fingerprint check and rename, or modify a file in place during read.
TwoDrive must surface `changed`/`uncertain` and rescan; it must not claim perfect external-writer CAS
or immutable downloads. An already-open read cannot splice a different inode after rename/unlink, and
metadata is checked before/every 64 KiB/after streaming, but metadata is not a cryptographic snapshot.
If byte-for-byte immutability under hostile in-place host writers is mandatory, mount those writers
under a cooperating lock/snapshot filesystem; advisory locks do not constrain unrelated software.

Mount removal/disable stops new operations and revokes/leases existing ones; unregistering never calls
`delete` or `delete_tree`. A root unlinked externally becomes unavailable even if its fd remains open.

## 4. Current HTTP baseline and required minimal fixes

The current in-progress tree now has `http.browser`, `r.http_browser`, `/api/b/{plugin}/{*path}`,
streamed `HttpRequest`/`HttpReply`, signed-in origin+cookie checks, and an anonymous workspace context.
Use it; do **not** add a second HTTP stack. Existing `/api/x` remains key-only and rejects browsers.

Before TwoDrive uses it, make these narrow fixes in the framework owners' files (proposal only here):

1. **Do not put public secrets in query strings.** Current `plugin_browser` moves the public cookie
   secret to `public=<secret>` in `HttpRequest.query`. Replace that with a redacted credential field:

   ```rust,ignore
   // twodb-sdk/src/http.rs
   pub enum BrowserCredential {
       Public(TicketSecret), // constructed only after strict 32-byte decoding
   }
   pub struct HttpRequest {
       pub method: Method,
       pub path: String,
       pub query: String,       // never contains public/session secrets
       pub headers: HeaderMap, // cookie + authorization already removed
       pub browser_credential: Option<BrowserCredential>,
       pub body: Body,
   }
   impl std::fmt::Debug for BrowserCredential { /* always REDACTED */ }
   ```

   `HttpRequest` construction in `/api/x` sets `browser_credential: None`. The browser edge parses the
   one scoped public cookie into this field, never forwards ambient cookies, and logs only plugin,
   route id, status, workspace hash/id as policy permits, byte counts and trace id. Access logs and
   traces must redact `Cookie`, `Set-Cookie`, `Authorization`, raw ticket headers and the entire query
   unless proven secret-free. Prefer a fixed credential field over a generic `ticket` query parameter.

2. **Anonymous is not System.** In `Kernel::http_browser`, use a new `Principal::PublicTicket` for
   `signed_in = None`, `scope.user = None`, and no ability to call ordinary RPC. It may execute only
   the registered browser handler. All data access still goes through TwoDrive server-only ACL logic.

3. **Origin rules:** signed-in routes require an Origin exactly matching the configured TwoDB origin,
   a valid hub cookie and workspace membership. Reject absent Origin for cookie-auth mutations. Public
   GET/HEAD may omit Origin (downloads/links); public mutations remain forbidden. Reject API-key or
   device-key auth on `/api/b`. Apply per-IP and per-grant rate limits before reading a large body.

4. **Timeouts/cancellation:** keep streaming bodies, add per-connection idle and total transfer
   deadlines, bound concurrent transfers per workspace/mount, and drop reply/body streams on access
   revocation where policy requires. `x-accel-buffering: no` and proxy request buffering off are needed
   for uploads/downloads. `Cache-Control: no-store` and `Referrer-Policy: no-referrer` are mandatory on
   ticket issuance, errors, previews and public responses.

5. **Streaming S3:** extend `runtime::Storage` with bounded streaming methods, not `Vec<u8>`:

   ```rust,ignore
   fn get_stream<'a>(&'a self, key: &'a str, range: Option<ByteRange>)
       -> BoxFuture<'a, Result<Body, Error>>;
   fn put_stream<'a>(&'a self, key: &'a str, exact_size: u64, body: Body)
       -> BoxFuture<'a, Result<(), Error>>;
   ```

   Add ACL-checked `RawFiles::{read_stream,save_stream}` wrappers that verify the same row/FileId and
   reservation rules as existing `read/save`. The existing `RawFiles::read` 64 MiB cap must not be used
   for cross-backend copies or large previews. S3 ETags/multipart ETags are not content hashes.

The SDK capability list already contains `HttpBrowser` in the current worktree. If integrating against
an older root without it, request `HttpBrowser` + manifest name `http.browser`, `Offer::http_browser`,
`Registrar::http_browser`, `Kernel::http_browser`, and the `/api/b` route exactly as now present.

## 5. Fixed TwoDrive HTTP routes

Register one `r.http_browser(twodrive_http)` and dispatch only exact methods/paths. Never accept a
client-supplied host path, plugin URL, action string, redirect target, or arbitrary RPC method.

| Method | Path | Auth | Binding/action |
|---|---|---|---|
| GET/HEAD | `/mount/<ticket_id>/file` | signed-in ticket or public grant | `MountDownload`, indexed node + mount fingerprint; range bound |
| PUT | `/mount/<ticket_id>/upload` | signed-in only | `MountUpload`, exact parent + validated name + size |
| PUT | `/mount/<ticket_id>/replace` | signed-in only | `MountReplace`, exact node + expected fingerprint + size |
| GET/HEAD | `/archive/<ticket_id>` | signed-in or public grant | `ArchiveDownload`, exact owned archive id + size |

`ticket_id` is a random unguessable DB id, not a node id. The secret is in `browser_credential`, never
path/query. A public grant resolver first checks link cookie/hash/revocation/expiry and current live
subtree, then permits only a public-issued ticket with `ActorKind::PublicGrant`. It cannot upload,
replace, rename, delete, call RPC or enumerate sharing/member information.

Suggested server-only ticket table (use actual contract table macros when TwoDrive is implemented):

```sql
-- Fields are illustrative SQL names; generate/migrate through TwoDrive's schema hooks.
CREATE TABLE _twodrive_transfer_ticket (
  id TEXT PRIMARY KEY,
  hash BLOB NOT NULL UNIQUE,                 -- exactly 32 bytes, never raw secret
  workspace TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  node TEXT NOT NULL,                        -- opaque operation/node/destination id
  size INTEGER NOT NULL CHECK(size >= 0),
  range_start INTEGER,
  range_end INTEGER,
  expires_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('active','consumed','revoked')),
  operation_id TEXT,
  created_at INTEGER NOT NULL,
  consumed_at INTEGER,
  CHECK((range_start IS NULL) = (range_end IS NULL))
);
```

For upload/replace, atomically `UPDATE ... SET state='consumed',operation_id=? WHERE id=? AND
state='active' AND expires_at>?` after loading immutable claims and constant-time verifying the hash.
Only if one row changed may the handler consume body bytes. Download tickets may be multi-use until
expiry only if the product explicitly chooses that; their fingerprint/action/range binding still must
match every request. Revoke on mount disable, relevant ACL/public grant revocation, or operation cancel.

## 6. Download adapter: exact response behavior

```rust,ignore
// 1. Exact route/method and ticket lookup. Never use query-provided action/node/path.
// 2. Constant-time verify against TicketBinding constructed from persisted route/actor state.
// 3. Recheck mount active, live indexed node, actor/public ancestry and expected fingerprint.
// 4. Open regular file, then parse Range against the opened descriptor's size.
let read = mount.open_file(&relative)?;
let expected_fp = read.fingerprint();
if expected_fp != persisted_operation_fingerprint { return conflict_changed(); }
let read = match read.select(range_header) {
    Ok(read) => read,
    Err(RangeError::Invalid) => return reply(400),
    Err(RangeError::Unsatisfiable) => return reply_416(read_size),
};
let selection = read.selection();
let expected_bytes = ByteBinding::for_response(selection);
if verified.binding().bytes != expected_bytes { return reply(403); }

let status = if selection.is_partial() { 206 } else { 200 };
headers.insert("Accept-Ranges", "bytes");
headers.insert("Content-Length", &selection.len().to_string());
if let Some(value) = selection.content_range() { headers.insert("Content-Range", &value); }
headers.insert("Cache-Control", "no-store");
headers.insert("Referrer-Policy", "no-referrer");
headers.insert("X-Content-Type-Options", "nosniff");
```

For 416, set `Content-Range: bytes */<current_size>` and no body. HEAD performs all authorization,
file and range checks but returns headers without streaming. Content-Disposition must be a correctly
encoded attachment filename; preview MIME types are allowlisted by TwoDrive, with HTML/SVG/scripts and
unknown active content download-only. Do not reflect arbitrary request MIME into a preview response.

Bridge blocking reads with `spawn_blocking` and a bounded channel (recommended capacity 2–4 chunks):

```rust,ignore
let (tx, rx) = tokio::sync::mpsc::sync_channel::<Result<Bytes>>(2);
let worker = tokio::task::spawn_blocking(move || {
    read.stream(|chunk| tx.blocking_send(Ok(Bytes::copy_from_slice(chunk)))
        .map_err(|_| BodyClosed))
});
let body = ReceiverStream::new(rx).map(|r| r.map_err(to_sdk_error));
// Dropping rx makes blocking_send fail and the reader stop. No whole-file allocation.
```

If a read detects a change after HTTP bytes were committed, terminate the stream (no success trailer,
no padded bytes, no retry on the same connection). Do not concatenate old/new file bytes. The adapter
should metric/log only trace id and `changed`, not host path or ticket.

## 7. Upload/replace adapter

1. Exact route, method PUT, signed-in actor, consumed ticket and active operation lease. Recheck edit
   access and rw mount immediately before host operations. Content-Length, when present, must equal
   ticket size; chunked bodies are still limited by `PendingUpload::write`.
2. Construct destination from persisted parent node and validated name, not request path. For replace,
   load expected fingerprint from the durable operation; require the original explicit confirmation.
3. `begin_upload`, then consume `HttpRequest.body` chunk by chunk. Over-announced or under-announced
   data yields 400/413 by policy; disconnect drops and narrowly cleans the temp entry. Use bounded
   timeouts and cancellation. Never buffer the complete body.
4. `finish` flushes/fsyncs/publishes. `Conflict` -> 409 with old destination intact; `Changed` -> 409
   requiring fresh confirmation; `ReadOnly` -> 403; too large -> 413. Host internal errors -> 500 with
   no raw OS path/detail. A post-rename fsync/stat error is `uncertain`, not safe to retry.
5. Reconcile actual node/fingerprint in DB, then mark ticket/operation finished. If DB reconciliation
   fails after host publication, schedule scan and report uncertainty. Do not create a second file.

## 8. Root dependency request

When other manifest work settles, request exactly:

```toml
# [workspace.dependencies]
twodb-mounts = { path = "crates/twodb-mounts" }
libc = "0.2"                 # optional centralization; crate currently uses direct libc = "0.2"

# plugins/twodrive/server/Cargo.toml
twodb-mounts.workspace = true
```

`getrandom`, `sha2`, `subtle`, and dev-only `tempfile` already exist in the root workspace. No async
runtime, HTTP, serde, database, base64, or filesystem-watcher dependency is added here. Base64url
encoding and DB serialization stay in the adapter. Run `cargo update -p twodb-mounts` only after adding
it to the real workspace and review the lockfile separately; this pass did not do so.

## 9. Security checks before accepting phase 0

- Run this crate's tests on local disk and the target NAS-like filesystem. Verify `renameat2` support,
  `fsync` behavior, timestamp granularity, hard-link policy and offline root behavior. If unsupported,
  fail mount registration; do not silently downgrade no-clobber to check-then-rename.
- Deterministically pause immediately before rename/unlink and externally replace source/destination;
  assert conflict/uncertain reconciliation. Existing tests cover static and several live external
  changes, but fault injection around every syscall remains a framework integration responsibility.
- Test interrupted body, proxy buffering, cancellation, disk full, exact Content-Length mismatch,
  zero/one/over-limit chunks, post-rename DB failure, process restart, lease cleanup and NAS offline.
- Test public token exchange/logout, cookie path/name scope, constant-time digest verification,
  boundary `now == expires_at`, revoked/consumed races, cross-workspace ids, cross-action/range/size
  substitution, and ensure logs/traces contain no raw secret/query credential.
- Full scan errors retain last-good metadata and never mark unseen rows deleted. Symlinks/special
  entries generate private warnings, not public sibling/path disclosure. Deeper-than-limit entries
  make destructive scans fail; they must never be silently omitted from permanent-delete accounting.
- Use at most 32 depth, measured generation entry/directory budgets, bounded transfer concurrency,
  body idle/total deadlines and rate limits. Inode numbers are not stable ids and may be reused.

## 10. Verification in this pass

The actual root workspace currently has unrelated in-progress manifest errors (`publish-api` missing
from root dependencies), so an in-place `cargo test --locked` cannot load the workspace. Tests were
run from a temporary isolated workspace copy using the same dependency versions and a separate target:

```text
cargo test --offline with RUSTFLAGS="-Dwarnings": 6 unit + 14 mount integration + 2 ticket integration = 22 passed
```

No root files were changed. `cargo clippy` and `rustfmt` are not installed in this toolchain, so those
checks could not be run. Compile produced no warnings on the final passing test run. Full workspace
integration, real HTTP wiring, fault injection and NAS measurements remain follow-up gates.
