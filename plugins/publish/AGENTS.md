# AGENTS.md — Publish plugin

Publish is the plugin port of `apps/twopager` (reference only — never change the legacy app). It is also the console's
public front door: the only plugin that may hold the `publicHost` catch-all claim.

## Rules

- The **engine** (`src/server/engine/*`) is pure: no database, no storage, no HTTP. Redirects, rewrites, clean URLs,
  header rules and the 404 page are decided by `resolveRequest` / `headersFor` and nothing else. Keep it that way, and
  keep `engine/match.test.ts` green — it is the behavioural contract.
- Add/change the RPC entry in `plugin.json` and its Effect `Schema` in `src/server/domain.ts` before changing a handler.
- Every handler accepts `input: unknown`, decodes it, and derives identity from `CurrentInvocation`. Never accept a
  workspace ID from a payload. Every SQL read/write stays workspace-scoped; Space access needs both the invocation
  filter (`spaceFilter.allows`) and `PluginClient.spaces.validate` before a site is created.
- Public traffic (`publicHttp`) has **no invocation**. It reads with `siteStorage(runWith, invocation)` where the
  invocation is `issuePluginInvocation(bootstrap, { workspaceId })` for the site's workspace. Never widen that to another
  workspace, and never trust a host header: the console sets `x-twodb-public-host`.
- Served content is untrusted. Keep the blocked-header list, the `//host` / `javascript:` redirect refusal, path
  traversal checks (`normalizeFilePath`) and the zip limits (files, per-file size, expanded size) intact.
- Blobs are content-addressed and shared between versions; delete only what no remaining `site_file` row references
  (`gcBlobs`). Cloning a version must stay free.
- Settings live in the plugin's own `publish_setting` row, seeded from the console's `SITES_DOMAIN` bootstrap value on
  first boot. Do not read environment variables in the plugin.
- `src/ui` uses `@twodb/blocks` only and talks to the server through `context.call`; Space names may be read from the
  console's authenticated `/api/spaces`.

## Verification

```sh
pnpm --filter @twodb/plugin-publish lint && pnpm --filter @twodb/plugin-publish build && pnpm --filter @twodb/plugin-publish test
pnpm --filter @twodb/plugin-protocol test     # manifest: publicHost claim
pnpm --filter @twodb/twodb-console exec tsx --test test/public-host.test.ts test/public-http.test.ts test/host-router.test.ts
```

Console tests must never provision the real `publish` role or claim the real catch-all.
