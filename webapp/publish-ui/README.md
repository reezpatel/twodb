# @twodb/publish-ui

Publish management UI inside the hub. It contains every screen, the typed Publish RPC facade, local folder/ZIP processing, and a stateful development mock. It does not contain a CLI or server-side ZIP endpoint.

## Integration

`PublishHub` is the hub content component. It creates an app-kit web host, loads every space in the current workspace, and provides the hub base to `Publish`. `createPublishClient(host)` is the only API surface screens use. `Publish` also accepts an explicit host and spaces for isolated tests.

The mock is explicitly exported for development/tests:

```ts
import { createMockHost } from "@twodb/publish-ui/mock";
const host = createMockHost(workspaceId, selectedSpaces);
```

It is memory-only and never persists source files, manifests, signed links, or credentials.

## Screens and routes

The hub route is `/w/:workspace/publish`; these relative routes follow that base. The legacy `/publish` entry preserves the same suffix and explicit space scope:

| Route | Screen |
|---|---|
| `/publish` | Sites grouped by selected spaces, totals, URL search/filter/sort, responsive rows/cards, create in exactly one space |
| `/publish/sites/:site?space=:space` | Dashboard: live target, current operations, attention, recent releases/channels, usage summary |
| `/publish/sites/:site/deploy?space=:space` | Folder/ZIP selection, local hashing/review, recovery, upload/finalize/prepare/promote state machine |
| `/publish/sites/:site/releases?space=:space&status=ready` | Filterable immutable release history |
| `/publish/sites/:site/releases/:release?space=:space` | Manifest/config/source/preparation/channel details, download, promote/rollback/retry |
| `/publish/sites/:site/channels?space=:space` | Permanent Live and required-expiry public previews |
| `/publish/sites/:site/config?space=:space` | Ordered structured draft editor, read-only live config, validate/save/apply |
| `/publish/sites/:site/domains?space=:space` | Built-in address and owner-only DNS/ACME wizard |
| `/publish/sites/:site/usage?space=:space` | Storage and aggregate analytics with UTC chart/table alternatives |
| `/publish/sites/:site/settings?space=:space` | Identity, owner move/disable/delete/cleanup recovery |

Opaque site IDs intentionally require `?space=`. A bare or out-of-selection link displays selection guidance and does **not** issue an unscoped request. Search/filter state uses URL parameters. Signed storage links, DNS proof values, API keys and source contents never enter routes or browser persistence.

## Deploy behavior

- Directory input and ZIP input share `prepareDeployment`; every actual file byte is SHA-256 hashed with `crypto.subtle`.
- Paths use `/`, NFC, and canonical validation. Unsafe/duplicate paths, empty inputs, and configured count/size overages fail before `deploy.start`.
- ZIP extraction runs in `zip.worker.ts` when Workers exist. The same `fflate` central-directory extractor is used in non-browser tests. Stored/deflated entries, file type, declared and actual expansion limits are checked; the clean archive then enters the ordinary manifest pipeline.
- Small manifests use `deploy.start(files)`. Larger manifests use deterministic manifest/chunk hashes, `put_chunk`, and `close_manifest` (500 files per chunk).
- Only server-returned missing objects are uploaded with `host.sendFile`, followed by `upload.finish` using the exact attempt. Finalize and promotion use stable operation keys for safe retries.
- Local/upload cancellation aborts a collecting session when possible. After finalization, the control is **Stop watching**, not undo.
- Recovery requires reselecting identical input. Full server file specs (including already-ready files) are compared by path/hash/size before upload resumes.

## DTO/API assumptions for `contracts/publish-api`

The typed facade and its raw-server adapter are the contract boundary for the screens. Important envelope decisions to preserve or deliberately migrate together:

1. IDs and timestamps are strings and epoch milliseconds. All single-site params flatten `SiteRef` to `{ site, space }`; the host also scopes the RPC to that one space. `move_space` uses both source and target spaces.
2. `sites.list` returns `Page<SiteListItem>`; `sites.get/create` return `SiteDetails`. `SiteListItem` has current live/last release projections, host list, storage/egress, failure/domain health and revisions, but no full release/channel/domain arrays.
3. `deploy.start/get/put_chunk/close_manifest/upload.finish/abort` return `DeploySessionDetails { session, missing, files }`. `missing` entries contain `{ path, sha256, size, attempt, expires_at, upload: { url, headers } }`. `files` includes full `FileSpec` plus readiness/attempt/error for exact resume matching.
4. Chunk requests use `{ session, index, sha256, files }`; large-start metadata is `manifest: { hash, file_count, original_bytes, chunk_count }`.
5. `deploy.finalize`, `releases.get`, `releases.retry_prepare`, and `config.apply` return `ReleaseDetails { release, files: Page<ReleaseFile>, channels, live, prepare_progress }`.
6. `releases.manifest` returns `{ release, manifest_hash, files, download_url }`; `download_url: null` means render/download the bounded canonical document locally.
7. Channel list returns an array (not a page). `ChannelInfo` includes URL, release number, revisions, expiry/grace, and safe current actor attribution. Promotion/rollback returns `PromotionResult`.
8. Config DTO is `ReleaseConfig { redirects, rewrites, headers, clean_urls, trailing_slash, spa_fallback, not_found }`. Ordered rules carry client presentation `id` strings. `ConfigDetails` includes draft/live config, live release/channel, config revision and validation. Validation issues are `{ path, code, message, severity }`.
9. Domain verification instructions are installation-provided `txt_name`, `txt_value`, optional CNAME and A/AAAA arrays plus independent ownership/route booleans. No private ACME material exists in DTOs.
10. Usage/analytics return bounded aggregate series only. Analytics totals contain requests, response bytes, 2xx/3xx/4xx/5xx and cache hits, never raw visitor/request records.
11. `settings.get` exposes effective limits used by local preflight. `settings.update` and suspend/unsuspend are wrapped for super-admin clients but not exposed in ordinary site settings.
12. `releases.delete` uses `expected_created_at` and `expected_manifest_hash` as the immutable expected-metadata check.

If generated contract names differ, update `types.ts`/`api/client.ts` and the mock together. Screens should not scatter compatibility conversions.

## Checks

```sh
pnpm --dir webapp/publish-ui check
pnpm --dir webapp/publish-ui test
```

## Hub integration

`src/hub.ts` registers `main:content:publish` through app-kit `hubPlugin` (react-pluggable). The hub owns the ribbon and workspace. `PublishHub` loads all of that workspace's spaces, and `Shell` keeps internal routes below its supplied base. Existing `/publish` addresses are forwarded by `../publish`.
