import type { Meta, StoryObj } from "@storybook/react-vite";
import { CodeChip, FormGroup, FormRow, HeaderCrumbs, QtyStepper, RepackPage, RepackSectionCard, RepackSpinner } from "./repack";

const meta = {
  title: "Blocks/Repack/Primitives",
  parameters: { layout: "fullscreen" },
  tags: ["autodocs"],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const PageSections: Story = {
  render: () => (
    <RepackPage>
      <RepackSectionCard title="Stock" action={<CodeChip code="K7Q-M2X" tone="muted" />}>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="font-medium">ESP32-C3 dev board</div>
            <div className="text-sm text-ink-muted">Workshop / Shelf A / MCUs</div>
          </div>
          <QtyStepper display="12" quantity={12} unit="pcs" onDelta={() => {}} />
        </div>
      </RepackSectionCard>
    </RepackPage>
  ),
};

export const LowStock: Story = {
  render: () => (
    <div className="p-6">
      <QtyStepper display="1.5" quantity={1.5} unit="m" low size="lg" onDelta={() => {}} />
    </div>
  ),
};

export const FormRows: Story = {
  render: () => (
    <div className="mx-auto max-w-3xl p-6">
      <FormGroup title="Item details">
        <FormRow label="Name" hint="A recognizable maker-friendly name">
          <div className="rounded-sm border border-outline bg-paper px-3 py-2 text-sm">Resistor assortment</div>
        </FormRow>
        <FormRow label="Label">
          <CodeChip code="K7Q-M2X" />
        </FormRow>
      </FormGroup>
    </div>
  ),
};

export const Breadcrumbs: Story = {
  parameters: { layout: "padded" },
  render: () => <HeaderCrumbs items={[{ label: "Items", href: "#items" }, { label: "Resistor assortment" }]} onBack={() => {}} />,
};

export const Loading: Story = {
  parameters: { layout: "padded" },
  render: () => <RepackSpinner />,
};
