# Keeper Flutter ↔ native client contract

This is the app's side of the boundary only. The production implementation belongs in `plugins/keeper/client` and the shared `twodb-client`; no schema or second sync protocol is introduced here.

## Envelope

Android JNI and macOS C calls exchange UTF-8 JSON strings. MethodChannel payload arguments are maps; `open` returns a map. Other `keeper_call` responses use:

```json
{"ok":true,"value":null}
```

or:

```json
{
  "ok":false,
  "error":{
    "code":"server.unreachable",
    "message":"Safe user-facing message; no private URL/token",
    "retriable":true,
    "offline":true
  }
}
```

`401 key.revoked`/`key.invalid`, Keeper `403`/authorization denials, network errors, and `contract.incompatible` must retain their distinct native codes. Timeouts must not become sign-out or deletion. A successful write response means the native encrypted transaction/outbox accepted the operation, not that metadata, Chrome, or the hub completed.

## Host ABI

Android loads `libkeeper_client.so` and calls JNI exports declared in `NativeRust.kt`.

macOS loads `libkeeper_client.dylib` from `Contents/Frameworks` and resolves:

```c
char *keeper_new_service(void);
char *keeper_open_macos(const char *service, const char *args_json);
char *keeper_call(const char *service, const char *method, const char *args_json);
char *keeper_close_service(const char *service);
void keeper_free_string(char *value);
```

Android uses the same operations with `openAndroid`. Every returned string is freed by the matching native allocator. Work runs off the UI thread. Native calls that cannot be cancelled must retain their own work safely while Flutter stops waiting.

`open` arguments:

```json
{
  "folder":"/app-private/path/rust",
  "appLink":"keeper://signed-in",
  "contractVersion":"keeper.v1"
}
```

The native open response is a `SyncSummary` directly (not another `value` wrapper on Android's `openAndroid` result beyond the normal envelope). `contractVersion` mismatch returns `contract.incompatible`; unsent rows remain untouched.

## Operations and payload shapes

All models use the Dart field names in `lib/models.dart`. `snapshot` returns:

```text
summary, boards, sections, pins, folders, bookmarks, profiles, pending
```

Pin snapshots include `createdAt`, and never `position` or the retired synced `place` column. Boards and search ties use newest `createdAt` first. Snapshots must include only the current user's private library and visible boards, with archived/deleted rows included for the corresponding UI views. Native watch/change notifications cause another bounded snapshot/search request. Search is `searchLocal(query,page,scope,boardId?,folderId?,tag?)`, maximum 50 results/page.

| Dart method | Native operation / notable payload |
|---|---|
| `createBoard` | `createBoard(name,description,color,ownerMembership:true)`; Rust creates board + first owner in one transaction and returns stable id |
| `saveBoard` | `saveBoard(id,changedFields)` |
| `changeMembers` | `changeMembers(boardId,add,remove)`; owner removal refused |
| `transferOwnership` | `transferOwnership(boardId,memberId)`; online/atomic/current member required |
| `archiveBoard` | `archiveBoard(id,archived)` |
| `createSection` | `createSection(boardId,name)` |
| `createPin` / `createBookmark` | Quick Add fields (`id?,url,title,note,tags,destination,folderId?,boardId?,sectionId?`); stable draft id reused idempotently |
| `savePin` / `saveBookmark` | `savePin/saveBookmark(id,changedFields)`; only changed user fields, never fetched projections |
| Section change | `movePinWithinBoard(boardId,pinId,sectionId)`; preserves `createdAt`, no position/order argument |
| `moveOrCopyPin` | `moveOrCopyPin(sourceKey:[boardId,pinId],destinationBoard,sectionId,move)` |
| `archivePin` | `archivePin(key:[boardId,pinId],archived)` |
| `createFolder` / `moveFolder` | `createFolder(name,parentId)` / `moveFolder(id,newParent)` |
| `moveBookmark` | `moveBookmark(id,folderId,place:{position})` |
| `archiveBookmark` / `archiveFolderSubtree` | Same operation names; folder operation includes descendants atomically |
| `deleteBookmark` / `deletePin` | Tombstone with previous location for Deleted recovery |
| `restoreDeleted` | `restoreDeleted(kind,id,destinationId?)`; validates original or explicit destination, no URL dedupe |
| `syncNow` | Ordinary shared db-sync; returns current `SyncSummary` |
| `retryPending` / `discardPending` | Stable pending id; discard affects only unsent intent/draft supported by shared client |
| `pairBrowser` / `retryBrowser` / `revokeBrowser` | Browser-profile native methods, not an app-side browser sync engine |
| `requestOnlineRefresh` | `requestOnlineRefresh(target)`; independent metadata state |
| `clearAssetCache` | Evicts remote asset bytes only, never text/unsent content |
| `saveIntake` | `saveIntakeDraft(url,title,note,destination,stableId?)`; encrypted server+user+workspace-bound or explicitly unpaired draft; returns draft id |
| `close` | Stop watches and close native workspace safely |

Pending records expose `id,title,kind,createdAt,attempts,error?,workspaceBound`. `localPending` is durable native encrypted row/outbox state. `synced`, `metadata pending/failed`, `refused`, and `conflict` are independent states.

## Still needed from native implementation

- Real contract/generated models, Keeper access checks, board membership and owner proofs.
- Full offline replica/watch/search and typed changed-field transactions using `twodb-client`.
- Encrypted Share drafts and cold/offline acknowledgement; draft recovery and stable-id retry.
- Browser profile diagnostics and conflict-choice operations; the current UI deliberately does not implement reconciliation.
- Metadata/assets/cache integration and authenticated external asset handling.
- Real macOS dylib packaging, signing, shortcut/deep-link acceptance on `ace.local`, and Android ABI builds.
