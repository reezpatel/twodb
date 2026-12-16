import { Effect } from "effect";
import { frag, frag as sql, raw, type Fragment, type SqlClient } from "./fragment.js";
import type { FieldType } from "../../shared/model.js";

// ---------------------------------------------------------------------------
// Each database owns a real Postgres table `db_<uuid without dashes>` whose
// columns are named by field uuid. Identifiers are only ever built from
// validated uuids, so raw interpolation is safe. The plugin role owns its
// schema (search_path is set), so DDL on these tables is allowed.
//
// Everything below builds `@effect/sql` fragments (`sql` template results and
// `sql.identifier`) that compose into bigger templates; only the functions that
// take a `SqlClient` perform round trips. Those take the client as a parameter
// so they can run inside a caller's `sql.withTransaction`.
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function assertUuid(id: string): string {
  if (!UUID_RE.test(id)) throw new Error(`invalid uuid: ${id}`);
  return id.toLowerCase();
}

export const isUuid = (id: unknown): id is string => typeof id === "string" && UUID_RE.test(id);

export const tableName = (databaseId: string) => `db_${assertUuid(databaseId).replace(/-/g, "")}`;

/** Quoted identifier for a database's dynamic table. */
export const tableRef = (databaseId: string): Fragment => frag`${sql(tableName(databaseId))}`;

/** Quoted column reference for a field, optionally qualified by a table alias (alias is code, not input). */
export const columnRef = (fieldId: string, alias?: string): Fragment =>
  alias ? sql`${raw(`${alias}.`)}${sql(assertUuid(fieldId))}` : frag`${sql(assertUuid(fieldId))}`;

export const SQL_TYPES: Partial<Record<FieldType, string>> = {
  text: "text",
  url: "text",
  email: "text",
  phone: "text",
  select: "text",
  status: "text",
  number: "double precision",
  checkbox: "boolean",
  date: "timestamptz",
  multi_select: "text[]",
  person: "text[]",
  relation: "uuid[]",
};

export const sqlTypeOf = (type: FieldType): string | null => SQL_TYPES[type] ?? null;

// --- DDL: `alter table` cannot take bind parameters, so these are plain strings built from uuids only. ------

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const tableSql = (databaseId: string) => quote(tableName(databaseId));
const columnSql = (fieldId: string) => quote(assertUuid(fieldId));
export const tempColumnSql = (fieldId: string) => quote(`tmp_${assertUuid(fieldId).replace(/-/g, "")}`);

export const createDynamicTable = (client: SqlClient, databaseId: string) =>
  client.unsafe(`create table if not exists ${tableSql(databaseId)} (
      record_id uuid primary key references database_record(id) on delete cascade
    )`);

/**
 * Serializes database creation with structural writes to database_record.
 * SHARE ROW EXCLUSIVE conflicts with itself and with the ROW EXCLUSIVE lock taken by inserts,
 * updates and deletes. Acquiring it before inserting the database row gives concurrent foreign-key
 * DDL and record writes a consistent lock order, preventing deadlocks. Reacquiring it in the same
 * transaction is harmless.
 */
export const lockDatabaseStructure = (client: SqlClient) => client`lock table database_record in share row exclusive mode`;

export const dropDynamicTable = (client: SqlClient, databaseId: string) => client.unsafe(`drop table if exists ${tableSql(databaseId)}`);

export function addColumn(client: SqlClient, databaseId: string, fieldId: string, type: FieldType) {
  const t = sqlTypeOf(type);
  if (!t) return Effect.void;
  return client.unsafe(`alter table ${tableSql(databaseId)} add column if not exists ${columnSql(fieldId)} ${t}`);
}

export const dropColumn = (client: SqlClient, databaseId: string, fieldId: string) =>
  client.unsafe(`alter table ${tableSql(databaseId)} drop column if exists ${columnSql(fieldId)}`);

// --- DML ---------------------------------------------------------------------------------------------------------

export const ensureRow = (client: SqlClient, databaseId: string, recordId: string) =>
  Effect.asVoid(client`insert into ${tableRef(databaseId)} (record_id) values (${recordId}::uuid) on conflict do nothing`);

/** Inserts missing rows for many records in one statement (used before relation sync). */
export const ensureRows = (client: SqlClient, databaseId: string, recordIds: string[]) =>
  Effect.asVoid(client`insert into ${tableRef(databaseId)} (record_id) select unnest(${recordIds}::uuid[]) on conflict do nothing`);

export const deleteRow = (client: SqlClient, databaseId: string, recordId: string) =>
  Effect.asVoid(client`delete from ${tableRef(databaseId)} where record_id = ${recordId}::uuid`);

/** Typed SQL parameter for a value of the given field type (null-safe). */
export function typedParam(type: FieldType, value: unknown): Fragment {
  const t = sqlTypeOf(type);
  if (!t) throw new Error(`field type ${type} has no column`);
  return sql`${value === undefined ? null : value}::${raw(t)}`;
}

