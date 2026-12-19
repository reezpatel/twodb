import type { Meta, StoryObj } from "@storybook/react-vite";
import { InkeepExtensionOptions } from "./ExtensionOptions";
import { extensionConnectedOptions, extensionSyncError, extensionSyncing } from "./fixtures";
import { InkeepStoryCase, InkeepStoryGrid } from "../story-case";

const meta = {
  title: "Blocks/Inkeep/Extension/Options",
  component: InkeepExtensionOptions,
  args: extensionConnectedOptions,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof InkeepExtensionOptions>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Connection, sync, backups and destructive confirmation in one reviewable page gallery. */
export const Options: Story = {
  render: (args) => (
    <InkeepStoryGrid>
      <InkeepStoryCase title="Connected · playground">
        <InkeepExtensionOptions {...args} />
      </InkeepStoryCase>
      <InkeepStoryCase title="Disconnected · popup-directed empty state">
        <InkeepExtensionOptions {...extensionConnectedOptions} connection={null} backups={[]} />
      </InkeepStoryCase>
      <div className="grid gap-8 xl:grid-cols-2">
        <InkeepStoryCase title="Loading">
          <InkeepExtensionOptions {...extensionConnectedOptions} loading />
        </InkeepStoryCase>
        <InkeepStoryCase title="Sync running">
          <InkeepExtensionOptions {...extensionConnectedOptions} sync={extensionSyncing} />
        </InkeepStoryCase>
        <InkeepStoryCase title="Sync error">
          <InkeepExtensionOptions {...extensionConnectedOptions} sync={extensionSyncError} />
        </InkeepStoryCase>
        <InkeepStoryCase title="No safety backups">
          <InkeepExtensionOptions {...extensionConnectedOptions} backups={[]} />
        </InkeepStoryCase>
      </div>
      <InkeepStoryCase title="Disconnect confirmation">
        <InkeepExtensionOptions {...extensionConnectedOptions} disconnectOpen />
      </InkeepStoryCase>
    </InkeepStoryGrid>
  ),
};
