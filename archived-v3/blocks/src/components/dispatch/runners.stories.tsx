import type { Meta, StoryObj } from "@storybook/react-vite";
import { Plus } from "lucide-react";
import { Button } from "../design-elements/atoms/button/button";
import { Text } from "../ui/text/text";
import { RunnersPage, type RunnerRowData } from "./runners";

const MUSE: RunnerRowData = { id: "r1", name: "muse", status: "online", platform: "linux/amd64", agent: "0.4.2", lastSeen: "Just now" };
const BUILD: RunnerRowData = { id: "r2", name: "build-box", status: "online", platform: "darwin/arm64", agent: "0.4.2", lastSeen: "2 min ago" };
const CI: RunnerRowData = { id: "r3", name: "ci-1", status: "offline", platform: "linux/arm64", agent: "0.3.9", lastSeen: "Yesterday" };
const NEW: RunnerRowData = { id: "r4", name: "fresh", status: "offline", platform: "?/?", agent: "?", lastSeen: "Never connected" };

const noop = () => {};

const meta = {
  title: "Blocks/Dispatch/Runners",
  component: RunnersPage,
  parameters: { layout: "padded" },
  args: { runners: [MUSE, BUILD, CI], name: undefined, busy: false, error: null, onExec: noop, onDelete: noop },
  argTypes: {
    name: { control: "text", description: "Set to show the details of one runner (the /runners/<name> page)." },
    error: { control: "text" },
    busy: { control: "boolean" },
    runners: { control: "object" },
    actions: { control: false },
    children: { control: false },
    onExec: { control: false },
    onDelete: { control: false },
  },
} satisfies Meta<typeof RunnersPage>;

export default meta;
type Story = StoryObj<typeof meta>;

function Case({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <Text variant="label">{title}</Text>
      <div className="rounded-md border border-outline bg-paper p-4">{children}</div>
    </section>
  );
}

/** One story: the playground follows the controls; the cases below show every state of the page. */
export const Runners: Story = {
  render: (args) => (
    <div className="grid max-w-5xl gap-10 bg-paper p-4 text-ink">
      <Case title="Playground (driven by controls)">
        <RunnersPage {...args} actions={<Button size="sm"><Plus /> Add runner</Button>} />
      </Case>
      <Case title="All runners">
        <RunnersPage runners={[MUSE, BUILD, CI]} onExec={noop} onDelete={noop} actions={<Button size="sm"><Plus /> Add runner</Button>} />
      </Case>
      <Case title="Runner details · /runners/muse">
        <RunnersPage name="muse" runners={[MUSE]} onExec={noop} onDelete={noop} />
      </Case>
      <Case title="Runner details · offline">
        <RunnersPage name="ci-1" runners={[CI]} onExec={noop} onDelete={noop} />
      </Case>
      <Case title="Runner details · never connected">
        <RunnersPage name="fresh" runners={[NEW]} onExec={noop} onDelete={noop} />
      </Case>
      <Case title="Runner details · not found">
        <RunnersPage name="ghost" runners={[]} onExec={noop} onDelete={noop} />
      </Case>
      <Case title="With error">
        <RunnersPage name="muse" runners={[MUSE]} error="Couldn't refresh runners. Showing the last known state." onExec={noop} onDelete={noop} />
      </Case>
      <Case title="No runners">
        <RunnersPage runners={[]} onExec={noop} onDelete={noop} />
      </Case>
    </div>
  ),
};
