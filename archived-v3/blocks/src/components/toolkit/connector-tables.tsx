import { Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { Badge } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { StatusDot } from "../analytics/stat-widget";
import { DataCell, DataRow, DataTable, TableCard, TableEmpty } from "../design-elements/atoms/data-table/data-table";
import { agentsLabel, scopeLabel, type ConnectionState, type ScopeValue } from "./toolkit-types";

export interface InstanceRowData {
  id: string;
  name: string;
  templateName: string;
  state: ConnectionState;
  stateTitle?: string;
  scope: ScopeValue;
  agentIds: string[];
  lastChecked: string;
}

export interface InstancesTableProps {
  instances: InstanceRowData[];
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
}

/** Table of configured connector instances. */
function InstancesTable({ instances, onOpen, onEdit, onDelete }: InstancesTableProps) {
  return (
    <TableCard>
      {!instances.length ? (
        <TableEmpty>No connected instances yet — configure one from the available connectors below.</TableEmpty>
      ) : (
        <DataTable
          minWidth="md"
          columns={["Name", "Status", { label: "Connector", mobile: false }, { label: "Spaces", mobile: false }, { label: "Agents", mobile: false }, { label: "Last checked", mobile: false }, ""]}
        >
          {instances.map((i) => (
            <DataRow key={i.id} onClick={() => onOpen(i.id)}>
              <DataCell tone="strong">
                <span className="flex items-center gap-2.5">
                  <StatusDot tone={i.state.dot} />
                  {i.name}
                </span>
              </DataCell>
              <DataCell>
                <span title={i.stateTitle}>
                  <Badge tone={i.state.tone}>{i.state.label}</Badge>
                </span>
              </DataCell>
              <DataCell hideOnMobile>
                <Badge>{i.templateName}</Badge>
              </DataCell>
              <DataCell hideOnMobile tone="muted">{scopeLabel(i.scope)}</DataCell>
              <DataCell hideOnMobile tone="muted">{agentsLabel(i.agentIds)}</DataCell>
              <DataCell hideOnMobile tone="muted">{i.lastChecked}</DataCell>
              <DataCell justify="end">
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button size="sm" variant="secondary" onClick={() => onEdit(i.id)}>
                    <Settings2 />
                    <span className="hidden sm:inline">Configure</span>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onDelete(i.id)}>
                    <Trash2 />
                    <span className="sr-only sm:not-sr-only">Remove</span>
                  </Button>
                </div>
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      )}
    </TableCard>
  );
}

export interface TemplateRowData {
  id: string;
  name: string;
  description: string;
  commandCount: number;
  broadcastCount: number;
  instanceCount: number;
}

/** Table of every connector template that can be configured. */
function TemplatesTable({ templates, onConnect }: { templates: TemplateRowData[]; onConnect: (id: string) => void }) {
  return (
    <TableCard>
      {!templates.length ? (
        <TableEmpty>No connectors available.</TableEmpty>
      ) : (
        <DataTable minWidth="md" columns={["Connector", { label: "Description", mobile: false }, { label: "Tools", mobile: false }, { label: "Broadcasts", mobile: false }, "Instances", ""]}>
          {templates.map((t) => (
            <DataRow key={t.id}>
              <DataCell tone="strong">{t.name}</DataCell>
              <DataCell hideOnMobile tone="muted" truncate="lg">
                <span title={t.description}>{t.description}</span>
              </DataCell>
              <DataCell hideOnMobile tone="muted">{t.commandCount}</DataCell>
              <DataCell hideOnMobile tone="muted">{t.broadcastCount || "—"}</DataCell>
              <DataCell>{t.instanceCount ? <Badge tone="success">{`${t.instanceCount} connected`}</Badge> : <span className="text-ink-muted">—</span>}</DataCell>
              <DataCell justify="end">
                <Button size="sm" variant="secondary" onClick={() => onConnect(t.id)}>
                  <Plus />
                  <span className="hidden sm:inline">Connect</span>
                </Button>
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      )}
    </TableCard>
  );
}

export interface McpRowData {
  id: string;
  name: string;
  enabled: boolean;
  transport: string;
  url: string;
  scope: ScopeValue;
  agentIds: string[];
}

/** Table of registered MCP servers. */
function McpTable({ servers, onOpen, onEdit, onDelete }: { servers: McpRowData[]; onOpen: (id: string) => void; onEdit: (id: string) => void; onDelete: (id: string) => void }) {
  return (
    <TableCard>
      {!servers.length ? (
        <TableEmpty>No MCP servers yet — add one or import your editor's mcpServers JSON.</TableEmpty>
      ) : (
        <DataTable
          minWidth="lg"
          columns={["Name", "Status", { label: "Transport", mobile: false }, { label: "URL", mobile: false }, { label: "Spaces", mobile: false }, { label: "Agents", mobile: false }, ""]}
        >
          {servers.map((s) => (
            <DataRow key={s.id} onClick={() => onOpen(s.id)}>
              <DataCell tone="strong" className="font-mono">
                <span className="flex items-center gap-2.5">
                  <StatusDot tone={s.enabled ? "ok" : "idle"} />
                  {s.name}
                </span>
              </DataCell>
              <DataCell>
                <Badge tone={s.enabled ? "success" : "neutral"}>{s.enabled ? "enabled" : "disabled"}</Badge>
              </DataCell>
              <DataCell hideOnMobile>
                <Badge>{s.transport}</Badge>
              </DataCell>
              <DataCell hideOnMobile tone="mono" truncate="md">
                <span title={s.url}>{s.url}</span>
              </DataCell>
              <DataCell hideOnMobile tone="muted">{scopeLabel(s.scope)}</DataCell>
              <DataCell hideOnMobile tone="muted">{agentsLabel(s.agentIds)}</DataCell>
              <DataCell justify="end">
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button size="sm" variant="secondary" onClick={() => onEdit(s.id)}>
                    <Pencil />
                    <span className="hidden sm:inline">Edit</span>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onDelete(s.id)}>
                    <Trash2 />
                    <span className="sr-only sm:not-sr-only">Remove</span>
                  </Button>
                </div>
              </DataCell>
            </DataRow>
          ))}
        </DataTable>
      )}
    </TableCard>
  );
}

export { InstancesTable, TemplatesTable, McpTable };
