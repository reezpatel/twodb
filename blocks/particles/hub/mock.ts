/**
 * Made-up data of the hub, for every screen. It has the shape of what the server gives, so that a screen can be moved into
 * `webapp/twodb-hub` later by swapping the source. Nothing here is read from a server.
 */

export type Id<T> = string & { __brand?: T };

export interface Account {
  user: { id: string; name: string; email: string | null; super_admin: boolean };
  workspaces: Workspace[];
  logins: Login[];
  devices: Device[];
  recovery_codes: number;
  /** So many workspaces one may own and be in. */
  limits: { own: number; join: number };
}
export interface Workspace {
  id: string;
  name: string;
  is_owner: boolean;
  is_default: boolean;
}
export interface Me {
  workspace: string;
  workspace_name: string;
  is_owner: boolean;
  /** The signed-in user, as a member of the open workspace. */
  user: string;
}
export interface Login {
  provider: string;
  subject: string;
  email: string | null;
  created: number;
}
export interface Device {
  id: string;
  name: string;
  workspaces: string[];
  used: number;
}
export interface Member {
  user: string;
  name: string;
  is_owner: boolean;
  disabled: boolean;
  joined: number;
}
export interface Invite {
  id: string;
  by: string;
  expires: number;
}
export interface Space {
  id: string;
  name: string;
}
export interface ApiKey {
  id: string;
  name: string;
  used: number | null;
  expires: number | null;
}
export interface Plugin {
  id: string;
  label: string;
  about: string;
  version: string;
  enabled: boolean;
}
export interface Machine {
  id: string;
  name: string;
  system: string;
  version: string;
  online: boolean;
  commands: boolean;
  seen_at: number;
  load: { busy: number; cpus: number; memory: number; memory_used: number; disk: number; disk_used: number } | null;
}
/** All the states a job can be in, with what is shown for each. */
export type JobState =
  | { state: "waiting" }
  | { state: "running" }
  | { state: "ended"; code: number | null }
  | { state: "stopped" }
  | { state: "refused"; why: string }
  | { state: "expired" }
  | { state: "lost" };
export interface Job {
  id: string;
  title: string;
  command: string;
  folder: string | null;
  env: string[];
  worker: string;
  user: string;
  plugin: string | null;
  created: number;
  stopping: boolean;
  state: JobState;
  /** Shown on the page of the job. */
  output?: string;
}
export interface LogEntry {
  at: number;
  by: string | null;
  what: string;
  about: string;
}
export interface AdminWorkspace {
  id: string;
  name: string;
  owner: string;
  members: number;
}
export interface FailedJob {
  id: number;
  name: string;
  tries: number;
  ended: number;
  error: string;
}

const day = 86_400_000;
/** The data is "today" whenever it is looked at, so dates never look old. */
const now = Math.floor(Date.now() / day) * day - new Date().getTimezoneOffset() * 60_000;
const ago = (days: number, hours = 9) => now - days * day - (9 - hours) * 3_600_000;
const ahead = (days: number) => now + days * day + 6 * 3_600_000;

export const account: Account = {
  user: { id: "u-reez", name: "Reez Patel", email: "reez@unpatch.io", super_admin: true },
  workspaces: [
    { id: "w-personal", name: "Personal", is_owner: true, is_default: true },
    { id: "w-unpatch", name: "Unpatch", is_owner: true, is_default: false },
    { id: "w-northwind", name: "Northwind Traders", is_owner: false, is_default: false },
  ],
  logins: [
    { provider: "passkey", subject: "reez-phone", email: null, created: ago(140) },
    { provider: "https://accounts.google.com", subject: "1084", email: "reez@gmail.com", created: ago(96) },
    { provider: "passkey", subject: "reez-laptop", email: null, created: ago(12) },
  ],
  devices: [
    { id: "d-phone", name: "Pixel 9 Pro", workspaces: ["w-personal", "w-unpatch"], used: ago(0, 8) },
    { id: "d-tablet", name: "iPad", workspaces: ["w-unpatch"], used: ago(3) },
    { id: "d-old", name: "Keeper on Windows", workspaces: ["w-personal"], used: ago(61) },
  ],
  recovery_codes: 7,
  limits: { own: 3, join: 5 },
};

/** The workspaces of the user. */
export const workspaces = () => account.workspaces;
export const workspaceById = (id: string) => account.workspaces.find((w) => w.id === id);
export const meOf: Record<string, Me> = {
  "w-personal": { workspace: "w-personal", workspace_name: "Personal", is_owner: true, user: "u-reez" },
  "w-unpatch": { workspace: "w-unpatch", workspace_name: "Unpatch", is_owner: true, user: "u-reez" },
  "w-northwind": { workspace: "w-northwind", workspace_name: "Northwind Traders", is_owner: false, user: "u-reez" },
};

