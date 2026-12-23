# MESSAGES.md — TwoLoop

> **Generated file — do not hand-edit.** Source of truth is `src/messages.ts` (Zod schemas via `@twodb/core-async/registry`). Regenerate with `pnpm gen:docs`.

_Generated: 2026-11-29T10:31:32.405Z_

## Queue jobs

### `twoloop.execution.start`

Initialize a durable workflow execution and schedule its ready nodes.

- **Direction**: `produces+consumes`

**Payload**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "executionId": {
      "type": "string"
    }
  },
  "required": [
    "executionId"
  ],
  "additionalProperties": false
}
```

### `twoloop.node.execute`

Resolve a node's input, execute it, persist output and schedule successors.

- **Direction**: `produces+consumes`

**Payload**
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "type": "object",
  "properties": {
    "nodeExecutionId": {
      "type": "string"
    }
  },
  "required": [
    "nodeExecutionId"
  ],
  "additionalProperties": false
}
```

## Broadcast events

_No broadcast events declared yet._
