import type { Meta, StoryObj } from "@storybook/react-vite";
import { ThemeCatalog } from "./ThemeCatalog";

const meta = { title: "Theme/Isometric Lab", parameters: { layout: "fullscreen" } } satisfies Meta<typeof ThemeCatalog>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Tokens: Story = { render: () => <ThemeCatalog /> };