export const people: Record<string, { name: string; email: string | null; super_admin?: boolean; disabled?: boolean; created: number }> = {
  "u-reez": { name: "Reez Patel", email: "reez@unpatch.io", super_admin: true, created: ago(140) },
  "u-mira": { name: "Mira Sen", email: "mira@unpatch.io", created: ago(120) },
  "u-asha": { name: "Asha Rao", email: "asha@unpatch.io", created: ago(88) },
  "u-jon": { name: "Jon Hale", email: "jon@northwind.example", created: ago(70) },
  "u-priya": { name: "Priya Nair", email: "priya@northwind.example", created: ago(44) },
  "u-old": { name: "Tom Wren", email: "tom@unpatch.io", disabled: true, created: ago(200) },
};
export const person = (id: string) => people[id]?.name ?? "Somebody";

export const membersOf: Record<string, Member[]> = {
  "w-personal": [{ user: "u-reez", name: "Reez Patel", is_owner: true, disabled: false, joined: ago(140) }],
  "w-unpatch": [
    { user: "u-reez", name: "Reez Patel", is_owner: true, disabled: false, joined: ago(140) },
    { user: "u-mira", name: "Mira Sen", is_owner: false, disabled: false, joined: ago(120) },
    { user: "u-asha", name: "Asha Rao", is_owner: false, disabled: false, joined: ago(88) },
    { user: "u-old", name: "Tom Wren", is_owner: false, disabled: true, joined: ago(200) },
  ],
  "w-northwind": [
    { user: "u-jon", name: "Jon Hale", is_owner: true, disabled: false, joined: ago(70) },
    { user: "u-priya", name: "Priya Nair", is_owner: false, disabled: false, joined: ago(44) },
    { user: "u-reez", name: "Reez Patel", is_owner: false, disabled: false, joined: ago(9) },
  ],
};

export const invitesOf: Record<string, Invite[]> = {
  "w-unpatch": [
    { id: "i-1", by: "u-reez", expires: ahead(5) },
    { id: "i-2", by: "u-mira", expires: ahead(13) },
  ],
};

export const spacesOf: Record<string, Space[]> = {
  "w-personal": [
    { id: "s-home", name: "Home" },
    { id: "s-side", name: "Side projects" },
  ],
  "w-unpatch": [
    { id: "s-work", name: "Work" },
    { id: "s-internal", name: "Internal" },
    { id: "s-archive", name: "Archive" },
  ],
  "w-northwind": [{ id: "s-shop", name: "Shop" }],
};

/** What a space would lose, so the delete dialog can say so. */
export const lostOf: Record<string, { plugin: string; table: string; rows: number }[]> = {
  "s-archive": [
    { plugin: "keeper", table: "pins", rows: 184 },
    { plugin: "keeper", table: "boards", rows: 6 },
    { plugin: "tacktick", table: "tickets", rows: 57 },
  ],
  "s-side": [],
  "s-home": [],
  "s-work": [{ plugin: "folio", table: "pages", rows: 12 }],
  "s-internal": [],
  "s-shop": [],
};

export const keysOf: Record<string, ApiKey[]> = {
  "w-personal": [
    { id: "k-backup", name: "Backup script", used: ago(0, 7), expires: null },
    { id: "k-ci", name: "CI deploy", used: ago(1), expires: ahead(80) },
    { id: "k-old", name: "Old laptop", used: ago(130), expires: ahead(4) },
  ],
  "w-unpatch": [
    { id: "k-bot", name: "Telegram bot", used: ago(0, 11), expires: null },
    { id: "k-sync", name: "Nightly sync", used: ago(0, 2), expires: ahead(300) },
  ],
  "w-northwind": [],
};

