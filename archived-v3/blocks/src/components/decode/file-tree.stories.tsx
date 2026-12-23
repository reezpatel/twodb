import type { Meta, StoryObj } from "@storybook/react-vite";
import * as React from "react";
import { FileTree, type FileTreeItem } from "./file-tree";

const items: FileTreeItem[] = [
  { id: "src", name: "src", kind: "folder", expanded: true },
  { id: "src/app.ts", name: "app.ts", kind: "file", depth: 1, status: "modified", additions: 12, deletions: 3 },
  { id: "src/new.ts", name: "new.ts", kind: "file", depth: 1, status: "added", additions: 24 },
  { id: "README.md", name: "README.md", kind: "file", status: "deleted", deletions: 8 },
];

const meta = { title: "Blocks/Business/Decode/File Tree", component: FileTree, parameters: { layout: "padded" }, args: { items } } satisfies Meta<typeof FileTree>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Interactive: Story = {
  render: () => {
    const [selected, setSelected] = React.useState("src/app.ts");
    return <FileTree title="Changed files" items={items} selectedId={selected} onSelect={setSelected} />;
  },
};
export const Bare: Story = { args: { bare: true, title: "Files" } };
