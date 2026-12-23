# TwoDrive plugin

Drive/file explorer over Console-managed S3 object storage or local paths for the TwoDB v3 console. Port of
`apps/twodrive` (reference-only now).

## What it does

- **Backends**: choose Console-managed S3 or a local filesystem path. S3 requests the plugin's workspace-scoped
  object storage from Console, so no bucket, endpoint or credentials are entered or stored by TwoDrive. Local
  paths retain their explicit configuration. Backends are tested before saving.
- **Virtual storages**: soft "buckets" carved out of a backend (a prefix). Each is its own sidebar entry and
  browsable like a drive.
- **Explorer**: upload/download, mkdir, rename, move, copy, search, recent, list/grid views, image thumbnails.
- **Trash**: soft delete with restore, purge, empty-trash.
- **Share links**: revocable, optionally expiring download links for files (machine links — see below).
- **App files**: other plugins/apps get a dedicated `<appId>/` folder inside the workspace's **default virtual
  storage** (or a per-app override). No default + no override → `no_default_storage`.
- **S3-compatible surface**: per-virtual-storage access keys with **simplified auth**
  (`x-amz-access-key-id` + `x-amz-secret`, or `Authorization: AWS id:secret`) — NOT SigV4.

## S3 provisioning and legacy backends

New S3 backends use `PluginClient.storage`, like Decode, Publish and other plugins. Console owns the S3 bucket and
credentials and scopes requests to `workspace/<workspaceId>/plugin/twodrive/`; TwoDrive adds `backends/<backendId>/`
to keep multiple S3 backends isolated. The manifest declares `resources.objectStorage: true` and the
`storage.read`, `storage.write` and `storage.delete` capabilities.

Existing manually configured S3 backends continue to use their original bucket and host-encrypted credentials, so
upgrading does not redirect or move files. Renaming or enabling one does not migrate it. An explicit
`backends.update` with `config: {provider: "console"}` switches future reads and writes to Console-managed storage;
it does **not** copy objects from the old bucket. The legacy path can be removed once existing backends have been
migrated deliberately.

## Surfaces

| Surface         | Where                                                                         | Auth                                          |
| --------------- | ----------------------------------------------------------------------------- | --------------------------------------------- |
| UI              | `/twodrive` in the console → `context.call` RPCs (`plugin.json` `rpc`)        | console session                               |
| Files in the UI | base64 inside `entries.upload` / `entries.download` (≤ 32 MB)                 | console session                               |
| S3 surface      | `GET/PUT/DELETE /apps/twodrive/s3/<storageId>/<key>` (GET with no key = list) | API key **and** access key                    |
| App-file API    | `PUT/GET /apps/twodrive/app/objects/<path>` with `x-twodb-app: <appId>`       | API key                                       |
| Share links     | `GET /apps/twodrive/shares/<token>`                                           | API key                                       |
| App files (RPC) | `appFiles.*` with `appId` in the payload                                      | console session / API key via `plugin.invoke` |

Every `http` route goes through the console's **API-key gateway** (`Authorization: Bearer twodb_sk_…`). The
gateway never accepts browser cookies, which is why the UI carries file bytes over RPC and why share links
are machine links rather than public web links.

## Layout

- `src/server/domain.ts` — wire DTOs + Effect `Schema` inputs
- `src/server/migrations.ts` — 6 tables: backend, virtual_storage, entry (source of truth), app_override,
  access_key, share_link
- `src/server/storage/` — Effect storage drivers (Console object storage via `PluginClient.storage`, local FS),
  config validation, driver cache, plus compatibility for legacy external-S3 configurations
- `src/server/store.ts` — entry tracking + all file operations
- `src/server/repository.ts` — SQL for every table
- `src/server/handlers.ts` — the 36 RPC methods
- `src/server/http.ts` — raw binary HTTP handlers (S3 surface, app-file API, share downloads)
- `src/ui/` — sidebar tree, files scene, trash, settings (backends, default storage, app overrides, access keys)

## Dev

```sh
pnpm --filter @twodb/plugin-twodrive build          # dist/server.js + dist/ui.js + dist/ui.css
pnpm --filter @twodb/plugin-twodrive dev            # watch
pnpm run local:v3-stack                             # console with twodrive preinstalled
```

## Known gaps / next

- The S3 surface is simplified-auth only (no SigV4, no multipart) — real S3 clients (aws cli, rclone) can't
  use it yet.
- No cookie-authed binary route for plugin UIs yet: downloads/previews are base64 over RPC (≤ 32 MB).
- Folder downloads don't zip; share links are file-only.
- No quotas (usage display only), no background rescan of backends — the entry table is the sole source of truth.
