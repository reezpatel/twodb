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
  archived?: boolean;
  previousSection?: string | null;
  state?: string;
  site?: string;
  health?: string;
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
  tags: string[];
  created: string;
  createdAt: number;
  site: string;
  archived?: boolean;
  health?: string;
  state?: string;
  chromeDeleted?: boolean;
}

export interface Profile {
  id: string;
  name: string;
  device: string;
  status: "synced" | "attention" | "revoked";
  roots: string[];
  seen: string;
  bookmarks: number;
  pending: number;
  generation: string;
  diagnostic?: string;
}

export interface DeletedItem {
  id: string;
  kind: "bookmark" | "folder" | "pin";
  title: string;
  detail: string;
  location: string;
  locationValid: boolean;
  origin: "manual" | "chrome";
  when: string;
}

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
