import * as React from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Terminal, Trash2 } from "lucide-react";
import { DataCell, DataRow, DataTable, TableCard, TableEmpty } from "./data-table";
import { Badge } from "../badge/badge";
import { Button } from "../button/button";
import { MenuButton } from "../menu-button/menu-button";
import { StatusDot } from "../../../analytics/stat-widget";
import { Text } from "../../../ui/text/text";
import { StorySection } from "../../story-section";

type Row = { id: string; name: string; status: "online" | "offline"; platform: string; agent: string; seen: string };

const ROWS: Row[] = [
  { id: "1", name: "muse", status: "online", platform: "linux/amd64", agent: "0.4.2", seen: "Just now" },
  { id: "2", name: "build-box", status: "online", platform: "darwin/arm64", agent: "0.4.2", seen: "2 min ago" },
  { id: "3", name: "ci-1", status: "offline", platform: "linux/arm64", agent: "0.3.9", seen: "Yesterday" },
];

const MIN_WIDTHS = ["none", "xs", "sm", "cozy", "roomy", "md", "lg"] as const;

const meta = {
  title: "Design Elements/Atoms/Data Table",
  component: DataTable,
  parameters: { layout: "padded" },
  args: { columns: ["Name", "Status", "Platform"], minWidth: "none", children: null },
  argTypes: {
    columns: { control: "object" },
    minWidth: { control: "select", options: MIN_WIDTHS },
    children: { control: false },
  },
} satisfies Meta<typeof DataTable>;

export default meta;
type Story = StoryObj<typeof meta>;

function RunnerRows({ rows = ROWS, onClick, selectedId, density }: { rows?: Row[]; onClick?: boolean; selectedId?: string; density?: "default" | "compact" }) {
  return (
    <>
      {rows.map((r) => (
        <DataRow key={r.id} onClick={onClick ? () => {} : undefined} selected={r.id === selectedId}>
          <DataCell tone="strong" density={density}>
            <span className="flex items-center gap-2.5">
              <StatusDot tone={r.status === "online" ? "ok" : "idle"} />
              {r.name}
            </span>
          </DataCell>
          <DataCell density={density}><Badge tone={r.status === "online" ? "success" : "neutral"}>{r.status}</Badge></DataCell>
          <DataCell hideOnMobile tone="muted" density={density}>{r.platform}</DataCell>
          <DataCell hideOnMobile tone="mono" density={density}>{r.agent}</DataCell>
          <DataCell hideOnMobile tone="muted" density={density}>{r.seen}</DataCell>
          <DataCell justify="end" density={density}>
            <div className="flex justify-end gap-1">
              <Button size="xs" variant="secondary" disabled={r.status !== "online"}><Terminal /> Exec</Button>
              <MenuButton size="iconSm" aria-label={`Actions for ${r.name}`} items={[{ id: "remove", label: "Remove", icon: <Trash2 />, destructive: true }]} />
            </div>
          </DataCell>
        </DataRow>
      ))}
    </>
  );
}

const RUNNER_COLUMNS = ["Name", "Status", { label: "Platform", mobile: false }, { label: "Agent", mobile: false }, { label: "Last seen", mobile: false }, ""];

function Selectable() {
  const [id, setId] = React.useState("2");
  return (
    <TableCard>
      <DataTable columns={["Name", "Status"]} minWidth="none">
        {ROWS.map((r) => (
          <DataRow key={r.id} selected={r.id === id} onClick={() => setId(r.id)}>
            <DataCell tone="strong">{r.name}</DataCell>
            <DataCell><Badge tone={r.status === "online" ? "success" : "neutral"}>{r.status}</Badge></DataCell>
          </DataRow>
        ))}
      </DataTable>
    </TableCard>
  );
}

