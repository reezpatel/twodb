# AGENTS.md — Tactick plugin

Tactick is a deliberately simple, board-based ticket and planning plugin: **Space → Board → Tickets**. It supports full Task boards, reduced Todo boards, cross-board smart lists, calendar, habits and shared per-Space default boards. Do not reintroduce projects, epics, milestones, documents, dashboards, or the legacy TwoPlan shell. Legacy apps remain reference-only and must not be changed.

## Rules

- Add/change the RPC entry in `plugin.json` and its input `Schema` in `src/server/handlers.ts` before changing a handler.
- Every handler accepts `input: unknown`, decodes it, and derives identity from `CurrentInvocation`. Never accept workspace IDs or authorization filters from a payload. Access is workspace-level: every member sees every Space and board.
- Every SQL read/write resolves the board (or ticket) inside `scope.workspaceId` and the invocation's allowed Spaces first (`repo/shared.ts` `resolveBoard` / `resolveTicket`); child rows are scoped by `board_id`. Only `board` carries `workspace_id` directly.
- A board is created with a Space, immutable mode (`task` or `todo`), board name and immutable ticket prefix. Prefixes are unique per workspace, contain 1–10 uppercase letters/numbers and start with a letter. Ticket numbers are allocated atomically per board.
- Todo quick-add maps `#tags` to board labels and natural-language dates to due dates. Recurring parent completion is transactional and creates only the next parent occurrence; subtasks do not repeat.
- Smart lists and calendar are due-date based and query only parent tickets in the caller's selected/allowed Spaces. Default boards are shared per workspace + Space and are saved only—no automatic navigation or quick-add selection.
- Attachments use `PluginClient.storage` (S3) — metadata in `ticket_attachment`, bytes under `attachments/<boardId>/<ticketId>/<id>`. Never log or return storage keys or a plugin-local encryption key.
- The UI is a `ConsolePluginView`; its client (`src/ui/lib/api.ts`) maps internal paths to `context.call`. Spaces and members come from the console's session-authenticated `/api/spaces` and `/api/members` (via `lib/host.tsx`) — never a plugin-owned identity store.
- Use Block components and variants for UI. Do not add custom styling to Block components.
- Ticket properties and detail panels are retained without epic, milestone, or document references. List, kanban, and timeline views all operate on board tickets directly; filters live in the URL.
- Existing Tactick data is intentionally discarded by the clean board migration. Do not add legacy data or ciphertext migration.

## Verification

```sh
pnpm --filter @twodb/plugin-tactick lint && pnpm --filter @twodb/plugin-tactick build && pnpm --filter @twodb/plugin-tactick test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/tactick-boards-plugin.test.ts
# Also run with TWODB_INTEGRATION=true to include the schema-reset test.
```

The console integration test must stage a unique `it-<hex>` ID (never the real `tactick` id, so provisioning cannot rotate the live PostgreSQL role password).
