import type { Meta, StoryObj } from "@storybook/react-vite";
import { TypographyCatalog } from "./TypographyCatalog";

const meta = { title: "Design Elements/Theme/Typography", parameters: { layout: "fullscreen" } } satisfies Meta<typeof TypographyCatalog>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Scale: Story = { render: () => <TypographyCatalog /> };
