import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Activity, Radio, Wrench } from "lucide-react";
import { AppHeaderTitle } from "../appshell/header/app-header-title";
import { InstancePageHeader, type InstanceSectionTab } from "./instance-page-chrome";
import { BroadcastsFeed, InstanceSettingsForm, InstanceToolsList, QueuesPanel } from "./instance-sections";
import { InstancesTable, McpTable, TemplatesTable } from "./connector-tables";
import { McpDetail } from "./mcp-detail";
import { AgentAccessPicker, ScopePicker } from "./scope-pickers";
import { ScopeBar } from "./scope-bar";
import { ToolGroup } from "./tool-group";

const meta = { title: "Blocks/Business/Toolkit", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

export const Tables: Story = {
  render: () => (
    <div className="grid gap-6">
      <InstancesTable
        instances={[{ id: "1", name: "Engineering", templateName: "GitHub", state: { label: "connected", tone: "success", dot: "ok" }, scope: { all: true, ids: [] }, agentIds: [], lastChecked: "2m ago" }]}
        onOpen={noop} onEdit={noop} onDelete={noop}
      />
      <TemplatesTable templates={[{ id: "gh", name: "GitHub", description: "Issues, PRs and repos", commandCount: 12, broadcastCount: 3, instanceCount: 1 }]} onConnect={noop} />
      <McpTable servers={[{ id: "m", name: "docs", enabled: true, transport: "http", url: "https://mcp.example.com/mcp", scope: { all: false, ids: ["a"] }, agentIds: ["x"] }]} onOpen={noop} onEdit={noop} onDelete={noop} />
      <InstancesTable instances={[]} onOpen={noop} onEdit={noop} onDelete={noop} />
    </div>
  ),
};

export const Scopes: Story = {
  render: () => {
    const [scope, setScope] = React.useState({ all: true, ids: [] as string[] });
    const [agents, setAgents] = React.useState<string[]>([]);
    const [open, setOpen] = React.useState(true);
    const [type, setType] = React.useState<"space" | "agent">("space");
    const [en, setEn] = React.useState(new Set(["a.get"]));
    return (
      <div className="grid max-w-3xl gap-6">
        <ScopePicker spaces={[{ id: "p", name: "Personal" }, { id: "w", name: "Work" }]} value={scope} onChange={setScope} />
        <AgentAccessPicker agents={[{ id: "a", name: "coder" }, { id: "b", name: "reviewer" }]} value={agents} onChange={setAgents} />
        <ScopeBar scopeType={type} onScopeType={setType} options={[{ id: "p", name: "Personal", enabled: 3 }]} scopeId="p" onScopeId={noop} spaceCount={2} agentCount={4} dirty saving={false} onSave={noop} onDiscard={noop} />
        <ToolGroup appName="Drive" slug="drive" open={open} onOpenChange={setOpen} enabled={en} onToggle={(keys, on) => setEn((s) => { const n = new Set(s); keys.forEach((k) => (on ? n.add(k) : n.delete(k))); return n; })} tools={[{ key: "a.get", name: "files.list", method: "GET", path: "/files", description: "List files" }, { key: "a.post", name: "files.upload", method: "POST", path: "/files", description: "Upload" }]} />
        <AppHeaderTitle title="Toolkit" subtitle="engineering" status="loading…" />
      </div>
    );
  },
};

const SECTIONS: InstanceSectionTab<"tools" | "events" | "queues">[] = [
  { id: "tools", label: "Tools", icon: <Wrench /> },
  { id: "events", label: "Broadcasts", icon: <Radio /> },
  { id: "queues", label: "Queues", icon: <Activity /> },
];

export const InstancePage: Story = {
  render: () => {
    const [section, setSection] = React.useState<"tools" | "events" | "queues">("tools");
    const [name, setName] = React.useState("");
    return (
      <div className="grid gap-6">
        <InstancePageHeader templateName="GitHub" state={{ label: "connected", tone: "success", dot: "ok" }} enabled pollEverySeconds={60} sections={SECTIONS} section={section} onSection={setSection} onEdit={noop} onCheckHealth={noop} onPollNow={noop} onDelete={noop} />
        <InstanceToolsList tools={[{ id: "t", name: "list_issues", description: "List issues", params: { repo: { type: "string", description: "owner/name", required: true }, state: { type: "enum", options: ["open", "closed"] } } }]} onRun={async () => ({ ok: true })} />
        <BroadcastsFeed live events={[{ id: "1", event: "issue.opened", payload: { n: 4 }, createdAt: new Date().toISOString() }]} />
        <QueuesPanel queues={[{ id: "q", name: "sync", pending: 3, createdAt: new Date().toISOString() }]} name={name} onNameChange={setName} onCreate={noop} onNext={noop} onDelete={noop} />
        <InstanceSettingsForm templateName="GitHub" templateDescription="Issues and PRs" instanceId="01H…" toolPrefix="engineering" scopePicker={<ScopePicker spaces={[]} value={{ all: true, ids: [] }} onChange={noop} />} agentPicker={<AgentAccessPicker agents={[]} value={[]} onChange={noop} />} enabled onEnabledChange={noop} dirty onSave={noop} />
        <McpDetail name="docs" url="https://mcp.example.com/mcp" transport="http" enabled spacesLabel="all spaces" headerNames={["Authorization"]} onEdit={noop} onDelete={noop} />
      </div>
    );
  },
};
