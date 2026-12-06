# Effect handlers, plugin-owned SQL, migrations, and tenancy

## Domain-first handler authoring

Handlers are functions from `unknown` input to an Effect. Register them under stable dotted names in `src/server/main.ts`. The SDK provides `CurrentInvocation`, `PluginDatabase` (when configured), and `PluginClient`.

Use Effect Schema for both request and response boundaries. The demo currently decodes inputs and constructs typed output objects, but transport `payload`/`success` are `Schema.Unknown`; **registration does not automatically generate a per-method runtime contract**. Keep your domain schemas close to the handlers and test invalid inputs and outputs.

A reusable handler skeleton:

```ts
import { Effect, Schema } from "effect";
import { CurrentInvocation, HostError, PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";

class CreateItemInput extends Schema.Class<CreateItemInput>("CreateItemInput")({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
}) {}

const invalidInput = new HostError({
  code: "invalid_input",
  message: "Invalid plugin input",
  retryable: false,
});

export const createItem = (input: unknown) =>
  Effect.gen(function* () {
    const body = yield* Schema.decodeUnknown(CreateItemInput)(input).pipe(Effect.mapError(() => invalidInput));
    const invocation = yield* CurrentInvocation;

    const host = yield* PluginClient;
    if (!invocation.actor.spaceFilter.allows(body.spaceId) || !(yield* host.spaces.validate(body.spaceId))) {
      return yield* new HostError({
        code: "space_forbidden",
        message: "Space is not active in this workspace",
        retryable: false,
      });
    }

    const sql = yield* PluginDatabase;
    const id = crypto.randomUUID();
    yield* sql`insert into items (
    id, workspace_id, space_id, title, created_at
  ) values (
    ${id}, ${invocation.actor.workspaceId}, ${body.spaceId},
    ${body.title}, now()
  )`;

    // Return a schema-constructed DTO; do not return arbitrary pg rows.
    return { id, workspaceId: invocation.actor.workspaceId, spaceId: body.spaceId, title: body.title };
  }).pipe(
    Effect.mapError((error) =>
      error instanceof HostError ? error : new HostError({ code: "item_create_failed", message: "Unable to create item", retryable: true }),
    ),
  );
```

Register it:

```ts
import { readPluginBootstrap, runPlugin, pluginDatabaseLayer } from "@twodb/plugin-sdk/server";
import { Effect, Layer } from "effect";
import { runMigrations } from "../migrations.js";

const bootstrap = await readPluginBootstrap();
const runtimeLayer = Layer.mergeAll(pluginDatabaseLayer(bootstrap));
await Effect.runPromise(Effect.scoped(runMigrations().pipe(Effect.provide(runtimeLayer))));
await runPlugin({
  definition: {
    id: "acme-notes",
    version: "1.0.0",
    handlers: { "items.create": createItem },
  },
});
```

In the demo this entry is built to `dist/server.js`. `runPlugin()` reads bootstrap again; do not replace it with a manually supplied actor from request JSON. If you use additional Effect layers, pass `layer` to `runPlugin` as well as supplying any layer needed by startup migrations.

## Handler conventions

- Accept `unknown`; never type the incoming argument as a trusted DTO before decoding.
- Use `CurrentInvocation` for workspace, actor, selected Spaces, and caller information. Never accept those as authoritative payload fields.
- Use parameterized Effect SQL templates. Do not interpolate tenant IDs, object keys, or user strings into SQL source text.
- Construct response DTOs explicitly. Normalize dates and PostgreSQL numeric types; do not leak driver-specific rows accidentally.
- Return `HostError` for expected domain/transport failures. Use stable codes such as `invalid_input`, `space_forbidden`, `note_not_found`, and meaningful `retryable` values.
- Avoid logging payloads, tokens, signed proofs, database URLs, or user content by default. Current raw-cause propagation is not a safe public diagnostic contract.
- Bound work. The console's invocation deadline is about 30 seconds, but the handler is not automatically interrupted at that timestamp. Add Effect timeouts around external operations and clean up resources with scoped/acquiring APIs.
- Do not start detached background jobs in request handlers. No durable plugin job scheduler is part of protocol v1.
- Assume methods may be retried. Make mutations idempotent where practical and use transactions for multi-write invariants.

## Workspace + Space tenancy

A `WorkspaceActor` contains:

- `kind`: `user`, `automation`, or `system`;
- `userId`: nullable (system readiness has no user);
- `workspaceId`;
- `spaceFilter`: `all` or `selected` with IDs;
- `authzVersion` (currently `"v1"` from the console).

`SpaceFilter.all` allows every Space in the workspace. `SpaceFilter.selected(ids)` allows only listed IDs; selected `[]` denies every ID through `.allows()`. At the current HTTP boundary, however, an omitted or empty `spaceIds` array becomes `SpaceFilter.all`. Clients must send the intended selected IDs, and a future host API should provide an unambiguous empty-selection representation if needed.

