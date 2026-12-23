import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Pin } from "lucide-react";
import { MobileAppFrame, MobileAppLogin, MobileAppSplash } from "./shell";

const meta = { title: "Design Elements/Compounds/Mobile App", parameters: { layout: "padded" } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const Splash: Story = {
  render: () => (
    <div className="bg-paper-grid p-12">
      <MobileAppFrame>
        <MobileAppSplash appName="Inkeep" description="Pin boards and bookmarks from your TwoDB workspace." icon={<Pin />} />
      </MobileAppFrame>
    </div>
  ),
};

export const Login: Story = {
  render: function Render() {
    const [value, setValue] = useState("https://console.example.com");
    return (
      <div className="bg-paper-grid p-12">
        <MobileAppFrame>
          <MobileAppLogin
            appName="Inkeep"
            description="Pin boards and bookmarks from your TwoDB workspace."
            icon={<Pin />}
            value={value}
            onValueChange={setValue}
            onSubmit={() => {}}
          />
        </MobileAppFrame>
      </div>
    );
  },
};
