# Tactick

Simple ticket boards for a TwoDB console workspace: **Space → Board → Tickets**.

- Create a board with only a **Space**, **board name**, and **ticket prefix**. Tickets use per-board identifiers such as `ENG-1`.
- Every board has list, kanban, and timeline views, with URL-persisted search and filters for status/category, assignee, priority, type, labels, due dates, archived state, and subtasks.
- Tickets retain descriptions, status, type, priority, assignee, labels, estimates, start/due dates, subtasks, checklists, links, comments/activity, attachments, development links, watchers, and custom fields.
- Board settings cover general properties, workflow statuses, ticket types, labels, and custom fields.
- No projects, epics, milestones, docs, dashboards, saved views, inbox, import/export, or public sharing.

The backend is Effect + `@effect/sql-pg` through `@twodb/plugin-sdk`. The console owns identity and Spaces; the plugin communicates over `context.call`.

## Local verification

```sh
pnpm --filter @twodb/plugin-tactick lint
pnpm --filter @twodb/plugin-tactick build
pnpm --filter @twodb/plugin-tactick test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/tactick-boards-plugin.test.ts
# Also run with TWODB_INTEGRATION=true to include the schema-reset test.
```

Use `pnpm local:v3-stack` for the development stack. The board migration intentionally resets previous Tactick data; no legacy rows are migrated.
