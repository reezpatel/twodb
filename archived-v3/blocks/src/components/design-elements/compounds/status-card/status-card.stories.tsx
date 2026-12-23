import type { Meta, StoryObj } from "@storybook/react-vite";
import { Activity, CheckCircle2, Cloud, Database } from "lucide-react";
import { StatusCard } from "./status-card";
import { StorySection } from "../../story-section";

const meta = {
  title: "Design Elements/Compounds/Status Card",
  component: StatusCard,
  parameters: { layout: "padded" },
  args: { label: "Sync health", value: "Up to date", description: "Automatic sync enabled", tone: "success", icon: <Cloud /> },
  argTypes: {
    tone: { control: "select", options: ["neutral", "subtle", "success", "warning", "danger"] },
    valueSize: { control: "inline-radio", options: ["md", "lg"] },
    icon: { control: false },
    footer: { control: false },
  },
} satisfies Meta<typeof StatusCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const StatusCards: Story = {
  render: (args) => (
    <div className="grid max-w-5xl gap-8 bg-paper p-6">
      <StorySection title="Playground">
        <div className="w-72">
          <StatusCard {...args} />
        </div>
      </StorySection>
      <StorySection title="Operational overview" code={false}>
        <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
          <StatusCard
            label="Sync health"
            value="Up to date"
            description="Automatic sync enabled · Changes arrive every minute"
            icon={<Cloud />}
            tone="success"
          />
          <StatusCard label="Activity" value="15 changes" description="12 received · 3 sent · 1 conflict" icon={<Activity />} tone="subtle" />
          <StatusCard label="Last synced" value="Just now" description="Jun 18, 10:42 AM" icon={<CheckCircle2 />} tone="neutral" valueSize="md" />
          <StatusCard label="Tracked bookmarks" value="247" description="Across 8 folders" icon={<Database />} tone="subtle" />
        </div>
      </StorySection>
    </div>
  ),
};
