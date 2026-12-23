# Backend A — data + CRUD (owner: worker A)

Files: `../migrations.ts`, `../repository.ts`, `../scope.ts`, `../errors.ts`, `../domain/*`, `handlers/*`.

## Wiring (for main.ts / B)

```ts
import { runMigrations } from "./migrations.js"; // run with the plugin database layer (table decode_migrations)
import { DecodeRepository, DecodeRepositoryLive } from "./repository.js"; // Layer over PluginDatabase
import { crudHandlers, makeCrudHandlers } from "./handlers/index.js";
// handlers = { ...makeCrudHandlers({ live, beforeDeleteSession, afterDeleteSession, onPrsChanged }), ...B's handlers }
```

Handlers are `(input: unknown) => Effect<unknown, HostError, CurrentInvocation | DecodeRepository>`; provide
`DecodeRepositoryLive` in the plugin layer. `makeCrudHandlers(hooks)` (all hooks optional; `crudHandlers` = no hooks):

- `live(sessionId) → {running, queue, ask}` — used by `sessions.get` (default idle).
- `beforeDeleteSession(session)` — fail with `conflict("session running")` to refuse; clear queue here.
- `afterDeleteSession(session)` — best-effort cleanup.
- `onPrsChanged(ws, sessionId, prs)` — broadcast `{type:"pr", prs}` after `sessions.update{prUrl}` / `sessions.prs.delete`.

Errors (`errors.ts`): `invalid` → `invalid_input`, `notFound` → `not_found`, `conflict` → `conflict` (legacy 409),
`dbError` → `database_unavailable`. Messages equal the legacy `{error}` strings. `safe()` maps unknown failures to `decode_failed`.
Payload = flat `{id, ...query, ...body}` (query flags `all`/`content` accept "1"). Workspace comes from `CurrentInvocation`.
New-record space: `resolveSpace(scope, payload.spaceId)` (payload space if allowed, else first invocation space, else "default").

## Implemented RPC methods

sessions: `list get update delete messages.list canvases.list inspect.get prs.list prs.delete checkpoints.list`
agents: `create list get update delete`
settings: `awayMode.get/set globalInstruction.get/set chatAgent.get/set`
mcp: `list get create update delete import.preview.create import.create`
skills: `create list get update delete`
memories: `list create update delete`
directories: `registered.list create update delete list`

NOT implemented (B): everything starting runs/using runners/dispatch/storage: `sessions.create`, `messages.create/delete`,
`attachments.*`, `queue.*`, `new.create`, `compact.create`, `quotas.list`, `tools.list`, `models.list`, `runners.*`,
`checkpoints.restore.create`, `checkpoints.delete` (needs `git update-ref -d` on the runner first, then `repo.deleteCheckpoint`),
`sessions.checkpoints.create`, `sessions.pr.get`, `git/diff/jobs/children/files/console/editor`, `headlessRuns.*`.
`sessions.canvases.list` returns `[{id,title,type,resourceId(=Layer board id),markdown,version,updatedAt}]` with markdown/version fetched from Layer `doc.get` (layer down → `''`/0); handler lives in `runtime-sessions.ts`.
Not copied into `domain/`: `canvas.ts` client + tools (B owns canvas tools; use `repo.createCanvas/findCanvas/listCanvases/deleteCanvas`

- `domain/canvas.ts canvasOwner` + `domain/serializers.ts canvasOut`).

## Repository API (`yield* DecodeRepository`, every method returns `Effect<_, HostError>`)

Same names/semantics as legacy `ArtisanRepo`, plus the rows in `domain/rows.ts` (snake_case) and serializers in `domain/serializers.ts`
(`sessionOut messageOut agentOut memoryOut mcpOut skillOut directoryOut checkpointOut canvasOut prsOut`):

- sessions: `createSession`(also opens thread 0, one tx) `getSession listSessions listSessionsAll touchSession renameSession setSessionThinkingLevel setSessionArchived setSessionMarker setSessionPr setSessionNotes setSessionModel setSessionPlan deleteSession listSessionPrs addSessionPr removeSessionPr`
- canvases: `listCanvases findCanvas getCanvas createCanvas({…,resourceId}) touchCanvas deleteCanvas`
- threads/messages: `openThread currentThread closeThread listThreads addMessage listThreadMessages listSessionMessages listSessionMessagesTail lastPromptTokens deleteMessagesFrom updateMessageContent`
- agents: `createAgent getAgent getAgentByName listAgents getOrCreateDirectoryAgent getOrCreateChatAgent agentForSession updateAgent deleteAgent`
- skills/mcp/memories/directories/checkpoints/settings: `create/get/list/update/delete…` as legacy (`getSetting/setSetting`, `addCheckpoint listCheckpoints getCheckpoint deleteCheckpoint`)
- inspector/usage: `saveInspectRound getInspectRound purgeInspection incrementUsage getUsage`
- headless runs (new, replaces Kysely in headless-runs.ts): `createHeadlessRun({id?,workspaceId,sessionId,metadata}) getHeadlessRun(ws,id) getHeadlessRunById(id) updateHeadlessRun(id,{status?,outputJson?,errorJson?}) cancelHeadlessRun(ws,id)→row|undefined recoverHeadlessRuns()→queued rows`
- helpers: `newId() now()`; exports `parseJson`, `CHAT_AGENT_*`, `SessionFilter`.
  Domain helpers (pure, in `domain/`): `skills.ts` (`scopeOf skillApplies validateScope`), `mcp.ts`, `memory.ts` (Effect-based
  `resolveMemoryContext/applicableMemories/sessionMemories` take the repo service; `memoryPrompt`, `normalizeTitle/Content`, `titleTaken`),
  `attachments.ts` (sniff/caps, unchanged), `canvas.ts`, `rows.ts`.

## Tests

`pnpm exec tsx --test src/server/domain/*.test.ts` (pure) and
`DECODE_TEST_PG=postgres://user@host:port/db pnpm exec tsx --test src/server/repository.test.ts` (real Postgres, own schema; skipped without the env).
