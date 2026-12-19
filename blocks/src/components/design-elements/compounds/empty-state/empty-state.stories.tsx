import type { Meta, StoryObj } from "@storybook/react-vite";
import { Inbox } from "lucide-react";
import { Button } from "../../atoms/button/button";
import { StorySection } from "../../story-section";
import { EmptyStateBlock } from "./empty-state";

const meta = {
  title: "Design Elements/Compounds/Empty State",
  component: EmptyStateBlock,
  parameters: { layout: "fullscreen" },
  args: {
    title: "You're all caught up",
    description: "No new notifications right now. We'll let you know the moment something needs your attention.",
  },
  argTypes: {
    size: { control: "select", options: ["sm", "md", "fill"] },
    width: { control: "radio", options: ["md", "full"] },
    icon: { control: false },
    action: { control: false },
    children: { control: false },
  },
} satisfies Meta<typeof EmptyStateBlock>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Notifications: Story = {
  args: {
    icon: <Inbox />,
    action: <Button variant="secondary">View All Notifications</Button>,
  },
};

export const Examples: Story = {
  render: () => (
    <div className="grid gap-10 bg-paper p-8">
      <StorySection title="With action" note="A centered empty state with an optional next step.">
        <div className="w-full min-w-0 max-w-2xl border border-outline">
          <EmptyStateBlock
            icon={<Inbox />}
            title="You're all caught up"
            description="No new notifications right now. We'll let you know the moment something needs your attention."
            action={<Button variant="secondary">View All Notifications</Button>}
          />
        </div>
      </StorySection>
      <StorySection title="Compact" note="Use the small size inside a list or side panel.">
        <div className="w-full min-w-0 max-w-md border border-outline">
          <EmptyStateBlock size="sm" width="full" icon={<Inbox />} title="Nothing here yet" description="New items will appear here." />
        </div>
      </StorySection>
      <StorySection title="Text only">
        <div className="w-full min-w-0 max-w-md border border-outline">
          <EmptyStateBlock title="No results" description="Try a different search or clear the filters." />
        </div>
      </StorySection>
    </div>
  ),
};