/** Every plugin the server has. The ribbon and the lists show those that are on. */
export const plugins: Plugin[] = [
  { id: "decode", label: "Decode", about: "Agents that work in your repositories", version: "2.0.62", enabled: true },
  { id: "tworouter", label: "TwoRouter", about: "One address for every model", version: "2.0.60", enabled: true },
  { id: "cord", label: "Cord", about: "Chats and calls with the members of the workspace", version: "2.0.58", enabled: true },
  { id: "keeper", label: "Keeper", about: "Private bookmarks and shared pin boards", version: "2.0.78", enabled: true },
  { id: "tacktick", label: "Tacktick", about: "Boards, tickets, todo lists and habits", version: "2.0.74", enabled: true },
  { id: "layers", label: "Layers", about: "Diagrams drawn by agents", version: "2.0.75", enabled: true },
  { id: "publish", label: "Publish", about: "Static websites on your own domain", version: "2.0.33", enabled: true },
  { id: "fincal", label: "Fincal", about: "Household accounts, budgets and plans", version: "2.0.57", enabled: true },
  { id: "unpack", label: "Unpack", about: "Inventory, places, labels and printing", version: "2.0.25", enabled: true },
  { id: "membrain", label: "Membrain", about: "Your assistant, her workers and their screens", version: "2.0.57", enabled: true },
  { id: "engage", label: "Engage", about: "Mail, calendar and contacts of all your accounts", version: "2.0.52", enabled: false },
  { id: "dispatch", label: "Dispatch", about: "Commands and jobs on your machines", version: "2.0.62", enabled: true },
];
export const plugin = (id: string) => plugins.find((p) => p.id === id);
export const enabledPlugins = () => plugins.filter((p) => p.enabled);

export const machines: Machine[] = [
  {
    id: "m-divine",
    name: "divine",
    system: "Linux 6.12 · NixOS",
    version: "2.0.62",
    online: true,
    commands: true,
    seen_at: ago(0, 8),
    load: { busy: 1.4, cpus: 32, memory: 64 * 2 ** 30, memory_used: 21 * 2 ** 30, disk: 2 * 10 ** 12, disk_used: 0.9 * 10 ** 12 },
  },
  {
    id: "m-slayer",
    name: "slayer",
    system: "Linux 6.8 · NixOS",
    version: "2.0.62",
    online: true,
    commands: true,
    seen_at: ago(0, 8),
    load: { busy: 0.3, cpus: 8, memory: 16 * 2 ** 30, memory_used: 9 * 2 ** 30, disk: 500 * 10 ** 9, disk_used: 310 * 10 ** 9 },
  },
  {
    id: "m-ace",
    name: "ace.local",
    system: "macOS 15",
    version: "2.0.61",
    online: false,
    commands: true,
    seen_at: ago(2),
    load: null,
  },
  { id: "m-build", name: "build-box", system: "Linux 6.9 · Ubuntu", version: "2.0.60", online: true, commands: false, seen_at: ago(0, 8), load: null },
];

const running: Job = {
  id: "j-running",
  title: "pnpm test --filter keeper-ui",
  command: "pnpm test --filter keeper-ui",
  folder: "/home/reez/twodb",
  env: ["RUSTFS=1"],
  worker: "m-divine",
  user: "u-reez",
  plugin: null,
  created: ago(0, 8) + 40 * 60_000,
  stopping: false,
  state: { state: "running" },
  output:
    "$ pnpm test --filter keeper-ui\n\n> keeper-ui test\n> node --test \"src/**/*.test.ts\"\n\n✔ pins-list (12.4ms)\n✔ board-tree (31.8ms)\n✔ quick-add (9.1ms)\n✔ attachments (44.2ms)\nℹ tests 41\nℹ pass 38\nℹ fail 0\n› attachment preview",
};
const failed: Job = {
  id: "j-failed",
  title: "cargo build --release -p twodb-server",
  command: "cargo build --release -p twodb-server",
  folder: "/home/reez/twodb",
  env: [],
  worker: "m-divine",
  user: "u-reez",
  plugin: null,
  created: ago(1),
  stopping: false,
  state: { state: "ended", code: 101 },
  output:
    "$ cargo build --release -p twodb-server\n   Compiling twodb-server v2.0.62\nerror[E0308]: mismatched types\n  --> src/hub/mod.rs:88:21\n   |\n88 |     let width = sidebar.width();\n   |                         ^^^^ expected `u32`, found `Option<u32>`\n\nerror: could not compile `twodb-server` due to 1 previous error",
};
const done: Job = {
  id: "j-done",
  title: "systemctl status twodb-worker",
  command: "systemctl status twodb-worker",
  folder: null,
  env: [],
  worker: "m-slayer",
  user: "u-reez",
  plugin: null,
  created: ago(0, 6),
  stopping: false,
  state: { state: "ended", code: 0 },
  output: "● twodb-worker.service - Worker of Decode\n     Loaded: loaded (/etc/systemd/system/twodb-worker.service; enabled)\n     Active: active (running) since Sun 06:12:04 UTC\n   Main PID: 4121 (twodb-worker)\n     Memory: 48.2M",
};
const waiting: Job = {
  id: "j-waiting",
  title: "xcodebuild -scheme Keeper",
  command: "xcodebuild -scheme Keeper -configuration Release",
  folder: "/Users/reez/Projects/keeper",
  env: [],
  worker: "m-ace",
  user: "u-reez",
  plugin: null,
  created: ago(0, 7),
  stopping: false,
  state: { state: "waiting" },
};
const byPlugin: Job = {
  id: "j-plugin",
  title: "Publish: deploy acme.com",
  command: "publish deploy --site acme",
  folder: null,
  env: ["PUBLISH_TOKEN"],
  worker: "m-slayer",
  user: "u-mira",
  plugin: "publish",
  created: ago(0, 5),
  stopping: false,
  state: { state: "ended", code: 0 },
};
const stopped: Job = {
  id: "j-stopped",
  title: "sleep 1000",
  command: "sleep 1000",
  folder: null,
  env: [],
  worker: "m-divine",
  user: "u-asha",
  plugin: null,
  created: ago(2),
  stopping: false,
  state: { state: "stopped" },
};