### Required data rules

1. Every tenant-owned row includes at least `workspace_id` and normally `space_id`.
2. Every read/update/delete filters by `workspace_id`; do not fetch by bare ID and assume IDs are unguessable authorization.
3. Apply `spaceFilter` to list queries. For `selected`, use an SQL array predicate only when IDs are non-empty; return no rows for empty selection.
4. On create/update, call `spaceFilter.allows(spaceId)` **and** make sure the Space belongs to the current workspace. Host membership validation validates only IDs supplied in the invocation's selected filter, not an arbitrary `spaceId` inside the method payload.
5. For `SpaceFilter.all`, a payload-supplied `spaceId` is not validated by initial membership checks. Request `spaces.validate` and require `yield* host.spaces.validate(spaceId)`, as the demo does. The host checks the Space against console SQLite and the signed workspace/filter; the plugin role does not read console tables.
6. For attachment/object/domain references, authorize the owning record using workspace and Space before returning data or a presigned URL. The demo's `notes.attachmentLink` checks workspace and applies `spaceFilter` to the owning note before presigning.
7. Decide role policy (`owner`, `admin`, `member`) explicitly. Invocation carries user kind but not the member role. No host method currently exposes role to the plugin, so do not claim role-based administration unless an authenticated host contract supplies it.

Example list shape:

```ts
const rows =
  filter.kind === "all"
    ? yield *
      sql`select * from items
      where workspace_id = ${invocation.actor.workspaceId}
      order by created_at desc`
    : filter.ids.length
      ? yield *
        sql`select * from items
        where workspace_id = ${invocation.actor.workspaceId}
          and space_id = any(${filter.ids})
        order by created_at desc`
      : [];
```

## Plugin-owned PostgreSQL schema

When `resources.database` is true, the host creates/reuses a role and schema derived from the plugin ID and sends a plugin-specific connection URL. `PluginDatabase` is an alias of `PgClient.PgClient`, and `pluginDatabaseLayer(bootstrap)` supplies it. Unqualified table names resolve through the role's `search_path`.

Do not:

- use `POSTGRES_ADMIN_URL` in plugin code;
- create arbitrary databases/roles/extensions from a plugin;
- query console SQLite, other plugin schemas, or shared control-plane tables;
- assume the schema flag alone blocks database access;
- store workspace/Space isolation solely in a database role—the role is per **plugin**, not per workspace.

The current provisioning model is a PostgreSQL schema boundary, not a complete hostile-tenant sandbox. Review database privileges and resource limits separately.

## Effect SQL migrations

The demo uses `Migrator.fromRecord` and `Migrator.make`:

```ts
import { Effect } from "effect";
import { Migrator } from "@effect/sql";
import { PluginDatabase } from "@twodb/plugin-sdk/server";

export const Migrations = Migrator.fromRecord({
  "0001_items": Effect.gen(function* () {
    const sql = yield* PluginDatabase;
    yield* sql`create table if not exists items (
      id text primary key,
      workspace_id text not null,
      space_id text not null,
      title text not null,
      created_at timestamptz not null
    )`;
    yield* sql`create index if not exists items_workspace_space_idx
      on items (workspace_id, space_id, created_at desc)`;
  }),
});

export function runMigrations() {
  return Migrator.make({})({
    loader: Migrations,
    table: "acme_notes_migrations",
  });
}
```

The demo calls its migration table `demo_migrations`. Use a plugin-specific table name even though each plugin has its own schema. Migrations run at process startup **before the RPC socket is served**, so readiness includes successful migration. A failing/slow migration fails readiness; a migration taking longer than the 10-second readiness window can leave process cleanup issues in the current supervisor.

Migration guidance:

- Never rewrite an applied migration. Add a new monotonically named migration.
- Prefer additive, backward-compatible changes; deployment and old/new process overlap are not orchestrated.
- Test from an empty schema and from the previous released migration state.
- Avoid unbounded locks/rewrites on large tables. Set deliberate lock/statement timeouts for production migrations.
- Make startup safe to retry. Do not assume the installer has a separate exactly-once migration transaction across host and plugin state.
- Back up and rehearse restore/rollback. There is no automatic downgrade or hot upgrade support.

## Transactions and side effects

A database insert, S3 write, preference update, and notification are not one distributed transaction. The demo's `notes.create` intentionally shows the seams but can leave an attachment if a later insert fails, or a stored note if preference/notification fails. Production-quality plugins should choose and document consistency semantics:

- group SQL mutations in a database transaction;
- create idempotency keys for retried methods;
- defer nonessential notifications until the authoritative commit;
- record pending object cleanup/outbox work rather than assuming rollback across services;
- return the committed state only after required writes succeed;
- test failures between each side effect.
