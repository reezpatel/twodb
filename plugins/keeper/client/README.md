# Keeper client

Production Rust client for Keeper's private bookmarks, folders, tags, boards, sections and pins.
It has two deliberately explicit APIs:

* **`Keeper` / `settings`**: the asynchronous native application facade over a real
  `twodb_client::Workspace`. Local reads and checked writes use the encrypted TwoDB workspace;
  `Workspace::sync_now` performs real sync. Online-only operations call the hub. Open the client
  with `keeper_client::settings` so every Keeper table is registered.
* **`Repository` / `Bridge`**: a synchronous portable SQLite repository and stable JSON C ABI.
  It is durable and workspace/user isolated, supports offline CRUD, query, archive/restore and
  change sections and bookmark order through the same `keeper-core` rules as the hub. Pins are sorted by immutable creation time; no pin reorder API exists. **It does not contain a network
  transport.** `Repository::sync` and bridge `sync` return `keeper.sync_unsupported`; server-only
  methods do the same. There is no demo-data fallback.

## Synchronous repository

```rust,no_run
use keeper_client::{Repository, SessionBinding};
use keeper_client::api::{AddBookmark, Data};
use keeper_client::core::mutations;
use twodb_contract::Id;

# fn example() -> twodb_contract::Result<()> {
let workspace = Id::derived("example", "workspace");
let user = Id::derived("example", "user");
let session = SessionBinding::new(workspace, user, "caller-held authenticated credential")?;
let store = Repository::open("app-data/keeper/workspace.sqlite3", session)?;
let id = Id::new();
store.write(|tx| mutations::add_bookmark(tx, AddBookmark {
    id, folder: None, url: "https://example.com".into(), title: "Example".into(),
    note: String::new(), tags: vec!["read".into()],
}))?;
let snapshot = store.read(|rows| mutations::data(rows, Data {}))?;
assert_eq!(snapshot.bookmarks.len(), 1);
# Ok(()) }
```

`SessionBinding` immediately reduces the credential to a domain-separated SHA-256 verifier bound to
workspace and user. The raw credential remains caller-owned and is never persisted or returned.
Reopening with a different credential for the same workspace/user returns `keeper.unauthenticated`.
The repository stores no bearer token and cannot refresh a session.

SQLite uses WAL, `synchronous=FULL`, foreign keys and a five-second busy timeout. Each mutation is
one transaction and appends to the durable local outbox. On Unix, app-created directories/files are
restricted to owner access. The portable store is **not encrypted at rest**; use the `twodb-client`
facade when the platform requires the standard encrypted TwoDB database. The caller should also
exclude app-private databases from cloud backups as appropriate.

## Stable C ABI (version 1)

The crate builds `rlib`, `cdylib` and `staticlib` and exports:

```c
uint32_t keeper_client_abi_version(void);
void *keeper_client_service_new(void);
void keeper_client_service_close(void *service);
char *keeper_client_call(const void *service, const char *method, const char *request_json);
void keeper_client_free(char *response);
```

All strings are NUL-terminated UTF-8. Every non-null response from `keeper_client_call` must be
freed exactly once with `keeper_client_free`. Close a service only after its calls have finished.
Panics are caught at the FFI boundary. Null/invalid arguments produce a JSON error, not a crash.

### Open and close

```json
{
  "root": "/app/private/files",
  "workspace": "01...",
  "user": "01...",
  "credential": "authenticated session credential",
  "workspaceMembers": ["01...", "01..."]
}
```

`open` returns `{"ok":true,"value":{"handle":"1","workspace":"...","user":"..."}}`.
`path` may instead supply the exact app-owned database filename. Do not pass credentials in any
later request. `close` takes `{"handle":"1"}`. Handles are process-local and workspace-scoped.

### Calls

All later calls use `{"handle":"1","params":{...}}`. Supported local method names are:

* `keeper.start`, `keeper.data`, `keeper.bookmarks`, `keeper.search`
* `keeper.board.create`, `keeper.board.save`, `keeper.board.members`
* `keeper.pin.add`, `keeper.pin.to_board`, `keeper.bookmark.add`
* `keeper.preference.save`, and every `keeper.edit` operation

`status` returns workspace, user, pending outbox count and `sync:"unsupported"`. `sync` returns a
typed unsupported error. Ownership transfer, privacy changes, remote metadata, assets, import/export
and browser-pairing operations require the online `Keeper` facade and return unsupported here.

### Response envelope

Success: `{"ok":true,"value":...}`. Failure:

```json
{
  "ok": false,
  "error": {
    "code": "keeper.invalid",
    "message": "A folder cannot contain itself.",
    "retriable": false,
    "offline": false
  }
}
```

Stable codes distinguish invalid input, not-found/private rows, archived boards, cycles,
unauthenticated handles, unsupported sync and closed handles. Platform code should branch on
`code`, not the human-readable message.
