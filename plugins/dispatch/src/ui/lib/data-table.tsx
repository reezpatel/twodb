import { cn } from "@twodb/blocks";
import type { ReactNode } from "react";

export function TableCard({ children }: { children: ReactNode }) {
  return <div className="dispatch-table-card">{children}</div>;
}

export function TableEmpty({ children }: { children: ReactNode }) {
  return <p className="dispatch-table-empty">{children}</p>;
}

export function DataTable({
  columns,
  minWidth = 720,
  children,
}: {
  columns: (string | { label: string; mobile?: boolean })[];
  minWidth?: number;
  children: ReactNode;
}) {
  return (
    <div className="dispatch-table-scroll">
      <table className="dispatch-table" style={{ minWidth: minWidth || undefined }}>
        <thead>
          <tr>
            {columns.map((column, index) => {
              const normalized = typeof column === "string" ? { label: column, mobile: true } : { mobile: true, ...column };
              return (
                <th key={index} className={normalized.mobile ? undefined : "dispatch-table-optional"}>
                  {normalized.label || <span className="dispatch-sr-only">Actions</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Tr({ onClick, className, children }: { onClick?: () => void; className?: string; children: ReactNode }) {
  return (
    <tr onClick={onClick} className={cn("dispatch-table-row", onClick && "is-clickable", className)}>
      {children}
    </tr>
  );
}

export function Td({ className, hideOnMobile, children }: { className?: string; hideOnMobile?: boolean; children: ReactNode }) {
  return <td className={cn(hideOnMobile && "dispatch-table-optional", className)}>{children}</td>;
}