/** One story: playground uses the controls; every other section shows a fixed set of options. */
export const Overview: Story = {
  name: "Data Table",
  render: (args) => (
    <div className="grid max-w-5xl gap-10 bg-paper p-6 text-ink">
      <StorySection title="Playground" note="Driven by the controls panel (columns and minimum width)." code={`<TableCard>\n  <DataTable columns={["Name", "Status", "Platform"]}>…</DataTable>\n</TableCard>`}>
        <div className="w-full">
          <TableCard>
            <DataTable {...args}>
              {ROWS.map((r) => (
                <DataRow key={r.id}>
                  <DataCell tone="strong">{r.name}</DataCell>
                  <DataCell><Badge tone={r.status === "online" ? "success" : "neutral"}>{r.status}</Badge></DataCell>
                  <DataCell tone="muted">{r.platform}</DataCell>
                </DataRow>
              ))}
            </DataTable>
          </TableCard>
        </div>
      </StorySection>

      <StorySection
        title="Runners table"
        note="Status dot, badge, muted metadata and row actions. Platform, Agent and Last seen hide on small screens ({ mobile: false } + hideOnMobile)."
        code={`<TableCard>
  <DataTable columns={["Name", "Status", { label: "Platform", mobile: false }, "" ]}>
    <DataRow>
      <DataCell tone="strong">muse</DataCell>
      <DataCell hideOnMobile tone="muted">linux/amd64</DataCell>
      <DataCell justify="end">…</DataCell>
    </DataRow>
  </DataTable>
</TableCard>`}
      >
        <div className="w-full">
          <TableCard>
            <DataTable columns={RUNNER_COLUMNS}>
              <RunnerRows />
            </DataTable>
          </TableCard>
        </div>
      </StorySection>

      <StorySection title="Compact density" note={'density="compact" on DataCell shortens the rows.'} code={`<DataCell density="compact">…</DataCell>`}>
        <div className="w-full">
          <TableCard>
            <DataTable columns={RUNNER_COLUMNS}>
              <RunnerRows density="compact" />
            </DataTable>
          </TableCard>
        </div>
      </StorySection>

      <StorySection title="Clickable rows" note="onClick makes a row a pointer target with a hover fill.">
        <div className="w-full">
          <TableCard>
            <DataTable columns={RUNNER_COLUMNS}>
              <RunnerRows onClick />
            </DataTable>
          </TableCard>
        </div>
      </StorySection>

      <StorySection title="Selected row" note="selected highlights a row; click to move the selection.">
        <div className="w-full max-w-md"><Selectable /></div>
      </StorySection>

      <StorySection title="Cell tones" note="strong, muted and mono tones; numeric uses tabular figures; truncate caps width.">
        <div className="w-full">
          <TableCard>
            <DataTable columns={["Strong", "Default", "Muted", "Mono", "Numeric", "Truncated"]} minWidth="none">
              <DataRow>
                <DataCell tone="strong">muse</DataCell>
                <DataCell>default</DataCell>
                <DataCell tone="muted">muted</DataCell>
                <DataCell tone="mono">0.4.2</DataCell>
                <DataCell numeric justify="end">1,284</DataCell>
                <DataCell truncate="xs">https://example.com/a/very/long/path/that/gets/truncated</DataCell>
              </DataRow>
            </DataTable>
          </TableCard>
        </div>
      </StorySection>

      <StorySection title="Empty" note="TableEmpty replaces the table when there are no rows.">
        <div className="w-full">
          <TableCard>
            <TableEmpty>No runners yet.</TableEmpty>
          </TableCard>
        </div>
      </StorySection>

      <StorySection title="Card shadow" note={'TableCard shadow: "soft" (default) or "none".'}>
        <div className="grid w-full gap-4">
          <div><Text variant="caption">soft</Text><TableCard shadow="soft"><TableEmpty>Soft shadow</TableEmpty></TableCard></div>
          <div><Text variant="caption">none</Text><TableCard shadow="none"><TableEmpty>No shadow</TableEmpty></TableCard></div>
        </div>
      </StorySection>
    </div>
  ),
};