/** Upserts a set of column values for one record. */
export function writeValues(client: SqlClient, databaseId: string, recordId: string, values: { fieldId: string; type: FieldType; value: unknown }[]) {
  if (values.length === 0) return ensureRow(client, databaseId, recordId);
  const cols = frag.join(", ", false)(values.map((v) => columnRef(v.fieldId)));
  const params = frag.join(", ", false)(values.map((v) => typedParam(v.type, v.value)));
  const sets = frag.join(", ", false)(values.map((v) => frag`${columnRef(v.fieldId)} = excluded.${columnRef(v.fieldId)}`));
  return Effect.asVoid(client`
    insert into ${tableRef(databaseId)} (record_id, ${cols}) values (${recordId}::uuid, ${params})
    on conflict (record_id) do update set ${sets}`);
}

/** Reads a single column for every row (used for type conversion). */
export const readColumn = (client: SqlClient, databaseId: string, fieldId: string) =>
  client<{ record_id: string; value: unknown }>`
    select record_id, ${columnRef(fieldId)} as value from ${tableRef(databaseId)}
    where ${columnRef(fieldId)} is not null`;

function fromJsonb(type: FieldType, v: Fragment): Fragment {
  switch (sqlTypeOf(type)) {
    case "text":
      return sql`(${v} #>> '{}')`;
    case "double precision":
      return sql`(${v} #>> '{}')::double precision`;
    case "boolean":
      return sql`(${v} #>> '{}')::boolean`;
    case "timestamptz":
      return sql`(${v} #>> '{}')::timestamptz`;
    case "text[]":
      return sql`array(select jsonb_array_elements_text(${v}))`;
    case "uuid[]":
      return sql`array(select jsonb_array_elements_text(${v}))::uuid[]`;
    default:
      return sql`null`;
  }
}

/**
 * Replaces a column with a new type, filling it with already-converted values.
 * Done as add-temp → bulk fill from jsonb → drop old → rename, so every type
 * combination goes through the same (JS-side) conversion path.
 */
export function replaceColumn(client: SqlClient, databaseId: string, fieldId: string, newType: FieldType, rows: { record_id: string; value: unknown }[]) {
  return Effect.gen(function* () {
    const t = sqlTypeOf(newType);
    const tmpSql = tempColumnSql(fieldId);
    const tmp = sql(`tmp_${assertUuid(fieldId).replace(/-/g, "")}`);
    yield* client.unsafe(`alter table ${tableSql(databaseId)} drop column if exists ${tmpSql}`);
    if (!t) {
      yield* dropColumn(client, databaseId, fieldId);
      return;
    }
    yield* client.unsafe(`alter table ${tableSql(databaseId)} add column ${tmpSql} ${t}`);
    const filled = rows.filter((r) => r.value !== null && r.value !== undefined);
    // One bulk fill per 500 rows, sequential (ordered writes on the transaction connection).
    for (let i = 0; i < filled.length; i += 500) {
      const chunk = filled.slice(i, i + 500).map((r) => ({ id: r.record_id, val: r.value }));
      yield* client`
        update ${tableRef(databaseId)} t set ${tmp} = ${fromJsonb(newType, sql`v.val`)}
        from jsonb_to_recordset(${JSON.stringify(chunk)}::jsonb) as v(id uuid, val jsonb)
        where t.record_id = v.id`;
    }
    yield* dropColumn(client, databaseId, fieldId);
    yield* client.unsafe(`alter table ${tableSql(databaseId)} rename column ${tmpSql} to ${columnSql(fieldId)}`);
  });
}

/** Array-append for two-way relation sync: one multi-row insert + one update instead of a loop. */
export function relationAdd(client: SqlClient, databaseId: string, fieldId: string, recordIds: string[], targetId: string) {
  if (!recordIds.length) return Effect.void;
  return Effect.gen(function* () {
    yield* ensureRows(client, databaseId, recordIds);
    yield* client`
      update ${tableRef(databaseId)} set ${columnRef(fieldId)} = array_append(coalesce(${columnRef(fieldId)}, '{}'::uuid[]), ${targetId}::uuid)
      where record_id = any(${recordIds}::uuid[]) and not (${targetId}::uuid = any(coalesce(${columnRef(fieldId)}, '{}'::uuid[])))`;
  });
}

export function relationRemove(client: SqlClient, databaseId: string, fieldId: string, recordIds: string[], targetId: string) {
  if (!recordIds.length) return Effect.void;
  return Effect.asVoid(client`
    update ${tableRef(databaseId)} set ${columnRef(fieldId)} = array_remove(${columnRef(fieldId)}, ${targetId}::uuid)
    where record_id = any(${recordIds}::uuid[])`);
}
