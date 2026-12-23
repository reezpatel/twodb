# Backend B — runtime (owner: worker B)

Files: `main.ts`, `handlers.ts`, `handlers/runtime-*.ts`, `runtime/**`, `clients/**`, `websocket.ts`, `../../plugin.json`.

## Layout

- `clients/host.ts` — `bridge.invoke` wrapper bound to an _invocation source_; `BlobStore` over `PluginClient.storage`.
- `clients/{dispatch,tworoute,toolkit}.ts` — same interface the legacy agent loop used, over `PluginClient.bridge`.
  - dispatch: `exec` (≤25s → `exec.run`, longer → `calls.start`+`calls.events` polling), async-generator `call`, jobs, `proxyHttp`.
  - two-router: `models.openai`, chat = `completions.start` → `completions.poll` loop → `ChatChunk` generator (retry/backoff, abort → `completions.cancel`).
  - toolkit: `tools.list/invoke`, `twodb.*`, `instances.list`.
- `runtime/services.ts` — `DecodeRuntime` Effect service (hub, SessionRunner, headless runs). ONE instance per process, shared by RPC handlers and the WS server.
- `runtime/agent-loop.ts` … — promise-based streaming state machine ported from legacy (`repo` is a Promise facade over the Effect `DecodeRepository`).
- Background runs (queue drain, subagents, headless, code-server install) have no browser invocation: clients mint
  `issuePluginInvocation(bootstrap, {workspaceId, spaceIds})` per call (like toolkit's poller). Browser RPCs use their own invocation.
- Canvas tools create/update Layer `doc` boards via bridge (`clients/layer.ts`); the `canvas` table holds owner → `resource_id` (board id) + title only. Collab/twochat code is dropped.

## Subagent running state (bug fix)

Child runs started by `invoke_subagent`/`spawn_subagent` emit through `RunDeps.emitFor` (= `SessionRunner.wrapEmit`), so they
register for the child session id; `SessionRunner.snapshot()` also ORs `isSessionRunning()` (the loop registry). A join `state`
frame for a subagent session therefore says `running:true`, `message_done`/`done` reach the child room, and `abort` on the child id works.
Tests: `runtime/tools/subagent-run.test.ts`, `runtime/session-runner.test.ts`.

## WebSocket (`/ws`, manifest `protocol.websocketPaths`)

`websocket.ts`, authenticated with `verifyPluginInvocation(header, bootstrap.invocationKey, "decode")`.
Client frames: `join leave send answer cancel typing abort`; server frames identical to legacy (`state`, deltas, `message_done`, `ask_*`, `done` …).
`abort {sessionId}` is also RPC `sessions.abort {id}` (the UI currently sends the WS frame).

## For the UI worker

- **Terminal**: nothing is served by decode. Open dispatch's WS directly:
  `/api/plugin-ws/dispatch/runners/<runner>/term?workspaceId=…&spaceIds=…&cwd=<directory>&cols=&rows=&command=` using `runner` + `directory`
  from `sessions.get` (dispatch frames: `termWrite/termData/…` base64, see dispatch websocket.ts). The legacy `/sessions/:id/term` is gone.
- **Editor (code-server)**: `sessions.editor.status.list` / `install.create` / `start.create` work (run on the runner through dispatch;
  status/start also return `runner` + `directory`). Embedding the workbench needs dispatch `/runners/<runner>/proxy-ws?port=8443&path=…`
  (WS) and `proxy.http` (HTTP, base64 bodies) from the browser — **TODO / out of scope**: decode serves no editor HTTP/WS proxy.
- **Attachments**: `attachments.uploadUrl {sessionId,name,size,contentType?}` → PUT file to `url` with `headers` → `attachments.finalize {sessionId,key,name}` → `UploadedAttachment`.
  `sessions.attachment.get {id,key}` returns `{name, mediaType, inline, size, url (presigned GET), dataBase64? (≤1MB)}` instead of the raw bytes.
  `sessions.attachments.create {id,name,dataBase64}` is the small-file one-shot.
- **Office → PDF**: toolkit's doc-converter `convert` accepts optional `inUrl`/`outUrl` (presigned URLs of decode's objects).
- `runners.list` returns only online runners.
- Errors are `HostError` codes: `not_found`, `invalid_input`, `conflict` (session running), `runner_unavailable`, `unsupported_type`, `too_large`,
  `model_unsupported`, `no_converter`, `conversion_failed`, `restore_failed`, …

## Open gaps

- Terminal/editor proxies live in dispatch (UI connects directly).
- Run state is process-local (a restart drops running loops; headless runs recover from the DB).
