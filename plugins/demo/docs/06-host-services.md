# Host services: storage, preferences, notifications, and bridge

All examples run inside an Effect handler with `CurrentInvocation` available. Obtain the service with:

```ts
const host = yield * PluginClient;
```

Host calls are Effects with typed `HostError` failures. They are not direct S3, SQLite, or console-auth clients.

## Host-mediated object storage

### Operations and capabilities

| SDK call                                                   | Required declared capability | Current behavior                                                                    |
| ---------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------- |
| `host.storage.put(key, bytes, contentType?)`               | `storage.write`              | Base64 RPC upload, S3 `PutObject`, returns logical-key metadata.                    |
| `host.storage.get(key)`                                    | `storage.read`               | Reads full S3 body, base64 RPC response, returns metadata + `Uint8Array`.           |
| `host.storage.list(prefix?)`                               | `storage.read`               | Up to 1000 keys in one call; no SDK pagination arguments.                           |
| `host.storage.delete(key)`                                 | `storage.delete`             | S3 delete; SDK maps result to `void`.                                               |
| `host.storage.presignPut(key, expectedSize, contentType?)` | `storage.write`              | Returns a presigned S3 PUT operation, currently with a 300-second requested expiry. |
| `host.storage.presignGet(key)`                             | `storage.share`              | Returns a presigned S3 GET operation, currently with a 300-second requested expiry. |

Keys must be safe relative paths: non-empty, at most 1024 characters, no NUL, no leading slash/backslash, no empty path components, and no `.` or `..` components. Backslashes are normalized to `/` before component checks. Use logical keys such as `notes/<uuid>/content.txt`, never a bucket name or host-provided workspace prefix.

**Current caller binding:** Public invocations begin with a host/null caller, but the console bridge verifies the socket token/proof and reissues the invocation with the installed socket owner's plugin ID before calling storage. This produces the intended `workspace/<workspace>/plugin/<plugin>/` prefix on the normal host-service path. Real bridge integration covers caller/target denials and proof tampering. This is not a substitute for process isolation or Space authorization.

Workspace scoping does not imply Space scoping. A plugin must authorize the record owning an object before every get/delete/list/share operation. Object keys are capabilities only in the practical sense that a presigned URL grants temporary access; they are not a substitute for record-level authorization.

### Buffered put/get

```ts
const metadata = yield * host.storage.put(`notes/${noteId}/content.txt`, new TextEncoder().encode(text), "text/plain");

const result = yield * host.storage.get(`notes/${noteId}/content.txt`);
const textAgain = new TextDecoder().decode(result.content);
```

**Limitations:** put/get buffer entire bodies in memory and encode them as base64 in NDJSON RPC. The socket adapter defaults to a 16 MiB request-body limit and Fastify also has a 16 MiB body limit. Base64 increases transfer size. This is suitable only for small objects. Use `putStream` for bounded multipart uploads and `getStream` for scope-bound streaming downloads; these are implemented separately from buffered RPC. Resumable client-side retry orchestration remains application policy.

`list()` currently fixes `cursor: null` and `limit: 1000`. The service returns `nextCursor: null` and does not pass an S3 continuation token. Do not assume it enumerates more than the first page. Metadata for list results can have default `application/octet-stream`/zero-like values depending on what S3 `ListObjectsV2` returns; do not treat list metadata as a substitute for HEAD.

### Presigned PUT

```ts
const operation = yield * host.storage.presignPut(`notes/${noteId}/upload.bin`, expectedSize, "application/octet-stream");

// Return this only to an authorized client of the current workspace/Space.
return {
  method: operation.method, // "PUT"
  url: operation.url,
  headers: operation.headers, // currently { "content-type": contentType }
  expiresAt: operation.expiresAt,
  key: operation.key,
};
```

The client then performs an HTTP PUT directly to the returned S3 URL, including exactly the returned/signing-required headers. Configure S3 CORS for browser-originated PUT/GET and expose any ETag/header your UI needs. CORS is not configured by plugin protocol code.

