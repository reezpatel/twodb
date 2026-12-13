import type { Meta, StoryObj } from "@storybook/react-vite";
import { ColorCatalog } from "./ColorCatalog";

const meta = { title: "Design Elements/Theme/Color", parameters: { layout: "fullscreen" } } satisfies Meta<typeof ColorCatalog>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Palette: Story = { render: () => <ColorCatalog /> };
