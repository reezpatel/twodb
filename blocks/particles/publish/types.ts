/** Only the shapes these design screens need. Production contracts are deliberately not imported. */
export type SiteState = "active" | "disabled";
export type ReleaseState = "ready" | "preparing" | "failed";
export type Source = "folder" | "zip" | "api" | "config";

export interface Site {
  id: string;
  name: string;
  slug: string;
  space: string;
  state: SiteState;
  host: string;
  domain?: string;
  domainProblem?: boolean;
  live: number | null;
  releases: number;
  storage: number;
  bandwidth: number;
  lastDeploy: string;
}

export interface Release {
  id: string;
  number: number;
  state: ReleaseState;
  source: Source;
  message: string;
  author: string;
  created: string;
  files: number;
  size: number;
  channels: string[];
  progress?: number;
  error?: string;
  kept?: boolean;
}

export interface Channel {
  id: string;
  name: string;
  kind: "live" | "preview";
  release: number | null;
  host: string;
  expires?: string;
  updated: string;
}

export interface Domain {
  id: string;
  hostname: string;
  state: "active" | "pending" | "failed";
  certificate: "active" | "issuing" | "failed";
  checked: string;
  error?: string;
}

export interface ReleaseFile {
  path: string;
  kind: string;
  size: number;
  compressed: number;
}

export interface ScreenProps {
  state: string | null;
  dialog: string | null;
  query: URLSearchParams;
  onDialog: (dialog: string | null) => void;
}
