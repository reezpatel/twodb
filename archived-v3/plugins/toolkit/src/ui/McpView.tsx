import { useMemo } from "react";
import { McpDetail, McpTable, Page, type McpRowData } from "@twodb/blocks";
import type { McpServer } from "./lib/toolkit-client.js";
import type { ToolkitData } from "./hooks/useToolkitData.js";

/**
 * MCP main view: list of registered servers (select one for detail); empty
 * state offers add. Add/edit/import live in the shell header + dialogs.
 */
export function McpView({
  data,
  active,
  onSelect,
  onEdit,
  onDelete,
}: {
  data: ToolkitData;
  active: McpServer | null;
  onSelect: (server: McpServer) => void;
  onNew: () => void;
  onEdit: (server: McpServer) => void;
  onDelete: (server: McpServer) => void;
}) {
  const sorted = useMemo(() => [...data.mcpServers].sort((a, b) => a.name.localeCompare(b.name)), [data.mcpServers]);
  const rows: McpRowData[] = sorted.map((s) => ({ id: s.id, name: s.name, enabled: s.enabled, transport: s.transport, url: s.url, scope: s.scope, agentIds: s.agentIds }));
  const byId = (id: string) => data.mcpServers.find((s) => s.id === id)!;

  if (active) {
    return (
      <Page width="narrow" padding="lg">
        <McpDetail
          name={active.name}
          url={active.url}
          transport={active.transport}
          enabled={active.enabled}
          spacesLabel={active.scope.all ? "all spaces" : active.scope.ids.map((id) => data.spaces.find((s) => s.id === id)?.name ?? id).join(", ")}
          headerNames={Object.keys(active.headers)}
          onEdit={() => onEdit(active)}
          onDelete={() => onDelete(active)}
        />
      </Page>
    );
  }
  return (
    <Page width="wide" padding="lg">
      <McpTable servers={rows} onOpen={(id) => onSelect(byId(id))} onEdit={(id) => onEdit(byId(id))} onDelete={(id) => onDelete(byId(id))} />
    </Page>
  );
}
