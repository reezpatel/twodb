# Tactick

Ticket boards, todos, habits and planning for a TwoDB console workspace: **Space → Board → Tickets**.

## Boards

- Create a **Task** board for the full ticket workflow, or a **Todo** board for a deliberately reduced experience. Both use the same ticket backend and per-board identifiers such as `ENG-1`.
- Task boards have list, kanban and timeline views, URL-persisted filters, configurable workflows, ticket types, labels, custom fields, assignees, estimates, subtasks, checklists, comments, activity, attachments, development links, watchers and relationships.
- Todo boards show a simple title list with completion toggles and natural-language quick-add. Dates, `!` priority, `#labels` and recurrence are parsed from the title. Todo details contain editable title/content and non-clickable subticket titles, without advanced task panels.
- Board mode and ticket prefix are fixed at creation. Existing boards default to Task mode.
- Workspace settings save one shared default board per Space. The preference does not trigger navigation or preselect new tickets.

## Planning

- Smart lists query parent tickets across all non-archived boards in the selected Spaces: **Today/overdue, Tomorrow, This week, This month, All open, Completed**. They use ticket due dates.
- Calendar shows parent tickets by due date and opens the correct board-specific detail view.
- Habits belong to Spaces and support check-ins, undo, targets, schedules, streaks, goals and heatmaps.
- Recurring completion creates the next open parent ticket with its labels; subtasks do not repeat. Completing an already completed ticket cannot spawn a duplicate.

The backend is Effect + `@effect/sql-pg` through `@twodb/plugin-sdk`. The console owns identity and Spaces; plugin calls go through `context.call`. Cross-board queries and direct board/ticket access enforce the signed invocation's workspace and Space scope.

TwoDoo's active plugin has been removed; no TwoDoo rows are migrated. Deprecated legacy apps remain reference-only.

## Local verification

```sh
pnpm --filter @twodb/plugin-tactick lint
pnpm --filter @twodb/plugin-tactick build
pnpm --filter @twodb/plugin-tactick test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/tactick-boards-plugin.test.ts
TWODB_INTEGRATION=true pnpm --filter @twodb/plugin-tactick exec tsx --test src/server/__tests__/migration-reset.test.ts
CHROMIUM_PATH=$(command -v chromium) TWODB_BROWSER_TEST=true pnpm --filter @twodb/twodb-console exec tsx --test test/tactick-browser.test.ts
```

Use `pnpm local:v3-stack` for the development stack. The original board migration intentionally reset pre-board Tactick data; later migrations are additive.
