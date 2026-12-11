import { Badge, InstancesTable, Page, TemplatesTable, Tabs, TabsContent, TabsList, TabsTrigger, Text, type InstanceRowData, type TemplateRowData } from "@twodb/blocks";
import { useState } from "react";
import { type ConnectorInstance, type ConnectorTemplate } from "./lib/toolkit-client.js";
import type { ToolkitData } from "./hooks/useToolkitData.js";
import { InstancePage } from "./InstancePage.js";
import { instanceStatus } from "./lib/instance-status.js";
import { formatRelative } from "./lib/format.js";

type ConnectorsTab = "active" | "available";

/** Selected tab, remembered across reloads; defaults to Active. */
function useConnectorsTab(): [ConnectorsTab, (t: ConnectorsTab) => void] {
  const [tab, setTab] = useState<ConnectorsTab>(() => (localStorage.getItem("toolkit.connectors.tab") === "available" ? "available" : "active"));
  return [
    tab,
    (t) => {
      setTab(t);
      localStorage.setItem("toolkit.connectors.tab", t);
    },
  ];
}

/**
 * Connectors main view: when an instance is selected (sidebar) show its page
 * (tools / broadcasts / queues / settings); otherwise two tabs of
 * Dispatch-style tables: Active (connected instances) and Available (every template to configure).
 */
export function ConnectorsView({
  data,
  active,
  onSelect,
  onNewInstance,
  onEditInstance,
  onDeleteInstance,
}: {
  data: ToolkitData;
  active: ConnectorInstance | null;
  onSelect: (instance: ConnectorInstance) => void;
  onNewInstance: (template: ConnectorTemplate) => void;
  onEditInstance: (instance: ConnectorInstance) => void;
  onDeleteInstance: (instance: ConnectorInstance) => void;
}) {
  const [tab, onTab] = useConnectorsTab();
  if (active) return <InstancePage data={data} instance={active} onEdit={() => onEditInstance(active)} onDelete={() => onDeleteInstance(active)} />;

  const instanceRows: InstanceRowData[] = data.instances.map((i) => {
    const st = instanceStatus(i);
    return {
      id: i.id,
      name: i.name,
      templateName: data.templates.find((t) => t.id === i.templateId)?.name ?? i.templateId,
      state: { label: st.label, tone: st.tone, dot: st.dot },
      stateTitle: i.healthError ?? undefined,
      scope: i.scope,
      agentIds: i.agentIds,
      lastChecked: formatRelative(i.healthCheckedAt, "Never"),
    };
  });
  const templateRows: TemplateRowData[] = data.templates.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    commandCount: t.commands.length,
    broadcastCount: t.broadcasts.length,
    instanceCount: data.instances.filter((i) => i.templateId === t.id).length,
  }));
  const byInstance = (id: string) => data.instances.find((i) => i.id === id)!;

  return (
    <Page width="wide" padding="lg">
      <Tabs value={tab} onValueChange={(v) => onTab(v as ConnectorsTab)} className="gap-4">
        <TabsList variant="line" size="md">
          <TabsTrigger value="active">
            Active <Badge>{data.instances.length}</Badge>
          </TabsTrigger>
          <TabsTrigger value="available">
            Available <Badge>{data.templates.length}</Badge>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="active" className="grid gap-3">
          <Text variant="caption">Connected instances running in this workspace — open one for its tools, events and queues.</Text>
          <InstancesTable instances={instanceRows} onOpen={(id) => onSelect(byInstance(id))} onEdit={(id) => onEditInstance(byInstance(id))} onDelete={(id) => onDeleteInstance(byInstance(id))} />
        </TabsContent>
        <TabsContent value="available" className="grid gap-3">
          <Text variant="caption">Every connector you can configure — connect one per account or workspace.</Text>
          <TemplatesTable templates={templateRows} onConnect={(id) => onNewInstance(data.templates.find((t) => t.id === id)!)} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