Current semantics and TODOs:

- SDK expiry is fixed at 300 seconds; host clamps protocol expiry to 15–900 seconds. Do not expose long-lived download URLs.
- The signed `PutObjectCommand` includes `ContentType`; the SDK returns the `content-type` header. Clients must send the same value.
- **`expectedSize` is not enforced.** The host registry discards it before calling storage, and the S3 command has no content-length condition. Validate actual size after upload (for example via a verification/finalize method) and add enforced length/checksum policy before accepting untrusted uploads.
- Presigning does not prove that an object exists, upload completed, content is safe, or the database record was committed. Add explicit finalize/verify state, size/MIME checks, malware policy as appropriate, and orphan cleanup.
- A client can hold and reuse the URL until expiry. Avoid placing secrets in keys/URLs/logs and use unpredictable server-generated keys.
- The plugin does not receive S3 credentials, but whoever receives a presigned URL receives temporary object access. Never broadcast one user's URL to workspace members without equivalent authorization.

### Presigned GET

```ts
// First load and authorize the note using workspace AND active Space filter.
const operation = yield * host.storage.presignGet(note.attachmentKey);
return operation; // { method: "GET", url, expiresAt, key, headers: {} }
```

The demo exposes `notes.attachmentLink` as the narrow example. Its lookup checks workspace + attachment key and applies the active Space filter. Presigning GET requires `storage.share`, not merely `storage.read`.

Presigned operations avoid moving the object body through plugin RPC for the actual S3 request, but this guide does **not** claim an end-to-end streamed, production-tested large-file implementation. Browser CORS, expiry, enforcement, lifecycle cleanup, error handling, and throughput all need integration testing.

## Space validation

`host.spaces.validate(spaceId)` checks that a Space exists in the signed invocation workspace and is allowed by its active Space filter. It returns `false` for system actors, out-of-workspace Spaces, and out-of-filter Spaces. It requires the `spaces.validate` capability in declared mode. Use it before creating/updating a row from a payload `spaceId`; initial HTTP membership checks validate the invocation filter, not arbitrary IDs inside domain payloads. The host owns console SQLite access; the plugin database role must not query console tables.

The narrow capability answers membership/existence only. It does not provide role authorization or make an arbitrary domain mutation safe. Continue to apply workspace and Space filters in plugin SQL and enforce domain policy.

## Shared vs user preferences

```ts
const shared = yield * host.preferences.get("workspace", "appearance.accent");

const savedShared = yield * host.preferences.set("workspace", "appearance.accent", { name: "green" }, shared?.revision ?? null);

const personal = yield * host.preferences.set("user", "demo.lastspace", spaceId);
```

| Scope       | Current identity                             | Intended use                                                                                     |
| ----------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `workspace` | `(scope, workspaceId, user_id IS NULL, key)` | Small shared settings visible to any permitted plugin in the same workspace. Not Space-specific. |
| `user`      | `(scope, workspaceId, actor.userId, key)`    | Small per-user settings within the current workspace. Requires a non-null actor user.            |

These are **shared preference keys**, not private per-plugin configuration. The primary key does not include plugin ID. Another plugin with preference capabilities can read or overwrite the same key, and `writerPluginId` records the last writer. Namespace keys with your plugin ID and document any cross-plugin key as a public contract. For private/larger/relational state, use your plugin-owned database instead.

Rules and behavior:

