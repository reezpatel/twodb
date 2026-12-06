import { Effect } from "effect";
import * as SqlConnection from "@effect/sql/SqlConnection";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Statement from "@effect/sql/Statement";

// ---------------------------------------------------------------------------
// A client-less `@effect/sql` template tag for building *pure* SQL fragments.
//
// Fragments in `@effect/sql` are just segment lists; they only turn into a
// round trip when a `Statement` is yielded. Domain code (formula / filter /
// field-expr compilers, dynamic-table helpers) composes fragments outside of
// any Effect, then repository code interpolates them into a real client's
// template (`sql\`... ${fragment} ...\``), where they are compiled with the
// live pg compiler. The tag is bound to the pg compiler + a fail-fast acquirer
// so an accidentally-executed fragment fails loudly instead of doing nothing.
// ---------------------------------------------------------------------------

const acquirer: SqlConnection.Connection.Acquirer = Effect.dieMessage("two-draw: a pure SQL fragment was executed without a database client");

/** Template tag: `frag\`select ${x}\`` → Fragment. Never executes. */
export const frag: Statement.Constructor = Statement.make(acquirer, PgClient.makeCompiler(undefined), [], undefined);

/** Raw SQL text fragment (only for validated identifiers / static SQL — never user data). */
export const raw = frag.literal;

/** `in (...)` over a list of values cast to `type` (e.g. "uuid"); an empty list matches nothing (`in (select null where false)`). */
export const inList = (values: ReadonlyArray<unknown>, type: string = "text"): Fragment =>
  values.length
    ? (frag`(${frag.join(", ", false)(values.map((v) => frag`${v}::${frag.literal(type)}`))})` as Fragment)
    : frag`(select null::${frag.literal(type)} where false)`;

export type Fragment = Statement.Fragment;
export type SqlClient = import("@effect/sql/SqlClient").SqlClient;
