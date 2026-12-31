import type { ShowToast } from "../parts/toasts";

export type DriveKind = "personal" | "shared" | "mount";
export type Access = "owner" | "edit" | "view";
export type ViewMode = "list" | "grid";
export type SortKey = "name" | "size" | "kind" | "updated";
export type SortDirection = "asc" | "desc";

export interface Drive {
  id: string;
  name: string;
  kind: DriveKind;
  description: string;
  access: Access;
  readOnly?: boolean;
  state?: "active" | "indexing" | "unavailable";
}

export interface Node {
  id: string;
  drive: string;
  parent: string | null;
  name: string;
  kind: "file" | "folder";
  size: number;
  modified: number;
  mime: string;
  starred?: boolean;
  shared?: boolean;
  access?: Access;
  driveName?: string;
  deletedAt?: number;
  children?: number;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  access: "Viewer" | "Editor";
  inherited?: boolean;
}

export interface PublicLink {
  id: string;
  created: string;
  expires: string | null;
  state: "Active" | "Expired";
}

export interface Fixture {
  nodes: Node[];
  members: Member[];
  links: PublicLink[];
}

export interface ScreenProps {
  path: string;
  page: string;
  query: URLSearchParams;
  fixture: Fixture;
  state: string | null;
  dialog: string | null;
  go(path: string): void;
  change(patch: Record<string, string | null>): void;
  update(work: (current: Fixture) => Fixture): void;
  toast: ShowToast;
}

export const bytes = (value: number) => {
  if (!value) return "—";
  if (value < 1000) return `${value} B`;
  if (value < 1_000_000) return `${Math.round(value / 1000)} KB`;
  if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(1)} MB`;
  return `${(value / 1_000_000_000).toFixed(1)} GB`;
};

export const date = (value: number) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(value);
export const nodeType = (node: Node) => node.kind === "folder" ? "Folder" : node.mime === "application/pdf" ? "PDF" : node.mime.startsWith("image/") ? "Image" : node.mime.startsWith("text/") ? "Text" : node.mime.includes("spreadsheet") || node.name.endsWith(".csv") ? "Spreadsheet" : node.mime.includes("zip") ? "Archive" : node.mime.startsWith("video/") ? "Video" : node.mime.startsWith("audio/") ? "Audio" : "File";
