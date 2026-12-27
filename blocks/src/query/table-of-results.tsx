import * as React from "react";
import { cn } from "../utils";

export interface ResultTableProps {
  label: string;
  columns: readonly { name: string; align?: "start" | "end" }[];
  /** Without a value: an empty cell. */
  rows: readonly (readonly React.ReactNode[])[];
}
/** So many rows are drawn at first. */
const FIRST = 100;
/** What a query gave, only to read. It scrolls by itself, also with the keyboard. */
export function ResultTable({ label, columns, rows }: ResultTableProps) {
  const [all, setAll] = React.useState(false);
  const shown = all ? rows : rows.slice(0, FIRST);
  return (
    <div data-slot="result-table" className="typ-body min-w-0 rounded-[8px] border border-outline ">
      <div role="region" aria-label={label} tabIndex={0} className="max-h-96 overflow-auto rounded-[8px] outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]">
        <table className="typ-body w-full border-separate border-spacing-0 ">
          <thead>
            <tr>
              {columns.map((c, i) => <th key={i} scope="col" className={cn("typ-body-bold sticky top-0 z-10 border-b border-outline bg-elevation-3 px-3 py-2 whitespace-nowrap", c.align === "end" ? "text-right" : "text-left")}>{c.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className="hover:bg-ink/[0.03]">
                {r.map((cell, j) => <td key={j} className={cn("max-w-80 border-b border-outline px-3 py-1.5 align-top leading-5 [overflow-wrap:anywhere] whitespace-pre-wrap", columns[j]?.align === "end" && "text-right tabular-nums")}>{cell}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length < rows.length ? <button type="button" onClick={() => setAll(true)} className="typ-body w-full px-3 py-2 text-left outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]">Show all {rows.length.toLocaleString("en")} rows</button> : null}
      </div>
    </div>
  );
}
