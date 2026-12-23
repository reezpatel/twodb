import type { Meta, StoryObj } from "@storybook/react-vite";
import { InkeepExtensionConnectView } from "./ExtensionConnectView";
import { extensionManualConnection, extensionOAuthPrepared, InkeepExtensionPopupFrame } from "./fixtures";
import { InkeepStoryCase, InkeepStoryGrid } from "../story-case";

const meta = {
  title: "Blocks/Inkeep/Extension/Connect",
  component: InkeepExtensionConnectView,
  args: extensionOAuthPrepared,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof InkeepExtensionConnectView>;
export default meta;
type Story = StoryObj<typeof meta>;

function Example(props: Parameters<typeof InkeepExtensionConnectView>[0]) {
  return (
    <InkeepExtensionPopupFrame>
      <div className="p-6">
        <InkeepExtensionConnectView {...props} />
      </div>
    </InkeepExtensionPopupFrame>
  );
}

/** OAuth and API-key states stay together; use controls for the interactive playground. */
export const Connection: Story = {
  render: (args) => (
    <InkeepStoryGrid>
      <InkeepStoryCase title="Playground">
        <Example {...args} />
      </InkeepStoryCase>
      <div className="grid gap-8 xl:grid-cols-2">
        <InkeepStoryCase title="Empty Console URL">
          <Example {...extensionOAuthPrepared} base="" oauthPreparation="empty" />
        </InkeepStoryCase>
        <InkeepStoryCase title="Ready to continue">
          <Example {...extensionOAuthPrepared} />
        </InkeepStoryCase>
        <InkeepStoryCase title="Preparing / busy">
          <Example {...extensionOAuthPrepared} oauthPreparation="preparing" busy="oauth" />
        </InkeepStoryCase>
        <InkeepStoryCase title="Authorization pending">
          <Example {...extensionOAuthPrepared} pendingAuthorization />
        </InkeepStoryCase>
        <InkeepStoryCase title="Invalid URL">
          <Example {...extensionOAuthPrepared} base="console.example.com" oauthPreparation="invalid" error="Enter a valid HTTPS Console URL" />
        </InkeepStoryCase>
        <InkeepStoryCase title="API key">
          <Example {...extensionManualConnection} />
        </InkeepStoryCase>
        <InkeepStoryCase title="API key · saving">
          <Example {...extensionManualConnection} busy="manual" />
        </InkeepStoryCase>
        <InkeepStoryCase title="Revoked key">
          <Example {...extensionManualConnection} error="This API key is invalid or has been revoked" />
        </InkeepStoryCase>
      </div>
    </InkeepStoryGrid>
  ),
};
