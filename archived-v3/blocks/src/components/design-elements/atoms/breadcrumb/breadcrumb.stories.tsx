import type { Meta, StoryObj } from "@storybook/react-vite";
import { Breadcrumb } from "./breadcrumb";
import { StorySection } from "../../story-section";

const meta = {
  title: "Design Elements/Atoms/Breadcrumb",
  component: Breadcrumb,
  parameters: { layout: "padded" },
  args: { items: [{ label: "All pins", onClick: () => {} }, { label: "Design inspiration" }], size: "sm" },
  argTypes: { size: { control: "inline-radio", options: ["sm", "md"] }, items: { control: false }, root: { control: "text" } },
} satisfies Meta<typeof Breadcrumb>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Breadcrumbs: Story = {
  render: (args) => (
    <div className="grid gap-8 bg-paper p-6">
      <StorySection title="Playground">
        <Breadcrumb {...args} />
      </StorySection>
      <StorySection title="With collection root">
        <Breadcrumb root="Inkeep" items={[{ label: "All pins", onClick: () => {} }, { label: "Design inspiration" }]} />
      </StorySection>
      <StorySection title="Links">
        <Breadcrumb items={[{ label: "Bookmarks", href: "#" }, { label: "Research", href: "#" }, { label: "Reading" }]} size="md" />
      </StorySection>
    </div>
  ),
};
