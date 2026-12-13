import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge } from "../badge/badge";
import { Button } from "../../design-elements/atoms/button/button";
import { DataCell, DataRow, DataTable, TableCard, TableEmpty } from "./data-table";

const meta = { title: "Blocks/UI/DataTable", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <TableCard>
      <DataTable columns={["Name", "Status", { label: "URL", mobile: false }, ""]}>
        {[
          ["github", "running", "https://api.github.com"],
          ["linear", "error", "https://api.linear.app"],
        ].map(([n, s, u]) => (
          <DataRow key={n} onClick={() => {}}>
            <DataCell tone="strong">{n}</DataCell>
            <DataCell><Badge tone={s === "running" ? "success" : "danger"}>{s}</Badge></DataCell>
            <DataCell hideOnMobile tone="mono" truncate="md">{u}</DataCell>
            <DataCell justify="end"><Button size="sm" variant="secondary">Configure</Button></DataCell>
          </DataRow>
        ))}
      </DataTable>
    </TableCard>
  ),
};

export const Empty: Story = {
  render: () => (
    <TableCard>
      <TableEmpty>No connected instances yet.</TableEmpty>
    </TableCard>
  ),
};
