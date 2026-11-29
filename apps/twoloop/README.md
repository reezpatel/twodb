# TwoLoop

Visual workflow automation for TwoDB. React Flow editor, immutable published
versions, durable Postgres/core-async execution, and per-node input/output
inspection.

## Nodes

- **Triggers**: manual, cron (five-field expression + IANA timezone), webhook,
  or a Toolkit connector-instance event queue.
- **Script**: JavaScript `main(input, { trigger, context })` in an isolated
  Dispatch microVM. Returns one JSON value; stdout/stderr and exit status are
  captured.
- **Agent**: an Artisan custom agent in a fresh non-interactive code session.
  Final JSON output, usage and session link are stored on the node execution.
- **Connector**: invoke a Toolkit instance command with mapped JSON params.
- **Subworkflow**: run a published workflow and wait for its output. Parent and
  child executions link to each other.
- **Output**: explicitly select a workflow's final JSON output.

Mappings support exact JSON references and string interpolation:

```text
{{ $trigger.payload.issue.id }}
{{ $nodes.fetch_issue.output.title }}
{{ $input.customerId }}
```

Agent prompts also support concise nested-node interpolation: `${nodeKey.field}`.
The editor's **Insert variable** picker lists only upstream nodes and fields from
their configured output shapes, and inserts the appropriate syntax at the cursor.
Connector parameters have the same picker. Output shapes are built visually with
nested fields, types, descriptions and required flags; a JSON mode is available
for advanced editing. The execution inspector shows the resulting variable object
keyed by node key.

Headless agents finish through Artisan's `get_result` tool. Its `result` argument
is validated against the node's output shape and becomes the node output.

Every node stores its fully resolved input, output/error, attempts, timing,
logs and external references. Executions survive reloads and update live over
SSE. Retry creates a new execution; external side effects are at-least-once,
not exactly-once.

## Webhooks

Publish a webhook trigger with a unique public ID and optional bearer secret,
then call:

```text
POST /apps/twoloop/api/public/hooks/<publicId>
Authorization: Bearer <secret>   # when configured
Idempotency-Key: <optional>      # deduplicates executions
```

The response is `202 { executionId }`. Authorization/cookie headers are not
stored in the trigger payload.

## Integrations

TwoLoop calls other apps through the Gateway using service tokens. Default
`TWODB_SERVICE_ACT_GRANTS` includes `twoloop>toolkit`, `twoloop>artisan`, and
`twoloop>dispatch`; installations overriding that variable must add them.

Toolkit queues use claim/ack/nack leases. TwoLoop acknowledges an item only
after its deduplicated execution is durable. Artisan owns agent transcripts,
models, tools and usage; Dispatch owns script isolation.

## Development

```sh
pnpm --filter @twodb/app-twoloop build
pnpm --filter @twodb/app-twoloop test
pnpm --filter @twodb/app-twoloop-webapp build
pnpm --filter @twodb/app-twoloop gen:docs
```

Endpoints and jobs are declared in `src/manifest.ts` and `src/messages.ts`.
