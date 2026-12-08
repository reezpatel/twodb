# Decode (plugin)

`apps/artisan` migrated to the plugin system and renamed **Decode** (`/decode`). Same UI, Effect backend
(`plugin_decode` schema). See `CONTRACT.md` (design), `METHODS.md` (legacy route → RPC method),
`src/server/README-A.md` / `README-B.md` (backend notes, known gaps).

Known gaps: code-server editor proxy; canvases are Layer doc boards (bridge to `layer`),
twochat collaborator inbox (dropped). Run state is process-local.

## Collaborators in Toodle (chat bots)

A decode agent of type `collaborator` is a **bot in Toodle** (plugin `toodle`, see its README "Runtime bots"). Humans DM it, `@mention` it in a channel or press a button on one of its messages; decode runs the agent on its runner/directory and answers in the same channel. (This restores the legacy artisan ↔ TwoChat "collab" integration on plugin primitives.)

```
human ──▶ toodle messages.post / messages.action
            └─ runtime_event outbox (durable, debounced) ──bridge──▶ decode collab.receive   (at-least-once, idempotent on eventId)
decode  ◀── CollabService: task/run rows, one run at a time per task, session per task
decode ──bridge──▶ toodle runtime.messages.post | edit | hide    (bot replies, status line, rollback)
```

- **Bots**: `agents.create/update/delete` (collaborator) → `runtime.bots.sync` (best-effort), plus a sync at boot (+10s) and every 5 min (`collab.bots.sync` forces it). Disabled (no runner/directory) bots stay visible but never trigger runs.
- **Runs** (`src/server/collab/`): `collab.receive` records a `collab_run` (unique `event_id` → a redelivered event never starts a second run; a run is **never retried**, a process restart fails orphaned runs visibly via `recover()`), a `collab_task` per open conversation (session reused across runs, idle 24h, `work_note` seeds the next task). Newer queued runs supersede older ones (one reply for a burst). Each run posts a **status line** (`Working… running <tool>` + **Stop** button) that is edited in place to Finished / Stopped / failed (+ **Roll back messages / + files** buttons). Replies come from the `send_reply` tool (idempotent post by id), `edit_reply`, `describe_message_format` (live Toodle block schema); a failed/timed-out run posts a system message so nobody is left in silence. Deadline 1h.
- **Cancel / rollback**: status-line buttons arrive as action events (`decode:cancel:<runId>`, `decode:rollback:<runId>[:files]`) or call `collab.cancel` / `collab.rollback {runId, restoreFiles}`. Rollback bumps the task epoch (late replies are dropped), aborts in-flight runs, hides the chat messages from the trigger on (`runtime.messages.hide`), truncates the session thread to the run's `start_idx` (or drops the session if it was compacted since) and, with `restoreFiles`, restores the pre-run git checkpoint (`runtime/checkpoints.ts`).
- **RPC**: `collab.receive` (bridge-only; caller must be `toodle`), `collab.cancel`, `collab.rollback`, `collab.runs.list`, `collab.bots.sync`. Delegation `toodle: runtime.*` in `plugin.json`; Toodle's manifest delegates back `decode: collab.receive`. Both are trusted default-plugin delegations, so no workspace-admin approval is needed.
- Tables (migration `0003_collab`): `collab_task`, `collab_run`. Tests: `pnpm test` (`src/server/collab/service.test.ts`; DB part needs `DECODE_TEST_PG`).
