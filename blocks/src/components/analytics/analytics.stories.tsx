import type { Meta, StoryObj } from "@storybook/react-vite";
import { ActivityHeatmap, type DailyCalls } from "./activity-heatmap";
import { CallsWidget, CostWidget, ErrorsWidget, LatencyWidget, ModelShareWidget, SuccessRateWidget, TokensWidget, ToolCallsWidget, type UsageRow } from "./analytics-widgets";
import { QuotaBar, QuotaBlocks } from "./quota-meter";
import { QuotaConnectionEntry, QuotaDetailList, type QuotaWindow } from "./quota-list";
import { BigNumber, Delta, StatRow, StatWidget, StatusDot } from "./stat-widget";
import { ProviderLogo } from "../router/provider-logo";
import { ProviderQuotaBoard } from "../router/provider-quota-board";
import { ModelList } from "../router/model-list";
import { DetailFooter, DetailNote, DetailRow, DetailSection } from "../router/detail-panel";
import { Button } from "../design-elements/atoms/button/button";
import { CheckboxList } from "../ui/form/checkbox-list";
import * as React from "react";

const meta = { title: "Blocks/Business/Analytics", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const rows: UsageRow[] = [
  { groupId: "c1", model: "claude-sonnet", calls: 120, completed: 110, failed: 10, inputTokens: 900_000, outputTokens: 300_000, avgLatencyMs: 1800, p95LatencyMs: 5200 },
  { groupId: "c1", model: "gpt-5", calls: 40, completed: 40, failed: 0, inputTokens: 200_000, outputTokens: 80_000, avgLatencyMs: 900, p95LatencyMs: 2100 },
  { groupId: "c2", model: "gemini-pro", calls: 15, completed: 12, failed: 3, inputTokens: 50_000, outputTokens: 10_000, avgLatencyMs: 2400, p95LatencyMs: 4000 },
];
const buckets: DailyCalls[] = Array.from({ length: 120 }, (_, i) => ({
  day: new Date(Date.now() - i * 86400000).toISOString().slice(0, 10),
  calls: (i * 7) % 23,
  completed: (i * 7) % 23,
  failed: i % 13 === 0 ? 2 : 0,
}));
const windows: QuotaWindow[] = [
  { id: "1", label: "5h window", unit: "percent", used: 72, total: null, resetAt: new Date(Date.now() + 3 * 3600e3).toISOString() },
  { id: "2", label: "weekly", unit: "percent", used: 35, total: null, resetAt: new Date(Date.now() + 3 * 86400e3).toISOString() },
  { id: "3", label: "credits", unit: "usd", used: 12.5, total: 50, resetAt: null },
];

const Tile = ({ children }: { children: React.ReactNode }) => <div className="h-56 overflow-hidden rounded-[10px] border border-outline">{children}</div>;

export const Widgets: Story = {
  render: () => (
    <div className="grid max-w-5xl grid-cols-3 gap-3">
      <Tile><TokensWidget rows={rows} /></Tile>
      <Tile><CostWidget rows={rows} prices={() => ({ input: 3, output: 15 })} /></Tile>
      <Tile><SuccessRateWidget rows={rows} /></Tile>
      <Tile><LatencyWidget rows={rows} /></Tile>
      <Tile><ErrorsWidget rows={rows} /></Tile>
      <Tile><ModelShareWidget rows={rows} /></Tile>
      <div className="col-span-3 h-64 overflow-hidden rounded-[10px] border border-outline"><CallsWidget buckets={buckets} /></div>
      <div className="col-span-3 h-56 overflow-hidden rounded-[10px] border border-outline"><ToolCallsWidget tools={[{ name: "read_file", calls: 40, failed: 1 }, { name: "bash", calls: 18, failed: 0 }]} /></div>
    </div>
  ),
};

export const Primitives: Story = {
  render: () => (
    <div className="grid max-w-md gap-4">
      <StatWidget title="Example" meta="24h">
        <BigNumber unit="tokens">1.2M</BigNumber>
        <Delta value={12} /> <Delta value={4} good="down" />
        <dl className="mt-3 grid gap-2"><StatRow value="42"><StatusDot tone="ok" pulse />ok</StatRow><StatRow value="3"><StatusDot tone="err" />errors</StatRow></dl>
      </StatWidget>
      <QuotaBlocks ratio={0.3} /><QuotaBlocks ratio={0.65} /><QuotaBlocks ratio={0.95} />
      <QuotaBar ratio={0.3} /><QuotaBar ratio={0.9} />
      <ActivityHeatmap buckets={buckets} weeks={20} />
    </div>
  ),
};

export const Quotas: Story = {
  render: () => (
    <div className="grid max-w-md gap-6">
      <QuotaConnectionEntry name="claude-pro" logo={<ProviderLogo provider="claude-code" />} providerLabel="Claude Code" windows={windows} />
      <QuotaDetailList windows={[...windows, { id: "4", label: "balance", unit: "usd", used: 7.2, total: null, resetAt: null }]} />
      <div className="h-80 rounded-[10px] border border-outline">
        <ProviderQuotaBoard
          connections={[{ id: "a", name: "claude-pro", provider: "claude-code", windows }, { id: "b", name: "gemini", provider: "google", windows: [windows[1]!] }]}
          providerLabel={(p) => p}
          renderLogo={(p) => <ProviderLogo provider={p} />}
          onFetch={() => {}}
        />
      </div>
    </div>
  ),
};

export const ConnectionDetails: Story = {
  render: () => (
    <div className="flex h-[520px] max-w-md flex-col rounded-[10px] border border-outline bg-card pt-4">
      <DetailNote tone="success">Connected — 12 models</DetailNote>
      <div className="mt-4"><DetailRow label="Base URL" value={<code className="font-mono text-[12px]">https://api.anthropic.com</code>} /><DetailRow label="Created" value="2025-01-02" /></div>
      <DetailSection title="Models" layout="fill" action={<Button size="sm" variant="ghost">Refresh</Button>}>
        <ModelList
          models={[
            { modelId: "claude-sonnet-4", displayName: "Claude Sonnet 4", contextWindow: 200000, thinking: true, thinkingLevel: ["high"], costInput: 3, costOutput: 15 },
            { modelId: "gpt-5", displayName: null, contextWindow: 1_000_000, thinking: false, thinkingLevel: [], costInput: null, costOutput: null },
          ]}
          defaultModel="gpt-5"
          onLoad={() => {}}
          onSetDefault={() => {}}
        />
      </DetailSection>
      <DetailFooter><Button size="sm" variant="ghost">Test</Button><Button size="sm" variant="danger">Delete</Button></DetailFooter>
    </div>
  ),
};

export const CheckboxLists: Story = {
  render: () => {
    const [v, setV] = React.useState<string[]>(["a"]);
    return <div className="w-72"><CheckboxList options={[{ id: "a", label: "Personal" }, { id: "b", label: "Work" }]} value={v} onChange={setV} /></div>;
  },
};
