# Inkeep Chrome extension

A first-party Chrome/Chromium MV3 client for Inkeep. It provides two-way bookmark synchronization, quick save to bookmark folders or pin boards, safety backups, and connection diagnostics.

The browser application lives at the repository root. The server and Console plugin UI remain in `plugins/inkeep/`. The legacy TwoPin browser extension has been removed.

## Build and package

From the repository root:

```sh
pnpm --filter @twodb/inkeep-extension build
pnpm --filter @twodb/inkeep-extension test
node extension/package.mjs
```

Load `extension/dist/` through `chrome://extensions` → **Developer mode** → **Load unpacked**, or unzip the generated `extension/inkeep-extension-<version>.zip` and load its contents. Release ZIPs contain only runtime files and are reproducible: sorted entries, normalized modes, fixed timestamps, and deterministic icons. Release builds inject `RELEASE_VERSION` into the generated MV3 manifest, so a changed public-client endpoint or dependency can release a matching ZIP without editing the source manifest version. Each GitHub Release includes a `.zip.sha256` checksum.

## Configure Console

### Public-client registration

No extension ID, client secret, redirect allowlist, or Console environment variable is required. Inkeep is a public client using PKCE (S256). Any Chromium identity redirect (`https://<extension-id>.chromiumapp.org/`) or loopback development callback is accepted, and the consent page displays the callback and workspace before approval.

### Connect a browser

1. Ensure Inkeep is installed in Console.
2. Enter the full HTTPS Console URL in the extension popup.
3. Choose **Sign in with Console** and approve the workspace connection.
4. If Chrome has not granted access to that Console origin, click **Finish connection** when prompted. The worker keeps the one-time authorization grant, including if the popup closes, so Console approval does not need to be repeated.
5. Workspace owners/admins can authorize a browser. The worker exchanges the PKCE code, validates and stores the connection, then runs initial sync. The exchange issues a revocable key restricted to `inkeep`; no Console session or passkey is shared with the extension.

Manual fallback: choose **API key**, then enter only the Console URL and a workspace API key restricted to Inkeep. Console resolves the key to its single, immutable workspace; the extension never asks for or trusts a workspace ID. The key and resolved workspace are validated with read-only sync/settings calls before sync is enabled. Use a separate key per browser so it can be revoked independently. Workspace lookup requires a Console version that exposes `GET /api/api-key/workspace`.

Revoke a browser's key in Console **Settings → API keys**. Disconnecting in extension settings stops synchronization but leaves local bookmarks unchanged and does not revoke the server key.

## Sync behavior

- Browser Bookmarks Bar and Other Bookmarks synchronize; Deleted does not appear in Chrome.
- Existing sync root IDs remain `tp-bar-<workspace>` and `tp-other-<workspace>` for compatibility.
- First sync takes a JSON safety backup before merging. Conflicting non-empty browser/server data is staged in an import folder rather than discarded.
- Pushes use client-generated IDs and batches of at most 200 operations. Retried batches are idempotent; per-operation failures are retained.
- A full reconciliation runs periodically in addition to revision-based incremental feeds.
- Deletes are soft deletes in Inkeep. Restore and permanent purge are managed in Console Inkeep → **Deleted**.
- The last five browser safety backups are downloadable from extension settings.
- An invalid/revoked key requires reconnection; network, rate-limit, and server failures are retryable.

## Quick save

Choose **Unfiled**, a non-system bookmark folder, or a board in the popup. Quick-save bookmark URLs remain exactly the normalized URL supplied by the browser; metadata redirects do not rewrite the bookmark URL.

## HTTP surface

The extension uses the explicitly declared `/apps/inkeep/*` routes in `plugins/inkeep/plugin.json`. There is no generic RPC proxy. Query types declared on routes are validated and converted by Console before invocation; `since` is a non-negative safe integer.

## Verification

```sh
pnpm --filter @twodb/inkeep-extension lint
pnpm --filter @twodb/inkeep-extension build
pnpm --filter @twodb/inkeep-extension test
node extension/package.mjs

# Optional real Chromium MV3 test (requires built Inkeep/Console webapp, PostgreSQL and Chromium):
TWODB_BROWSER_TEST=true CHROMIUM_PATH=/path/to/chromium \
  pnpm --filter @twodb/inkeep-extension test:browser
```

The browser test uses an isolated `it-*` plugin identity and a test-only loopback path-translation proxy. It never provisions or replaces the live Inkeep plugin. The Console consent test is under `apps/twodb-console/test/inkeep-auth-browser.test.ts`.
