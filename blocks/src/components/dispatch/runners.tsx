import { Terminal, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Alert } from "../design-elements/atoms/alert/alert";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { MenuButton } from "../design-elements/atoms/menu-button/menu-button";
import { DataCell, DataRow, DataTable, TableCard, TableEmpty } from "../design-elements/atoms/data-table/data-table";
import { EmptyState } from "../ui/empty-state/empty-state";
import { PageHeader } from "../ui/page-header/page-header";
import { StatusDot } from "../analytics/stat-widget";

/** What the runners table needs; the host maps its own runner type onto this. */
export interface RunnerRowData {
  id: string;
  name: string;
  status: "online" | "offline";
  /** e.g. "linux/amd64". */
  platform: string;
  /** Agent version. */
  agent: string;
  /** Already formatted, e.g. "2 min ago" or "Never connected". */
  lastSeen: string;
}

export interface RunnersTableProps {
  runners: RunnerRowData[];
  busy?: boolean;
  onExec: (runner: RunnerRowData) => void;
  onDelete: (runner: RunnerRowData) => void;
}

/** Runner status, host metadata, and quick actions. */
export function RunnersTable({ runners, busy = false, onExec, onDelete }: RunnersTableProps) {
  return (
    <TableCard>
      {!runners.length ? (
        <TableEmpty>No runners yet.</TableEmpty>
      ) : (
        <DataTable columns={["Name", "Status", { label: "Platform", mobile: false }, { label: "Agent", mobile: false }, { label: "Last seen", mobile: false }, ""]}>
          {runners.map((r) => (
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
              <DataCell hideOnMobile tone="muted">{r.platform}</DataCell>
              <DataCell hideOnMobile tone="muted">{r.agent}</DataCell>
              <DataCell hideOnMobile tone="muted">{r.lastSeen}</DataCell>
              <DataCell justify="end">
                <div className="flex justify-end gap-1">
                  <Button size="xs" variant="secondary" disabled={r.status !== "online"} onClick={() => onExec(r)}>
                    <Terminal />
                    <span className="hidden sm:inline">Exec</span>
                  </Button>
                  <MenuButton
                    size="iconSm"
                    disabled={busy}
                    aria-label={`Actions for ${r.name}`}
                    items={[{ id: "remove", label: "Remove", icon: <Trash2 />, destructive: true, onSelect: () => onDelete(r) }]}
                  />
                </div>
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      )}
    </TableCard>
  );
}

export interface RunnersPageProps extends RunnersTableProps {
  /** When set, the page is the details view of the runner with this name. */
  name?: string;
  error?: string | null;
  /** Primary page action, e.g. "Add runner". */
  actions?: ReactNode;
  /** Rendered after the table, e.g. the exec dialog. */
  children?: ReactNode;
}

/** The runners page: all runners, or with `name` the details of one registered execution host. */
export function RunnersPage({ name, error, actions, children, runners, ...table }: RunnersPageProps) {
  return (
    <section aria-label="Runners">
      <PageHeader
        title={name || "Runners"}
        description={name ? "One registered execution host." : "Machines available for commands and jobs."}
        actions={actions}
      />
      {error ? <Alert tone="danger" className="mb-4">{error}</Alert> : null}
      {name && !runners.length ? (
        <EmptyState title={`No runner named “${name}” is registered in this workspace.`} />
      ) : (
        <RunnersTable runners={runners} {...table} />
      )}
      {children}
    </section>
  );
}
