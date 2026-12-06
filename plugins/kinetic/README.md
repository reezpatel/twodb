# Kinetic

Visual workflow automation for TwoDB (the Effect-plugin port of the legacy `apps/twoloop`
app — no data is migrated). React Flow editor, immutable published versions, durable
Postgres execution, per-node input/output inspection, and webhook/cron/connector-event
triggers.

## Nodes

- **Triggers**: manual, cron (five-field expression + IANA timezone), webhook, or a
  Toolkit connector-instance event queue.
- **Script**: JavaScript `main(input, { trigger, context })` executed on a Dispatch
  runner (`exec.run`; microvms were dropped from the dispatch plugin). Returns one JSON
  value; stdout/stderr and exit status are captured.
- **Agent**: a decode custom agent in a fresh headless run
  (`decode headlessRuns.create/get/cancel` — the port of Artisan's headless surface).
  Final JSON output, usage and session link are stored on the node execution.
- **Connector**: invoke a Toolkit instance command with mapped JSON params
  (`toolkit tools.invoke`).
- **Subworkflow**: run a published workflow and wait for its output. Parent and child
  executions link to each other.
- **Output**: explicitly select a workflow's final JSON output.

Mappings support exact JSON references and string interpolation:

```text
{{ $trigger.payload.issue.id }}
{{ $nodes.fetch_issue.output.title }}
{{ $input.customerId }}
```

Agent prompts also support concise nested-node interpolation: `${nodeKey.field}`.
The editor's **Insert variable** picker lists only upstream nodes and fields from their
configured output shapes and inserts the appropriate syntax at the cursor. Connector
parameters have the same picker. Output shapes are built visually with nested fields,
types, descriptions and required flags; a JSON mode is available for advanced editing.
The execution inspector shows the resulting variable object keyed by node key.

Headless agents finish through decode's `get_result` tool; its `result` argument is
validated against the node's output shape and becomes the node output.

Every node stores its fully resolved input, output/error, attempts, timing, logs and
external references. Executions survive restarts (a sweeper re-queues interrupted
work). Retry creates a new execution; external side effects are at-least-once, not
exactly-once.

## Webhooks

Publish a webhook trigger with a unique public ID and optional bearer secret, then
call:

```text
POST /apps/kinetic/hooks/<publicId>
x-webhook-secret: <secret>          # when the trigger has one configured
Idempotency-Key: <optional>         # deduplicates executions
```

The response is `202 { executionId }`. Authorization/cookie headers are not stored in
the trigger payload. The console gateway authenticates workspace API keys
(`Authorization: Bearer twodb_sk_…` or `x-api-key`) and strips `Authorization` before
the request reaches the plugin — so the per-trigger secret travels in `x-webhook-secret`.
(Calling the plugin's private socket directly, the legacy `Authorization: Bearer <secret>`
form also works.) Execution events stream as SSE:

```text
GET /apps/kinetic/executions/<id>/stream
```

## Triggers

Cron expressions are evaluated against the trigger's timezone every tick; executions
deduplicate by `cron:<workflow>:<version>:<minute>`. Connector-event triggers claim
items off a Toolkit queue (`queues.claim/ack/nack`, leases), start one deduplicated
execution per item, and ack only after the execution row is durable. A single-row
`poller_heartbeat` lease guarantees one ticking process. Cross-plugin calls go through
the console bridge (`bridge.invoke`, delegation-gated — kinetic declares toolkit,
decode and dispatch).

## Development

```sh
pnpm --filter @twodb/plugin-kinetic build
pnpm --filter @twodb/plugin-kinetic test
```

Structure mirrors the other Effect plugins (`plugins/dispatch`, `plugins/twodoo`):
`src/server` (migrations, domain, repository, executor, triggers, handlers, http, main)
and `src/ui` (console microfrontend). RPC methods are declared in `plugin.json`.
