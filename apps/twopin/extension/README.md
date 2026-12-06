# TwoPin Bookmark Sync (Chrome MV3 extension)

Two-way sync between browser bookmarks and TwoPin's Bookmarks (folders + links), across any number of machines.

    pnpm --filter @twodb/app-twopin-extension build   # → dist/ ; chrome://extensions → Developer mode → Load unpacked
    pnpm --filter @twodb/app-twopin-extension test    # engine scenarios (fake browser + fake server)

## UI

- **Popup** (toolbar click): status, Sync now, auto-sync toggle, "save this page", open full view.
- **Full page** (`full.html`, also the options page): sign-in, status, **Deleted** manager (restore / delete selected / empty), safety backups.

## Auth (SSO)

`chrome.identity.launchWebAuthFlow` → TwoDB `/cli-auth` consent page (your normal TwoDB login) → PKCE `/cli/exchange` →
workspace API key, stored in `chrome.storage.local`. Backend change: `isLoopbackRedirect` also accepts
`https://<32 a-p chars>.chromiumapp.org` (apps/twodb/src/auth/cli-auth.ts). Revoke per machine under TwoDB → API keys.

## Sync model (src/engine.ts)

1. **First run (per browser)**: JSON backup of the whole tree → if both TwoPin and the browser have data, everything is moved
   into one `Imported from <machine> (date)` folder and the bar/other are emptied → TwoPin's tree is pulled in → bookmarks in the
   import folder that already exist in TwoPin (same URL) are dropped, unique ones are uploaded (and the folder structure kept).
   The staging step is persisted immediately, so a crash never creates a second import folder. If one side is empty there's nothing
   to protect, so no staging.
2. **Snapshot** (`state.snap`, keyed by TwoPin id): what both sides looked like after the last good sync. Each cycle is a 3-way
   merge: local diff vs snapshot, remote diff = server change feed (`rev > lastRev`, monotonic DB sequence — no clocks).
3. **Multi-machine**: every machine only talks to the server; ids are client-generated so retried pushes are idempotent;
   a full re-read every 10 cycles self-heals missed revs and detects permanent purges.
4. **Delete**: never hard-deletes. A browser delete (or a TwoPin UI delete) moves the item into the hidden `Deleted` system folder
   (remembering where it came from). Other machines see it as "deleted" and remove it locally; the folder is never created in a
   browser. Restore (`POST /sync/deleted/restore`) puts it back and it reappears everywhere; purge/empty is explicit.
5. **Conflicts**: edit beats delete (item is kept/resurrected); edit vs edit per-field → server version wins, other side converges.
   Bar → "Bookmarks Bar", Other → "Other Bookmarks" root folders in TwoPin (mobile/"Other" in Chrome is not synced).

Not synced: bookmark favicons/descriptions (server fetches them itself), Chrome's "Mobile bookmarks", managed bookmarks.
