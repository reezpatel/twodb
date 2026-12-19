import type { ReactNode } from "react";
import type { InkeepExtensionConnectViewProps } from "./ExtensionConnectView";
import type { InkeepExtensionOptionsProps } from "./ExtensionOptions";
import type { InkeepExtensionPopupProps } from "./ExtensionPopup";
import type {
  InkeepExtensionBackup,
  InkeepExtensionBoard,
  InkeepExtensionBookmarkFolder,
  InkeepExtensionConnection,
  InkeepExtensionCurrentPage,
  InkeepExtensionSyncDetails,
} from "./extension-types";

const noop = () => {};

export const extensionConnection: InkeepExtensionConnection = {
  base: "https://console.example.com",
  workspaceName: "Personal knowledge",
  userName: "Ada Lovelace",
  machine: "Ada’s MacBook Pro",
};

export const extensionReadySync: InkeepExtensionSyncDetails = {
  status: "ready",
  lastSyncLabel: "Jun 18, 2025, 10:42:00 AM",
  lastSyncRelative: "just now",
  activityLabel: "12 received · 3 sent · 1 conflict",
  revision: 184,
  trackedItems: 247,
};

export const extensionSyncing: InkeepExtensionSyncDetails = {
  ...extensionReadySync,
  status: "syncing",
  lastSyncRelative: "1m ago",
  activityLabel: "No sync has completed yet",
};

export const extensionSyncError: InkeepExtensionSyncDetails = {
  ...extensionReadySync,
  status: "error",
  lastSyncRelative: "5h ago",
  error: "Console unavailable: Failed to fetch",
};

export const extensionFolders: InkeepExtensionBookmarkFolder[] = [
  { id: "root-bar", name: "Bookmarks bar", parentId: null, systemKind: "bookmarks_bar" },
  { id: "reading", name: "Reading", parentId: null, systemKind: null },
  { id: "research", name: "Research / Interface systems", parentId: null, systemKind: null },
];

export const extensionBoards: InkeepExtensionBoard[] = [
  { id: "inspiration", name: "Design inspiration" },
  { id: "later", name: "Later" },
];

export const extensionFavicon = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#4f46e5"/><path d="M9 8h5v16H9zm9 0h5v16h-5z" fill="white"/></svg>')}`;

export const extensionPage: InkeepExtensionCurrentPage = {
  title: "Designing a calmer internet — Inkeep field notes",
  url: "https://example.com/articles/designing-a-calmer-internet",
  faviconUrl: extensionFavicon,
};

export const extensionLongTitlePage: InkeepExtensionCurrentPage = {
  title: "A very long current-page title about designing durable personal knowledge systems, preserving context, and making bookmarks useful again",
  url: "https://example.com/research/a-very-long-current-page-title-about-designing-durable-personal-knowledge-systems",
  faviconUrl: extensionFavicon,
};

export const extensionBackups: InkeepExtensionBackup[] = [
  { id: "backup-initial", label: "Before first sync", timestampLabel: "Jun 18, 2025, 10:30:00 AM" },
  { id: "backup-deletions", label: "Before 14 remote deletions", timestampLabel: "Jun 17, 2025, 4:15:00 PM" },
  { id: "backup-import", label: "Before bookmark import", timestampLabel: "Jun 12, 2025, 9:05:00 AM" },
];

const connectCallbacks: Pick<
  InkeepExtensionConnectViewProps,
  "onModeChange" | "onBaseChange" | "onApiKeyChange" | "onSubmit" | "onFinishConnection" | "onCancel"
> = {
  onModeChange: noop,
  onBaseChange: noop,
  onApiKeyChange: noop,
  onSubmit: noop,
  onFinishConnection: noop,
  onCancel: noop,
};

export const extensionOAuthPrepared: InkeepExtensionConnectViewProps = {
  ...connectCallbacks,
  mode: "oauth",
  base: "https://console.example.com",
  apiKey: "",
  oauthPreparation: "prepared",
  pendingAuthorization: false,
  busy: null,
};

export const extensionManualConnection: InkeepExtensionConnectViewProps = {
  ...extensionOAuthPrepared,
  mode: "manual",
  apiKey: "ik_storybook_scoped_key",
};

const popupCallbacks: Pick<InkeepExtensionPopupProps, "onDestinationChange" | "onSave" | "onSyncNow" | "onOpenConsole" | "onOpenOptions"> = {
  onDestinationChange: noop,
  onSave: noop,
  onSyncNow: noop,
  onOpenConsole: noop,
  onOpenOptions: noop,
};

export const extensionConnectedPopup: InkeepExtensionPopupProps = {
  ...popupCallbacks,
  connection: extensionConnection,
  connect: extensionOAuthPrepared,
  sync: extensionReadySync,
  folders: extensionFolders,
  boards: extensionBoards,
  page: extensionPage,
  destination: { kind: "bookmark", id: "" },
};

const optionsCallbacks: Pick<
  InkeepExtensionOptionsProps,
  "onSyncNow" | "onAutoSyncChange" | "onOpenConsole" | "onDisconnectOpenChange" | "onDisconnect" | "onDownloadBackup"
> = {
  onSyncNow: noop,
  onAutoSyncChange: noop,
  onOpenConsole: noop,
  onDisconnectOpenChange: noop,
  onDisconnect: noop,
  onDownloadBackup: noop,
};

export const extensionConnectedOptions: InkeepExtensionOptionsProps = {
  ...optionsCallbacks,
  connection: extensionConnection,
  connect: extensionOAuthPrepared,
  sync: extensionReadySync,
  autoSync: true,
  backups: extensionBackups,
  disconnectOpen: false,
};

/** Matches extension popup.html: 380px wide with the production 420px minimum height. */
export function InkeepExtensionPopupFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-start justify-center bg-paper-grid p-6 font-sans">
      <section aria-label="Chrome extension popup" className="max-h-[600px] min-h-[420px] w-[380px] overflow-y-auto border border-outline bg-paper shadow-xl">
        {children}
      </section>
    </div>
  );
}
