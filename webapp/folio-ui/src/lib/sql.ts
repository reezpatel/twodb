import { codeOf, messageOf, type HostError } from "@twodb/app-kit/lib";
import type { Cell, ColumnInfo, SqlResult } from "../api/folio.ts";
import type { Host } from "../host.ts";
import { kindOf } from "./cells.ts";
import { today } from "./rows.ts";

/** The server only runs few at the same time, so those of one window wait for each other. */
const lines = new WeakMap<Host, Promise<unknown>>();
/** Runs own SQL. If others are asking, it tries again a few times. */
export function runSql(host: Host, sql: string, pause = 700): Promise<SqlResult> {
  const run = async () => {
    for (let left = 5; ; left--)
      try {
        return await host.call("folio.sql.run", { sql, today: today() });
      } catch (e) {
        if (codeOf(e) !== "folio.busy" || !left) throw e;
        await new Promise((ok) => setTimeout(ok, pause));
      }
  };
  const next = (lines.get(host) ?? Promise.resolve()).then(run, run);
  lines.set(host, next.catch(() => {}));
  return next;
}
/** What is wrong with a query, for its editor. */
export function sqlMistake(e: unknown): { text: string; at?: number } {
  const at = ((e as HostError).data as { at?: unknown } | undefined)?.at;
  const text = codeOf(e) === "folio.sql_slow" ? "The query takes too long. Look at fewer rows, or at fewer databases at once." : messageOf(e);
  return { text: text.charAt(0).toUpperCase() + text.slice(1), at: typeof at === "number" ? at : undefined };
}
export const isNumbers = (rows: readonly (Cell | null)[][], i: number) => rows.some((r) => r[i]) && rows.every((r) => !r[i] || "Number" in r[i]);

/** What one can write about a database. */
export interface SqlName {
  /** Put into the query. */
  name: string;
  about: string;
}
export function sqlNames(table: string, columns: readonly ColumnInfo[]): { columns: SqlName[]; tables: SqlName[] } {
  const there = columns.filter((c) => kindOf(c.settings) !== "Files");
  const several = there.filter((c) => ["Choices", "People", "Relation"].includes(kindOf(c.settings)));
  return {
    columns: [{ name: "id", about: "Id of the row" }, ...there.map((c) => ({ name: c.sql_name, about: c.name }))],
    tables: several.map((c) => ({ name: `${table}_${c.sql_name}`, about: kindOf(c.settings) === "Relation" ? `${c.name}: row, other` : `${c.name}: row, value` })),
  };
}
