import type { Meta, StoryObj } from "@storybook/react-vite";
import * as React from "react";
import { Button } from "../design-elements/atoms/button/button";
import { SegmentedControl } from "../ui/segmented-control/segmented-control";
import {
  ActivityList,
  AmountText,
  ColorDot,
  ColorDotInput,
  ColorPalette,
  FincalPageBody,
  FincalPageHeader,
  MeterBar,
  MonthNav,
  SectionCard,
  StatCard,
} from "./fincal-parts";

const meta = { title: "Blocks/Business/Fincal", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

export const Overview: Story = {
  render: () => (
    <FincalPageBody>
      <FincalPageHeader
        title="Overview"
        subtitle="June 2025"
        actions={
          <>
            <MonthNav label="This month" onPrev={noop} onNext={noop} onToday={noop} nextDisabled />
            <Button size="sm">Add transaction</Button>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-3 gap-3">
        <StatCard label="Income" value="₹1,20,000" tone="good" />
        <StatCard label="Spent" value="₹48,000" sub="40% of budget" />
        <StatCard label="Over" value="₹2,000" tone="bad" />
      </div>
      <SectionCard title="Budget" spaced>
        <MeterBar pct={60} color="var(--ion-deep)" />
        <MeterBar pct={120} over offset="md" />
        <p className="mt-2 text-sm">
          <ColorDot color="var(--success)" /> Groceries <AmountText tone="positive">+₹500</AmountText>
        </p>
      </SectionCard>
    </FincalPageBody>
  ),
};

export const Inputs: Story = {
  render: function Render() {
    const [c, setC] = React.useState("#6366f1");
    return (
      <div className="grid gap-3">
        <ColorPalette colors={["#6366f1", "#22c55e", "#ef4444"]} value={c} onChange={setC} />
        <ColorDotInput value={c} onChange={setC} />
        <SegmentedControl
          options={[
            { value: "all", label: "All" },
            { value: "cash", label: "Cash" },
            { value: "investments", label: "Investments" },
          ]}
          value="all"
          onChange={noop}
        />
        <ActivityList
          rows={[
            { id: "1", dateLabel: "1 Jun", label: "Funded", amount: "+₹500", tone: "positive" },
            { id: "2", dateLabel: "2 Jun", label: "Expense", amount: "-₹100", removable: false },
          ]}
          emptyLabel="No activity yet."
          onRemove={noop}
        />
      </div>
    );
  },
};
