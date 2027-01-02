# Keeper Chrome MV3 extension

A Chrome desktop client for TwoDB Keeper: private bookmark sync, explicit pin/bookmark capture, search, safety backups, diagnostics, and conflict recovery. This is an online protocol client with durable protocol state, **not** a full offline Keeper replica.

No archived extension source or artwork is reused. `archived-v3/extension` was product reference only.

## Build, test, and load

Requires Node 22+ and pnpm. The package is included by the repository's `webapp/*` workspace glob.

```sh
pnpm --filter @twodb/keeper-extension install --ignore-scripts
pnpm --filter @twodb/keeper-extension check
pnpm --filter @twodb/keeper-extension test
pnpm --filter @twodb/keeper-extension lint
pnpm --filter @twodb/keeper-extension package
```

Or, without pnpm's lifecycle wrapper:

```sh
cd webapp/keeper-extension
node scripts/lint.mjs
./node_modules/.bin/tsc --noEmit
node --import tsx --test --test-concurrency=1 test/*.test.ts
node scripts/build.mjs
```

`scripts/build.mjs` performs strict TypeScript checking, Vite production bundling, deterministic manifest/icon generation, deterministic ZIP creation, CRC/metadata checks, and SHA-256 verification. `RELEASE_VERSION=0.2.0` overrides the Chrome manifest version during static generation. ZIP entry order is UTF-8 byte order, timestamps are fixed to 1980-01-01, modes are normalized, and source maps are excluded. Repeated packaging of unchanged `dist` is byte-identical.

Load `dist/` through `chrome://extensions` → Developer mode → **Load unpacked**, or unzip `keeper-extension-<version>.zip` and load its contents. The ZIP and checksum are local build artifacts and are gitignored.

## GitHub Release ZIP

A tagged `vX.Y.Z` release runs the main `Release` workflow. When the extension, its shared Blocks dependencies, or its release job changed since the previous release, the `keeper-extension` job runs the full verification suite and attaches **only** `keeper-extension-X.Y.Z.zip` to that GitHub Release. The checksum remains available in the build log but is not uploaded as a release asset. Manual workflow dispatch does not publish. This does not submit the extension to the Chrome Web Store.

`lint` is a focused source/manifest audit plus mandatory strict `tsc`; it checks dynamic HTML/eval, private-data logging, legacy imports, host/permission breadth, and CSP. It is not represented as a full ESLint type-aware rule run. The final verification in this session used TypeScript 6.0.3.

## Connect a browser

1. Open extension settings and enter the HTTPS hub **origin** and a profile label.
2. Choose **Start limited device pairing**. The worker calls the hub's existing `/api/auth/pair` with Keeper-only limits.
3. The random installation id, pairing code, expiry, and one-time secret are persisted before permission/polling. Approve the displayed code in signed-in TwoDB web/Mac.
4. Allow the requested hub origin. The worker polls `/api/auth/pair/key`, derives only the public credential id from the returned `tdb_…` key, and calls `keeper.profile.register`. The workspace and user come from the hub credential/profile, never from a workspace field in the UI.
5. Select disjoint Chrome roots and confirm **Save roots & reconcile**. First sync writes a complete backup before staging/RPC/destructive work.

Each Chrome profile/installation has its own installation id, server profile, mappings, cursor, outbox, and apply queue. Reinstalling creates a new installation; names are never used to guess an old profile identity.

`http://localhost` and `http://127.0.0.1` origins are supported for development. Other hubs require HTTPS.

## Permissions and privacy

Required permissions are exactly:

- `bookmarks`, `storage`, `alarms`, `contextMenus`, `sidePanel`, `tabs`

`identity`, history, cookies, downloads, scripting, content scripts, and required broad host access are not requested. `optional_host_permissions` contains match patterns needed by Chrome's runtime permission request API; the worker requests only the saved validated hub origin and its API client only connects to that origin. CSP permits only local scripts/styles. Search results and titles render as React text, not HTML. The `tabs` permission is used only for explicit active-tab capture/opening.

`kp <query>` performs a bounded, access-checked `keeper.search`. Context menus use the explicit page/link URL; no page body, cookies, history, or general browsing activity is read. **Save current website as a pin** and **Bookmark current tab** are separate actions and both open confirmation forms. A pin without an available selected/default board opens the form rather than silently falling back. Failed capture remains a local **Not saved** draft with stable caller-selected row ids for safe retry.