- Keys match `^[a-z][a-z0-9_.-]{0,127}$` (maximum 128 characters).
- `JSON.stringify(value).length` must be at most 32 KiB. This is a UTF-16 string-length check, not a strict byte-size check. Undefined/non-JSON values can fail unpredictably; use well-defined JSON-compatible values and validate them yourself.
- Values are not schema-validated by the host. Decode on read and handle missing/old/corrupt shapes.
- Reads return `null` when absent; otherwise `{ key, value, revision, writerPluginId, updatedAt }`.
- `expectedRevision` omitted in the SDK means `null`, which skips compare-and-swap. Pass a revision to protect against lost updates. Current expected revision for a missing record is `0`.
- On success revision increments from the previous value or `0`. A conflict yields `HostError.code = "preference_revision_conflict"`; re-read, merge deliberately, and retry rather than blindly overwriting.
- The SDK defaults `expectedRevision` to `null`; therefore ordinary writes are last-writer-wins unless you explicitly pass a revision.
- User preferences are user+workspace scoped, not global across all of a user's workspaces and not Space scoped.
- `writerPluginId` uses `invocation.caller.pluginId!`; host-service middleware reconstructs this from the installed plugin owning the authenticated socket. Keep direct-path attribution tests and handle any future host/system writer explicitly rather than relying on a non-null assertion. The bridge preserves the original user/workspace/Space actor; it does not mint a system/system replacement.

Required permissions: `preferences.read` for get and `preferences.write` for set. There is no preference deletion or event/change feed in protocol v1.

## Notifications

```ts
const result =
  yield *
  host.notify({
    userId: invocation.actor.userId!, // check for null first in real code
    title: "Note created",
    body: note.title,
    kind: "acme_notes.note.created",
    deepLink: `/acme-notes?note=${note.id}`,
  });
```

SDK defaults are `kind: "info"` and `deepLink: ""`; supply a stable namespaced kind when clients need to interpret it. Constraints from `NotificationInput`:

| Field      | Constraint                                                   |
| ---------- | ------------------------------------------------------------ |
| `userId`   | Required; recipient must be a member of the caller workspace |
| `kind`     | At most 100 characters                                       |
| `title`    | 1–200 characters                                             |
| `body`     | At most 5000 characters (may be empty)                       |
| `deepLink` | Optional SDK input; defaults to empty string                 |

Requires `notifications.send`. The console validates recipient workspace membership and persists a notification associated with user, workspace, source plugin, kind, content, deep link, and timestamps. The plugin receives `{ id }`.

Console endpoints list the authenticated user's latest 100 notifications and mark a user's own notification read. These are persistent in-app console notifications. **Do not infer web push, native push, WebSocket realtime delivery, delivery guarantees, rate limits, preference-based muting, or a complete PWA from this API.** Notification `publishes` in the manifest is unrelated to this direct host method. Deep links are strings stored by the host; plugins should generate safe relative console routes, and the shell should validate them rather than treating arbitrary URLs as trusted navigation.

Notifications can disclose user content. Send only necessary text, avoid secrets, check actor/recipient policy, and avoid duplicate notifications on retried mutations.

## Cross-plugin bridge: contract and security warning

SDK shape:

```ts
const value = yield * host.bridge(targetPluginId, method, payload);
```

The bridge derives a signed invocation for the target from the authenticated source and original actor. It preserves user/workspace/Space filter, invocation ID, and trace ID; sets the target plugin ID and `bridge:<method>` capability; and executes the target Effect before returning a domain value. Caller `bridge.invoke` and target `bridge.receive` are resolved from installed/approved permissions, including the effective trust stored by the console.

The integration fixture proves successful process-to-process invocation, both permission denials, and rejection when a compromised source modifies the signed workspace before forwarding it. This is a useful narrow bridge, not a general delegated authorization system:

- Manifest `delegations` targets/capabilities/workspaces and `onBehalfOfUser` are not enforced as an allowlist.
- Invocation `capabilities` is attached but not used for per-method authorization; targets must validate method input and enforce their own domain policy.
- No bridge-specific rate limiting, cycle detection, dedicated audit record, or policy for arbitrary delegation chains is implemented.
- A plugin may forward a proof to an unintended host service within its manifest capability set; the host verifies the proof and authenticated caller, not an end-to-end trusted plugin execution chain.

Keep `delegations` empty until that policy is implemented. Do not use a target as an oracle for objects/rows outside the caller's authorization; enforce tenancy in both source and target. `traceId` is correlation metadata, not proof of authorization.
