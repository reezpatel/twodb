import type { KeeperMember } from "../../src";

/** Design-only shapes. The production contract and live hub are deliberately not imported. */
export type Kind = "private" | "shared";
export type Source = "manual" | "chrome" | "import";

export interface Board {
  id: string;
  name: string;
  description: string;
  icon: string;
  kind: Kind;
  sections: { id: string; name: string; archived?: boolean }[];
  members: KeeperMember[];
}

export interface Attachment {
  id: string;
  name: string;
  kind: string;
  size: number;
  /** A local object URL or an explicit mock-only data URL for its own bytes. */
  url?: string;
  pending?: boolean;
}

export interface Pin {
  id: string;
  board: string;
  kind: "link" | "note";
  title: string;
  url: string;
  note: string;
  section: string | null;
  tags: string[];
  author: string;
  created: string;
  createdAt: number;
  state?: string;
  site?: string;
  health?: string;
  attachments?: Attachment[];
  previewUrl?: string;
  faviconUrl?: string;
}

export interface Folder {
  id: string;
  name: string;
  parent: string | null;
  source: Source;
  archived?: boolean;
}

export interface Bookmark {
  id: string;
  title: string;
  url: string;
  folder: string | null;
  previousFolder?: string | null;
  source: Source;
  note: string;
  created: string;
  createdAt: number;
  site: string;
  archived?: boolean;
  health?: string;
  state?: string;
  chromeDeleted?: boolean;
}

export interface ProfileFolder {
  id: string;
  name: string;
  parent: string | null;
  synced: boolean;
}

export interface Profile {
  id: string;
  name: string;
  device: string;
  status: "synced" | "attention" | "revoked";
  folders: ProfileFolder[];
  seen: string;
  bookmarks: number;
  pending: number;
  generation: string;
  diagnostic?: string;
}

export interface DeletedItem {
  id: string;
  kind: "bookmark" | "folder";
  title: string;
  detail: string;
  location: string;
  locationValid: boolean;
  origin: "manual" | "chrome";
  when: string;
}

export const keeperAttachment = (id: string, name: string, kind = "text/plain", size = 1024): Attachment => ({ id, name, kind, size });

export interface Fixture {
  boards: Board[];
  pins: Pin[];
  folders: Folder[];
  bookmarks: Bookmark[];
  profiles: Profile[];
  deleted: DeletedItem[];
  people: KeeperMember[];
}

export interface ScreenProps {
  state: string | null;
  dialog: string | null;
  query: URLSearchParams;
  fixture: Fixture;
  update: (change: (fixture: Fixture) => Fixture) => void;
  go: (path: string) => void;
  openDialog: (dialog: string | null) => void;
  toast: (message: string, tone?: "success" | "error" | "info") => void;
}

export const pinTags = (pin: Pin) => pin.tags.map((name) => ({ id: name, label: name }));
export const folderName = (fixture: Fixture, id: string | null) => id ? fixture.folders.find((folder) => folder.id === id)?.name ?? "Previous folder" : "Unsorted";
