import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Background, Controls, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Button } from "../design-elements/atoms/button/button";
import { AgentToolsPicker } from "./agent-tools-picker";
import { ConnectorParamsForm } from "./connector-params-form";
import { ExecutionSummary, ExecutionToolbar, NodeRunDetail, type NodeRunTab } from "./execution-panels";
import { NodeConfigPanel, InfoCard } from "./node-config-panel";
import { SchemaDesigner, type SchemaNode } from "./schema-designer";
import { VariablePicker } from "./variable-picker";
import { WorkflowCanvasLayout } from "./workflow-editor-layout";
import { WorkflowEditorToolbar, WorkflowErrorBar, WorkflowSidePanel, WorkflowStepPalette } from "./workflow-editor-chrome";
import { WorkflowList } from "./workflow-list";
import { WorkflowNodeCard } from "./workflow-node-card";
import { RunStatusBadge, WorkflowStateBadge } from "./workflow-status";

const meta = { title: "Blocks/Business/Workflow", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const nodeTypes = { workflow: WorkflowNodeCard };
const nodes = [
  { id: "t", type: "workflow", position: { x: 0, y: 60 }, data: { name: "Webhook", type: "trigger", config: { kind: "webhook" } } },
  { id: "s", type: "workflow", position: { x: 300, y: 0 }, data: { name: "Transform", type: "script", status: "succeeded", attempts: 1 } },
  { id: "a", type: "workflow", position: { x: 300, y: 130 }, data: { name: "Summarise", type: "agent", status: "failed", attempts: 2 } },
  { id: "o", type: "workflow", position: { x: 600, y: 60 }, data: { name: "Result", type: "output", status: "running" } },
];
const edges = [
  { id: "1", source: "t", target: "s" },
  { id: "2", source: "t", target: "a" },
  { id: "3", source: "s", target: "o" },
];
const variables = [
  { path: "{{ $trigger.payload }}", label: "trigger · payload", type: "object", description: "Webhook body" },
  { path: "{{ $nodes.script_1.output.total }}", label: "script_1 · total", type: "number" },
];

export const List: Story = {
  render: () => (
    <div className="h-[520px]">
      <WorkflowList
        workflows={[
          { id: "1", name: "Nightly sync", nodeCount: 4, triggerKind: "cron", published: true, enabled: true, draftVersion: 3 },
          { id: "2", name: "Draft flow", nodeCount: 1, triggerKind: "manual", published: false, enabled: false, draftVersion: 1 },
        ]}
        onCreate={() => {}}
        onOpen={() => {}}
        onExecutions={() => {}}
        onDelete={() => {}}
      />
    </div>
  ),
};
export const ListEmpty: Story = {
  render: () => (
    <div className="h-[520px]">
      <WorkflowList workflows={[]} onCreate={() => {}} onOpen={() => {}} onExecutions={() => {}} onDelete={() => {}} />
    </div>
  ),
};

export const Editor: Story = {
  render: () => {
    const [name, setName] = React.useState("Nightly sync");
    return (
      <div className="h-[600px]">
        <WorkflowCanvasLayout
          toolbar={<WorkflowEditorToolbar name={name} onNameChange={setName} spaces={[{ id: "s", name: "Personal" }]} spaceId="s" onSpaceChange={() => {}} draftVersion={3} publishedVersion={2} onBack={() => {}} onSave={() => {}} onPublish={() => {}} onRun={() => {}} />}
          banner={<WorkflowErrorBar>Validation failed: missing trigger.</WorkflowErrorBar>}
          left={<WorkflowStepPalette onAdd={() => {}} />}
          right={
            <WorkflowSidePanel>
              <NodeConfigPanel kind="agent" footer={<Button variant="ghost" className="m-4">Delete step</Button>}>
                <InfoCard title="Research agent" rows={[{ label: "Model", value: "claude-sonnet" }, { label: "Runtime", value: "runner-1:/work" }]} />
              </NodeConfigPanel>
            </WorkflowSidePanel>
          }
        >
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView>
            <Background />
            <Controls />
          </ReactFlow>
        </WorkflowCanvasLayout>
      </div>
    );
  },
};

export const Execution: Story = {
  render: () => {
    const [tab, setTab] = React.useState<NodeRunTab>("output");
    const [sel, setSel] = React.useState(true);
    return (
      <div className="h-[600px]">
        <WorkflowCanvasLayout
          toolbar={<ExecutionToolbar shortId="a1b2c3d4" version={3} createdAt={new Date().toISOString()} status="running" active onBack={() => {}} onCancel={() => {}} onRetry={() => {}} />}
          right={
            <WorkflowSidePanel width="lg" className="flex flex-col">
              {sel ? (
                <NodeRunDetail name="Summarise" type="agent" attempts={2} status="failed" tab={tab} onTabChange={setTab} error={{ message: "timeout" }} value={{ text: "hello" }} footer={<Button variant="ghost" className="mt-4" onClick={() => setSel(false)}>Back to summary</Button>} />
              ) : (
                <ExecutionSummary trigger={{ payload: 1 }} variables={{ script_1: { total: 3 } }} output={null} />
              )}
            </WorkflowSidePanel>
          }
        >
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} nodesDraggable={false} fitView>
            <Background />
          </ReactFlow>
        </WorkflowCanvasLayout>
      </div>
    );
  },
};

export const Badges: Story = {
  render: () => (
    <div className="flex flex-wrap gap-2 p-6">
      <RunStatusBadge status="succeeded" /><RunStatusBadge status="failed" /><RunStatusBadge status="running" /><RunStatusBadge status="cancelled" />
      <WorkflowStateBadge published enabled /><WorkflowStateBadge published enabled={false} /><WorkflowStateBadge published={false} enabled={false} />
    </div>
  ),
};

export const Pickers: Story = {
  render: () => {
    const [tools, setTools] = React.useState<string[] | undefined>(undefined);
    const [params, setParams] = React.useState<Record<string, unknown>>({});
    const [schema, setSchema] = React.useState<SchemaNode>({ type: "object", properties: { total: { type: "number", description: "Sum" } }, required: ["total"] });
    return (
      <div className="grid max-w-md gap-4 p-6">
        <VariablePicker variables={variables} onPick={() => {}} />
        <AgentToolsPicker catalog={[{ name: "read_file", description: "Read a file" }, { name: "web_search", description: "Search the web" }]} inherited={["read_file"]} value={tools} onChange={setTools} />
        <ConnectorParamsForm
          commandName="list_issues"
          params={{ repo: { type: "string", required: true, description: "owner/name" }, limit: { type: "number" }, state: { type: "string", options: ["open", "closed"] }, draft: { type: "boolean" } }}
          variables={variables}
          value={params}
          onChange={setParams}
        />
        <SchemaDesigner value={schema} onChange={setSchema} />
      </div>
    );
  },
};
