import { Effect } from "effect";
import * as SqlConnection from "@effect/sql/SqlConnection";
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Statement from "@effect/sql/Statement";

// A client-less `@effect/sql` template tag for building *pure* SQL fragments (twodoo's
// domain/fragment.ts pattern). Fragments are only compiled when interpolated into a real client's
// template (`sql\`... ${fragment} ...\``) inside an Effect.

const acquirer: SqlConnection.Connection.Acquirer = Effect.dieMessage("toodle: a pure SQL fragment was executed without a database client");

/** Template tag: `frag\`select ${x}\`` → Fragment. Never executes. */
export const frag: Statement.Constructor = Statement.make(acquirer, PgClient.makeCompiler(undefined), [], undefined);

/** Raw SQL text fragment (only for validated identifiers / static SQL — never user data). */
export const raw = frag.literal;

/** Join fragments with a separator, no parentheses (the default adds parens → invalid `order by (a, b)`). */
export const joinFragments = (fragments: ReadonlyArray<Fragment>, separator: string): Fragment => frag.join(separator, false)([...fragments]) as Fragment;

/** `in (...)` over a list of values; an empty list matches nothing. */
export const inList = (values: readonly string[]): Fragment =>
  values.length ? (frag`(${frag.join(", ", false)(values.map((v) => frag`${v}::text`))})` as Fragment) : frag`(select null::text where false)`;

export type Fragment = Statement.Fragment;
export type SqlClient = import("@effect/sql/SqlClient").SqlClient;
