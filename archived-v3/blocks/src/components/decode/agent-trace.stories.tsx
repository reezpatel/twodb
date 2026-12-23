import type { Meta, StoryObj } from "@storybook/react-vite";
import * as React from "react";
import { AgentTrace, type TraceSpan } from "./agent-trace";

const spans: TraceSpan[] = [
  { id: "model", label: "gpt-5", kind: "model", start: 0, end: 900, tokens: 1840, detail: "3,210 in" },
  { id: "read", label: "read_file", kind: "io", start: 900, end: 1120, detail: "src/app.ts" },
  { id: "agent", label: "reviewer", kind: "agent", start: 1120, end: 1850, attempt: 2 },
  { id: "test", label: "execute", kind: "tool", start: 1850, end: 2450, status: "error", detail: "2 failures" },
];

const meta = { title: "Blocks/Business/Decode/Agent Trace", component: AgentTrace, parameters: { layout: "padded" }, args: { spans, runId: "round 3", model: "gpt-5" } } satisfies Meta<typeof AgentTrace>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Replay: Story = { args: { autoPlay: true, showTransport: true } };
export const Selectable: Story = {
  render: () => {
    const [selected, setSelected] = React.useState<string | null>("model");
    return <AgentTrace spans={spans} selectedId={selected} onSpanSelect={(span) => setSelected(span.id)} />;
  },
};