export const jobs: Job[] = [running, failed, done, waiting, byPlugin, stopped];
export const job = (id: string) => jobs.find((j) => j.id === id);

export const log: LogEntry[] = [
  { at: ago(0, 8), by: "u-reez", what: "plugin.off", about: "engage" },
  { at: ago(0, 6), by: "u-reez", what: "user.super_admin", about: "u-mira" },
  { at: ago(1), by: "u-reez", what: "workspace.limit", about: "w-northwind" },
  { at: ago(3), by: "u-reez", what: "plugin.on", about: "unpack" },
  { at: ago(5), by: null, what: "server.start", about: "2.0.62" },
  { at: ago(6), by: "u-reez", what: "user.disabled", about: "u-old" },
  { at: ago(9), by: "u-reez", what: "workspace.delete", about: "w-scratch" },
  { at: ago(12), by: null, what: "server.start", about: "2.0.60" },
  { at: ago(15), by: "u-reez", what: "user.enabled", about: "u-old" },
  { at: ago(21), by: "u-reez", what: "plugin.on", about: "engage" },
];

export const adminWorkspaces: AdminWorkspace[] = [
  { id: "w-personal", name: "Personal", owner: "u-reez", members: 1 },
  { id: "w-unpatch", name: "Unpatch", owner: "u-reez", members: 4 },
  { id: "w-northwind", name: "Northwind Traders", owner: "u-jon", members: 3 },
  { id: "w-mira", name: "Mira's lab", owner: "u-mira", members: 1 },
  { id: "w-tom", name: "Tom's stuff", owner: "u-old", members: 2 },
];
export const adminWorkspace = (id: string) => adminWorkspaces.find((w) => w.id === id);

export const failedJobsOf: Record<string, FailedJob[]> = {
  "w-unpatch": [
    { id: 90210, name: "keeper.sync", tries: 5, ended: ago(1), error: "RustFS answered 503 Service Unavailable" },
    { id: 90144, name: "membrain.digest", tries: 3, ended: ago(2), error: "The model did not answer in time" },
  ],
  "w-personal": [],
};

export const providers = [
  { id: "google", name: "Google", issuer: "https://accounts.google.com" },
  { id: "github", name: "GitHub", issuer: "https://github.com" },
];

/** Formats a time as on every page of the hub. */
export const date = (ms: number) => new Date(ms).toLocaleDateString("en", { dateStyle: "medium" });
export const time = (ms: number) => new Date(ms).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
export const used = (ms: number | null) => (ms === null ? "Never used" : `Last used ${time(ms)}`);

export const bytes = (n: number) => (n >= 10 ** 12 ? `${(n / 10 ** 12).toFixed(1)} TB` : n >= 10 ** 9 ? `${(n / 10 ** 9).toFixed(0)} GB` : `${Math.round(n / 10 ** 6)} MB`);
export const percent = (part: number, all: number) => (all ? `${Math.round((part / all) * 100)}%` : "0%");

/** What the state of a job is called. */
export function words(j: Job): string {
  const s = j.state;
  if (s.state === "ended") return s.code === 0 ? "Done" : s.code === null ? "Ended by a signal" : `Failed with ${s.code}`;
  if (s.state === "refused") return `Not started: ${s.why}`;
  if (j.stopping && s.state === "running") return "Stopping";
  return { waiting: "Waiting for the machine", running: "Running", stopped: "Stopped", expired: "The machine did not come in time", lost: "Nobody knows how it ended" }[s.state];
}
export const isOver = (j: Job) => j.state.state !== "waiting" && j.state.state !== "running";

