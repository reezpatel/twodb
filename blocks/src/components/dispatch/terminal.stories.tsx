import type { Meta, StoryObj } from "@storybook/react-vite";
import { Stack } from "../ui/layout/layout";
import { CommandBlock } from "./command-block";
import { ExecOutput, TerminalLog } from "./terminal-log";

const meta = { title: "Blocks/Dispatch/Terminal", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Terminal: Story = {
  render: () => (
    <Stack gap="lg" className="max-w-3xl">
      <CommandBlock command="two-runner --gateway https://example.com --key sk_live_123 --name build-box" />
      <TerminalLog
        running
        lines={[
          { seq: 1, stream: "stdout", line: "> build started" },
          { seq: 2, stream: "stderr", line: "warning: deprecated API" },
          { seq: 3, stream: "stdout", line: "done" },
        ]}
      />
      <TerminalLog lines={[]} />
      <ExecOutput exitCode={1} durationMs={42} stdout="hello" stderr="boom" />
    </Stack>
  ),
};
