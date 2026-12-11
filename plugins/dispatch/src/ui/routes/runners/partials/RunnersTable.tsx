import { Terminal, Trash2 } from "lucide-react";
import { Badge, Button, DataCell, DataRow, DataTable, StatusDot, TableCard, TableEmpty } from "@twodb/blocks";
import type { Runner } from "../../../lib/dispatch-client.js";
import { formatRelative } from "../../../lib/format.js";

export interface RunnersTableProps {
  runners: Runner[];
  busy: boolean;
  onExec: (r: Runner) => void;
  onDelete: (r: Runner) => void;
}

/** Runner status, host metadata, and quick actions. */
export function RunnersTable(props: RunnersTableProps) {
  return (
    <TableCard>
      {!props.runners.length ? (
        <TableEmpty>No runners yet.</TableEmpty>
      ) : (
        <DataTable
          columns={["Name", "Status", { label: "Platform", mobile: false }, { label: "Agent", mobile: false }, { label: "Last seen", mobile: false }, ""]}
        >
          {props.runners.map((r) => {
            const meta = r.meta ?? {};
            return (
              <DataRow key={r.id}>
                <DataCell tone="strong">
                  <span className="flex items-center gap-2.5">
                    <StatusDot tone={r.status === "online" ? "ok" : "idle"} />
                    {r.name}
                  </span>
                </DataCell>
                <DataCell>
                  <Badge tone={r.status === "online" ? "success" : "neutral"}>{r.status}</Badge>
                </DataCell>
                <DataCell hideOnMobile tone="muted">
                  {String(meta.os ?? "?")}/{String(meta.arch ?? "?")}
                </DataCell>
                <DataCell hideOnMobile tone="muted">
                  {String(meta.version ?? "?")}
                </DataCell>
                <DataCell hideOnMobile tone="muted">
                  {r.lastSeenAt ? formatRelative(r.lastSeenAt) : "Never connected"}
                </DataCell>
                <DataCell justify="end">
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="secondary" disabled={r.status !== "online"} onClick={() => props.onExec(r)}>
                      <Terminal />
                      <span className="hidden sm:inline">Exec</span>
                    </Button>
                    <Button size="sm" variant="ghost" disabled={props.busy} onClick={() => props.onDelete(r)}>
                      <Trash2 />
                      <span className="sr-only sm:not-sr-only">Remove</span>
                    </Button>
                  </div>
                </DataCell>
              </DataRow>
            );
          })}
        </DataTable>
      )}
    </TableCard>
  );
}
