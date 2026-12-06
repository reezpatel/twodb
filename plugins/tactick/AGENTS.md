# AGENTS.md — Tactick plugin

Tactick is the Effect plugin port of `apps/twoplan` (reference only; do not add features to the legacy app). Preserve its UI and project-management behavior.

## Rules

- Add/change the RPC entry in `plugin.json` and its input `Schema` in `src/server/handlers.ts` before changing a handler.
- Every handler accepts `input: unknown`, decodes it, and derives identity from `CurrentInvocation`. Never accept workspace IDs or authorization filters from a payload. Access is workspace-level: every member sees every Space and project.
- Every SQL read/write resolves the project (or ticket) inside `scope.workspaceId` first (`repo/shared.ts` `resolveProject` / `resolveTicket`); child rows are scoped by `project_id`. `project`, `project_template`, `notification`, `share_link` and `user_preference` carry `workspace_id` directly.
- Attachments use `PluginClient.storage` (S3) — metadata in `ticket_attachment`, bytes under `attachments/<projectId>/<ticketId>/<id>`. Never log or return storage keys or a plugin-local encryption key.
- The UI is the apps/twoplan webapp as a `ConsolePluginView`; the client (`src/ui/lib/api.ts`) maps legacy REST paths to `context.call`. Spaces and members come from the console's session-authenticated `/api/spaces` and `/api/members` (via `lib/host.tsx`) — never a plugin-owned identity store.
- Do not migrate legacy data or ciphertext. The plugin schema is intentionally fresh.

## Verification

```sh
pnpm --filter @twodb/plugin-tactick lint && pnpm --filter @twodb/plugin-tactick build && pnpm --filter @twodb/plugin-tactick test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/tactick-plugin.test.ts
```

The console integration test must stage a unique `it-<hex>` ID (never the real `tactick` id, so provisioning cannot rotate the live PostgreSQL role password).
