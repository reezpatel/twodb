export type InkeepExtensionConnectionMode = "oauth" | "manual";

export type InkeepExtensionConnectBusy = "oauth" | "manual" | "permission" | null;

export type InkeepExtensionOAuthPreparation = "empty" | "preparing" | "prepared" | "invalid";

export interface InkeepExtensionConnection {
  base: string;
  workspaceName: string;
  userName: string;
  machine: string;
}

export interface InkeepExtensionSyncDetails {
  status: "ready" | "syncing" | "error";
  lastSyncLabel: string;
  /** Relative display value, for example "just now", "1m ago", or "5h ago". */
  lastSyncRelative?: string;
  activityLabel: string;
  error?: string;
  revision: number;
  trackedItems: number;
}

export interface InkeepExtensionBookmarkFolder {
  id: string;
  name: string;
  parentId: string | null;
  systemKind: string | null;
}

export interface InkeepExtensionBoard {
  id: string;
  name: string;
}

export interface InkeepExtensionDestination {
  kind: "bookmark" | "pin";
  id: string;
}

export interface InkeepExtensionCurrentPage {
  title?: string;
  url?: string;
  faviconUrl?: string;
}

export interface InkeepExtensionBackup {
  id: string;
  label: string;
  timestampLabel: string;
}
