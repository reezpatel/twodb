import type { Meta, StoryObj } from "@storybook/react-vite";
import { Toaster } from "./toaster";

const meta = { title: "Blocks/Toaster", parameters: { layout: "fullscreen" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Stack: Story = {
  render: () => (
    <div className="h-64">
      <Toaster
        onDismiss={() => {}}
        toasts={[
          { id: 1, tone: "success", message: "Item saved" },
          { id: 2, tone: "error", message: "Could not reach the server" },
          { id: 3, tone: "info", message: "Quantity changed", action: { label: "Undo", run: () => {} } },
        ]}
      />
    </div>
  ),
};
