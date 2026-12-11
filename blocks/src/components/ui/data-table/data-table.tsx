import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../../lib/utils";

const tableCardVariants = cva("overflow-hidden rounded-xl border border-outline bg-card", {
  variants: { shadow: { none: "", soft: "shadow-[0_1px_2px_rgba(0,0,0,.025)]" } },
  defaultVariants: { shadow: "soft" },
});

/** Rounded bordered card that wraps a DataTable (or its empty state). */
function TableCard({ shadow, className, ...props }: React.ComponentProps<"div"> & VariantProps<typeof tableCardVariants>) {
  return <div data-slot="table-card" className={cn(tableCardVariants({ shadow }), className)} {...props} />;
}

/** Centered message used inside a TableCard when there are no rows. */
function TableEmpty({ children }: { children: React.ReactNode }) {
  return <p className="p-10 text-center text-[13px] text-ink-muted">{children}</p>;
}

export type DataTableColumn = string | { label: string; /** Hide below md. */ mobile?: boolean };

const dataTableVariants = cva("w-full border-collapse text-left", {
  variants: {
    minWidth: { none: "", sm: "min-w-[480px]", md: "min-w-[720px]", lg: "min-w-[820px]" },
  },
  defaultVariants: { minWidth: "md" },
});

export interface DataTableProps extends VariantProps<typeof dataTableVariants> {
  /** Header labels; "" = actions column. */
  columns: DataTableColumn[];
  children: React.ReactNode;
}

/** Scrollable table with the uppercase header row. Rows: `DataRow`/`DataCell`. */
function DataTable({ columns, minWidth, children }: DataTableProps) {
  return (
    <div data-slot="data-table" className="overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <table className={dataTableVariants({ minWidth })}>
        <thead>
          <tr className="border-b border-outline bg-stone/70 text-[10px] font-medium tracking-[0.09em] text-ink-muted uppercase">
            {columns.map((c, i) => {
              const col = typeof c === "string" ? { label: c, mobile: true } : { mobile: true, ...c };
              return (
                <th key={i} className={cn("h-10 px-3 py-0 align-middle font-medium sm:px-4", !col.mobile && "hidden md:table-cell")}>
                  {col.label || <span className="sr-only">Actions</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-outline">{children}</tbody>
      </table>
    </div>
  );
}

export interface DataRowProps extends Omit<React.ComponentProps<"tr">, "onClick"> {
  onClick?: () => void;
}

function DataRow({ onClick, className, ...props }: DataRowProps) {
  return <tr onClick={onClick} className={cn("group text-[12px] hover:bg-stone/50", onClick && "cursor-pointer", className)} {...props} />;
}

const dataCellVariants = cva("h-14 px-3 py-0 align-middle whitespace-nowrap sm:px-4", {
  variants: {
    /** Pairs with a `{ mobile: false }` column header. */
    hideOnMobile: { true: "hidden md:table-cell", false: "" },
    justify: { start: "", end: "text-right" },
    tone: { default: "", muted: "text-ink-muted", strong: "font-medium text-ink", mono: "font-mono text-ink-muted" },
    truncate: { none: "", sm: "max-w-[16rem] truncate", md: "max-w-[22rem] truncate", lg: "max-w-[34rem] truncate" },
  },
  defaultVariants: { hideOnMobile: false, justify: "start", tone: "default", truncate: "none" },
});

export interface DataCellProps extends React.ComponentProps<"td">, VariantProps<typeof dataCellVariants> {}

function DataCell({ hideOnMobile, justify, tone, truncate, className, ...props }: DataCellProps) {
  return <td className={cn(dataCellVariants({ hideOnMobile, justify, tone, truncate }), className)} {...props} />;
}

export { TableCard, TableEmpty, DataTable, DataRow, DataCell };
