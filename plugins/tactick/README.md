# Tactick

Project management as a TwoDB console plugin: **Space → Project (KEY) → epics / milestones / tickets**. Ported from
`apps/twoplan` (reference-only), UX modeled on [itsaplan](https://github.com/croffasia/itsaplan) (AGPL-3.0).

- Backend: Effect + `@effect/sql-pg`, schema `plugin_tactick`, run through `@twodb/plugin-sdk`.
- UI: the TwoPlan webapp as a `ConsolePluginView` (`/tactick`), talking to the backend via `context.call` and the
  console's session-authenticated `/api/spaces` + `/api/members`.
- Views: list (grouped), board (drag & drop), timeline; saved views and filters live in the URL.
- Also: sub-tasks, checklists, links, attachments (S3), custom fields, estimates, watchers/inbox, docs/notes,
  dashboards, ticket + project templates, CSV/Linear import, CSV/JSON export, public share links, git dev links.

Local: `pnpm local:v3-stack` (preinstalls tactick), or build just this plugin with
`pnpm --filter @twodb/plugin-tactick build`.
