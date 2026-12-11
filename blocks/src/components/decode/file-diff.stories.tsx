import type { Meta, StoryObj } from "@storybook/react-vite";
import { DecodeFileDiff, type DiffHunk } from "./file-diff";

const hunks: DiffHunk[] = [
  {
    id: "h1",
    header: "@@ -1,4 +1,5 @@",
    lines: [
      { type: "context", content: "import { App } from './app';", oldNumber: 1, newNumber: 1 },
      { type: "deletion", content: "const ready = false;", oldNumber: 2 },
      { type: "addition", content: "const ready = true;", newNumber: 2 },
      { type: "context", content: "export { ready };", oldNumber: 3, newNumber: 3 },
    ],
  },
];

const meta = {
  title: "Blocks/Business/Decode/File Diff",
  component: DecodeFileDiff,
  parameters: { layout: "padded" },
  args: { filename: "src/ready.ts", hunks, additions: 1, deletions: 1 },
} satisfies Meta<typeof DecodeFileDiff>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unified: Story = {};
export const SplitAndWrapped: Story = { args: { split: true, wrap: true } };
export const Empty: Story = { args: { hunks: [], emptyMessage: "No textual diff available." } };