Backups contain private URLs, stay in extension-local storage, are not end-to-end encrypted, and are downloaded only by deliberate user action. The last five complete selected-root backups are retained. Disconnect pauses sync; revoke durably disables the credential before best-effort hub/profile revocation; local reset has two confirmations and never deletes Chrome bookmarks.

## Durable protocol design

`chrome.storage.local` holds one versioned state document with compare-and-swap revisions:

- installation, limited credential, profile binding, selected roots, generation, cursor;
- node snapshots with `(profile, chrome_id)` mapping context, Keeper row id, and acknowledged content hash;
- coalesced local operations with stable random operation ids and full intended values;
- exact serialized in-flight batch + SHA-256 request hash;
- durable remote apply intents with revision/operation id, expected state, attempts, and actual Chrome id;
- full reconciliation chunks, drafts, issues, recent overview, diagnostics, and five backups.

Chrome listeners enqueue operations rather than directly awaiting RPC. Ordinary requests are bounded to the server's 200-change limit and 1 MiB. Duplicate URLs are never deduplicated. Folder removal uses the persisted subtree and generated `descendants` field; the full removal set travels in one atomic batch. Missing/orphaned snapshot data or an oversized atomic batch stops deletion and demands reconciliation. Empty, partial, or failed snapshots never imply mass deletion.

Remote changes are ordered by revision. The safe page prefix advances only after a Chrome write's actual result is persisted (or a same-operation local echo is acknowledged). The next request acknowledges that prefix. A failed write leaves both cursor and page prefix pinned, pauses that apply, and creates an issue after repeated failure; unrelated new sync work is not used to skip it. Restart inspects actual Chrome state before repeating updates/removals. Loop prevention uses durable intents, not a process-local boolean or timer.

`src/api/keeper.generated.ts` is generated by `scripts/generate-contract.mjs` from the repository's `twodb types` output. It is self-contained: generated types do not import another app at build/runtime. `src/api/protocol.ts` re-exports the generated browser request/chunk shapes and narrows local node kinds without duplicating wire definitions.

## Test coverage

The fake Chrome/API suite covers:

- limited pairing persistence, permission-before-polling, profile binding, mismatched binding refusal;
- duplicate URLs, coalescing, selected/disjoint roots, disabled-root preservation;
- full 10,000-node durable chunk fixture, start/upload/complete/finish reconciliation;
- first/destructive backup blocking and last-five retention/rate limiting;
- atomic descendant removal and incomplete/oversized subtree refusal;
- stable idempotent batches after lost committed responses;
- safe cursor/page prefixes on failed Chrome writes and restart after mutation;
- written-apply completion after worker restart, self-echo suppression, feed-gap rejection;
- quick-save retry identity/no fallback board, independent installations, revoke preservation;
- malicious/restricted URL refusal and hub-origin validation.

These are unit/integration tests with fakes, not a real-Chrome or live-hub acceptance result.

## Backend/release assumptions and blockers

The generated Keeper method map now exists. Before store/unlisted production rollout, the following need real integration acceptance:

1. **Full snapshot wire fields.** The generated contract now includes ordered snapshot chunks, explicit final activation and the optional durable request hash. Before rollout, run live-hub acceptance across a server upgrade so older persisted extension batches are either replayed byte-for-byte or rejected with an explicit re-reconciliation requirement.
2. **Atomic server behavior.** The hub must commit a folder and its complete `descendants` atomically, reject a mismatched batch id/body hash, persist exact replies, enforce profile + credential + user + workspace binding on every browser call, and never activate a partial generation.
3. **Conflict snapshots.** UI exposes `keep_keeper`, `keep_chrome`, `keep_both`, `retry`, and `dismiss`; server issue replies must retain enough checked conflict/subtree state to implement those choices without URL-based merge.
4. **Real Chrome acceptance.** Run load/unload, worker termination around every write, Chrome-generated create-id recovery, managed bookmarks, multiple browser profiles, Chrome Web Store review, and the full plan acceptance matrix. No real Chromium or live hub was available in this implementation session.
5. **Host permission review.** Chrome cannot express a user-configured origin statically in the manifest. Optional match patterns are requested only at pairing for the selected origin; store review should assess that declaration against the extension's actual behavior.

The extension intentionally does not create a Chrome-visible Deleted folder. Deleted/Archived recovery for non-browser rows belongs to Keeper web/Mac; extension issues surface browser conflicts/apply failures here.
