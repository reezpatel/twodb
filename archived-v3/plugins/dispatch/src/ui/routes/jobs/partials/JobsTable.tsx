import { Badge, DataCell, DataRow, DataTable, TableCard, TableEmpty } from "@twodb/blocks";
import type { Job } from "../../../lib/dispatch-client.js";
import { formatRelative } from "../../../lib/format.js";

export interface JobsTableProps {
  jobs: Job[];
  onOpen: (id: string) => void;
}

/** Dumb job table — one row per job, click to open detail. */
export function JobsTable(props: JobsTableProps) {
  return (
    <TableCard>
      {!props.jobs.length ? (
        <TableEmpty>No jobs yet.</TableEmpty>
      ) : (
        <DataTable columns={["Command", "Runner", { label: "Resource", mobile: false }, "Status", { label: "Exit", mobile: false }, "Started"]}>
          {props.jobs.map((j) => (
            <DataRow key={j.id} onClick={() => props.onOpen(j.id)}>
              <DataCell tone="strong" truncate="sm" className="font-mono">{j.command}</DataCell>
              <DataCell>{j.runnerName ?? j.runnerId}</DataCell>
              <DataCell hideOnMobile tone="muted">
                {j.resourceId ?? "—"}
              </DataCell>
              <DataCell>
                <Badge tone={j.status === "running" ? "info" : j.status === "completed" ? "success" : j.status === "failed" ? "danger" : "neutral"}>
                  {j.status}
                </Badge>
              </DataCell>
              <DataCell hideOnMobile tone="mono">
                {j.exitCode ?? "—"}
              </DataCell>
              <DataCell tone="muted">{formatRelative(j.startedAt)}</DataCell>
            </DataRow>
          ))}
        </DataTable>
      )}
    </TableCard>
  );
}
