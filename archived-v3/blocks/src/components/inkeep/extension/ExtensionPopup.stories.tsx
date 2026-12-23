import type { Meta, StoryObj } from "@storybook/react-vite";
import { InkeepExtensionPopup } from "./ExtensionPopup";
import {
  extensionConnectedPopup,
  extensionLongTitlePage,
  extensionOAuthPrepared,
  extensionSyncError,
  extensionSyncing,
  InkeepExtensionPopupFrame,
} from "./fixtures";
import { InkeepStoryCase, InkeepStoryGrid } from "../story-case";

const meta = {
  title: "Blocks/Inkeep/Extension/Popup",
  component: InkeepExtensionPopup,
  args: extensionConnectedPopup,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof InkeepExtensionPopup>;
export default meta;
type Story = StoryObj<typeof meta>;

function Example(props: Parameters<typeof InkeepExtensionPopup>[0]) {
  return (
    <InkeepExtensionPopupFrame>
      <InkeepExtensionPopup {...props} />
    </InkeepExtensionPopupFrame>
  );
}

/** Full popup flows in one gallery instead of one navigation entry per field state. */
export const Popup: Story = {
  render: (args) => (
    <InkeepStoryGrid>
      <InkeepStoryCase title="Playground">
        <Example {...args} />
      </InkeepStoryCase>
      <div className="grid gap-8 xl:grid-cols-2">
        <InkeepStoryCase title="Loading">
          <Example {...extensionConnectedPopup} loading />
        </InkeepStoryCase>
        <InkeepStoryCase title="Disconnected">
          <Example {...extensionConnectedPopup} connection={null} connect={{ ...extensionOAuthPrepared, base: "", oauthPreparation: "empty" }} />
        </InkeepStoryCase>
        <InkeepStoryCase title="Authorization pending">
          <Example {...extensionConnectedPopup} connection={null} connect={{ ...extensionOAuthPrepared, pendingAuthorization: true }} />
        </InkeepStoryCase>
        <InkeepStoryCase title="Connected · ready to save">
          <Example {...extensionConnectedPopup} />
        </InkeepStoryCase>
        <InkeepStoryCase title="Destinations loading">
          <Example {...extensionConnectedPopup} destinationsLoading />
        </InkeepStoryCase>
        <InkeepStoryCase title="Destination error">
          <Example {...extensionConnectedPopup} destinationError="Could not load boards and folders" />
        </InkeepStoryCase>
        <InkeepStoryCase title="Long page title">
          <Example {...extensionConnectedPopup} page={extensionLongTitlePage} />
        </InkeepStoryCase>
        <InkeepStoryCase title="Saved bookmark">
          <Example {...extensionConnectedPopup} savedMessage="Saved to Unfiled" />
        </InkeepStoryCase>
        <InkeepStoryCase title="Saving board pin">
          <Example {...extensionConnectedPopup} destination={{ kind: "pin", id: "inspiration" }} saving />
        </InkeepStoryCase>
        <InkeepStoryCase title="Saved board pin">
          <Example {...extensionConnectedPopup} destination={{ kind: "pin", id: "inspiration" }} savedMessage="Saved to Design inspiration" />
        </InkeepStoryCase>
        <InkeepStoryCase title="Save failure">
          <Example {...extensionConnectedPopup} error="Could not save this page" />
        </InkeepStoryCase>
        <InkeepStoryCase title="Syncing">
          <Example {...extensionConnectedPopup} sync={extensionSyncing} />
        </InkeepStoryCase>
        <InkeepStoryCase title="Sync error">
          <Example {...extensionConnectedPopup} sync={extensionSyncError} />
        </InkeepStoryCase>
        <InkeepStoryCase title="No active page">
          <Example {...extensionConnectedPopup} page={{}} />
        </InkeepStoryCase>
      </div>
    </InkeepStoryGrid>
  ),
};
