# Browser API

The Rust contract in `contracts/twodrive-api` is the source of truth. `src/api/twodrive.ts` is generated from it; do not add browser-only DTOs or methods there by hand. Local ID/sort aliases in `domain.ts` derive from generated types. The UI uses the typed workspace `Host`, never a second REST/RPC proxy.

## Signed-in operations

The generated contract includes drives, browsing/search/recents/stars, normalized folder operations, trash/restore/deletion, member shares and public-link metadata, idempotent upload batches, file tickets, move/copy operations, archives, usage, drive recovery and mount administration.

- Replacement requires both `replace_node_id` and `confirm_replace` for the exact node.
- `nodes.list` accepts exactly one of `drive_id` or `parent_id`.
- File bytes never pass through JSON-RPC. Signed-in browser streams use `/api/b/twodrive/file/...` and narrow, short-lived tickets.
- Mount uploads use `/api/b/twodrive/mount-upload/...`; host paths are never part of a browser request or response.
- Durable operations and archives expose actual progress and terminal errors. A cancelled or failed operation never reports success.
- Cross-backend moves copy first. Source cleanup follows only after copying succeeds; storage sources use ordinary trash while mounted sources require permanent host deletion.

## Fixed public HTTP API

The standalone viewer does not call workspace RPC. `/twodrive/public/:linkId#w=...&l=...&k=...` keeps the bearer in the fragment, then exchanges it at `POST /api/b/twodrive/public/session` for a path-scoped HttpOnly SameSite cookie. The fragment is removed before loading data. Production HTTPS uses a Secure `__Host-` cookie at the server edge.

Only these operations exist below `/api/b/twodrive/public`:

| Operation | Purpose |
|---|---|
| `POST /session` | Validate workspace/link/secret and establish the scoped cookie |
| `GET /browse?node=...&cursor=...` | Read the shared root or a live descendant folder |
| `GET /preview/:nodeId` | Inline safe media/text with single-range support |
| `GET /download/:nodeId` | Attachment download |
| `POST /archive` | Build a bounded ZIP for a node in the live grant |
| `GET /archive?id=...` | Read progress for an archive owned by this link |
| `GET /archive/:archiveId/download` | Download a ready, unexpired archive owned by this link |

Every operation revalidates the hashed token, expiry, revocation, drive state and current subtree. Mounted reads additionally require an active mount and a no-follow regular-file descriptor with the indexed fingerprint. Archive jobs contain only opaque archive IDs, never bearer secrets. There is no anonymous arbitrary RPC, plugin-path proxy, member list, star, recent or mutation operation.

## Transfer recovery

Durable upload batches survive page refresh as server metadata. Browser file handles and unuploaded bytes do not; the UI asks the user to reselect unfinished files and never claims byte-level resume. `twodrive.batch.list` supplies the recorded batches after refresh.
