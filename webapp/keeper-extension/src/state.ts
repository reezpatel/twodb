import type { BrowserLocalChange, BrowserSync } from "./api/protocol";
import type { BrowserIssueRow, BrowserProfileRow, BrowserRemoteChange, BrowserSyncReply, KeeperId, Overview, RootChoice } from "./api/keeper.generated";

export const STATE_KEY = "keeper.protocol.v1";
export const STATE_VERSION = 1;
export type SyncState = "unpaired" | "pairing" | "paired" | "reconcile_required" | "syncing" | "idle" | "offline" | "disconnected" | "revoked" | "attention";
export type LocalOperation = BrowserLocalChange & { created_at: number; attempts: number };
export type RemoteApply = BrowserRemoteChange & {
  intent_id: string;
  state: "pending" | "written";
  attempts: number;
  actual_chrome_id?: string;
  written_at?: number;
};
export interface NodeSnapshot {
  chrome_id: string;
  kind: "folder" | "bookmark";
  parent_chrome_id: string | null;
  title: string;
  url: string | null;
  position: number;
  added_at: number | null;
  present: boolean;
  keeper_row_id: string | null;
  content_hash: string | null;
  root_chrome_id: string;
  mapping_generation: string;
}
export interface InFlightBatch { id: string; operation_ids: string[]; changes: LocalOperation[]; request_hash: string; request: BrowserSync; started_at: number; kind: "sync" | "reconcile" | "roots" }
export interface ReconcileSession {
  generation: string;
  server_started: boolean;
  started_at: number;
  next_chunk: number;
  complete_upload: boolean;
  snapshot_hash: string;
  chunk_ids: string[];
  applied: boolean;
}
export interface RemotePage { after_revision: number; next_revision: number; head_revision: number; generation: string; acknowledged: boolean; activation?: boolean }
export interface SafetyBackup { id: string; created_at: number; reason: "before-first-sync" | "before-root-change" | "before-reconcile"; generation: string | null; roots: RootChoice[]; trees: unknown[]; complete: true; checksum: string }
export type Draft =
  | { id: string; kind: "bookmark"; created_at: number; attempts: number; status: "not_saved" | "sending" | "saved" | "failed"; error: string | null; params: import("./api/keeper.generated").AddBookmark }
  | { id: string; kind: "pin"; created_at: number; attempts: number; status: "not_saved" | "sending" | "saved" | "failed"; error: string | null; params: import("./api/keeper.generated").AddPin };
export interface PendingPairing { server: string; name: string; installation_id: string; code: string; secret: string; expires: number; created_at: number; next_poll_at: number; attempts: number }
export interface Credential { key: string; credential_id: string; user_id: string; workspace_id: string; device_id: string | null }
export interface ConnectionIdentity { user_id: string; workspace_id: string }
export interface SyncIssue { id: string; kind: string; code: string; details: string; chrome_id: string | null; row_id: string | null; operation_id: string | null; created_at: number; state: "open" | "dismissed" }
export interface Diagnostics {
  state: SyncState;
  last_success_at: number | null;
  last_attempt_at: number | null;
  last_error: string | null;
  last_error_code: string | null;
  next_retry_at: number | null;
  retry_count: number;
  mapped_nodes: number;
  pending_changes: number;
  pending_applies: number;
  open_issues: number;
  revision: number;
  generation: string | null;
  profile_name: string | null;
  installation_id: string;
  selected_roots: number;
  syncing: boolean;
}

export interface KeeperState {
  version: typeof STATE_VERSION;
  revision: number;
  installation_id: string;
  server: string | null;
  credential: Credential | null;
  identity: ConnectionIdentity | null;
  profile: BrowserProfileRow | null;
  roots: RootChoice[];
  nodes: Record<string, NodeSnapshot>;
  outbox: LocalOperation[];
  applies: RemoteApply[];
  cursor: number;
  generation: string | null;
  in_flight: InFlightBatch | null;
  remote_page: RemotePage | null;
  reconcile: ReconcileSession | null;
  reconcile_chunks: Record<string, BrowserLocalChange[]>;
  backups: SafetyBackup[];
  drafts: Draft[];
  issues: SyncIssue[];
  pairing: PendingPairing | null;
  overview: Overview | null;
  diagnostics: Diagnostics;
  disconnected: boolean;
  default_board_id: KeeperId<"Board"> | null;
  default_folder_id: KeeperId<"BookmarkFolder"> | null;
  sync_requested: boolean;
  last_backup_at: number | null;
}

export function freshState(installationId: string): KeeperState {
  return {
    version: STATE_VERSION,
    revision: 0,
    installation_id: installationId,
    server: null,
    credential: null,
    identity: null,
    profile: null,
    roots: [],
    nodes: {},
    outbox: [],
    applies: [],
    cursor: 0,
    generation: null,
    in_flight: null,
    remote_page: null,
    reconcile: null,
    reconcile_chunks: {},
    backups: [],
    drafts: [],
    issues: [],
    pairing: null,
    overview: null,
    disconnected: false,
    default_board_id: null,
    default_folder_id: null,
    sync_requested: false,
    last_backup_at: null,
    diagnostics: {
      state: "unpaired", last_success_at: null, last_attempt_at: null, last_error: null, last_error_code: null,
      next_retry_at: null, retry_count: 0, mapped_nodes: 0, pending_changes: 0, pending_applies: 0,
      open_issues: 0, revision: 0, generation: null, profile_name: null, installation_id: installationId,
      selected_roots: 0, syncing: false,
    },
  };
}

export function refreshDiagnostics(state: KeeperState): void {
  const d = state.diagnostics;
  d.revision = state.revision;
  d.generation = state.generation;
  d.mapped_nodes = Object.values(state.nodes).filter((node) => node.present && node.keeper_row_id).length;
  d.pending_changes = state.outbox.length + state.drafts.filter((draft) => draft.status !== "saved").length;
  d.pending_applies = state.applies.length;
  d.open_issues = state.issues.filter((issue) => issue.state === "open").length + (state.overview?.open_browser_issues ?? 0);
  d.profile_name = state.profile?.name ?? state.pairing?.name ?? null;
  d.selected_roots = state.roots.filter((root) => root.enabled).length;
  if (!state.credential) d.state = state.pairing ? "pairing" : state.profile ? "revoked" : "unpaired";
  else if (state.disconnected) d.state = "disconnected";
  else if (state.reconcile) d.state = "reconcile_required";
  else if (d.last_error_code === "key.revoked" || d.last_error_code === "keeper.profile_revoked") d.state = "revoked";
  else if (d.last_error && !isRetryable(d.last_error_code)) d.state = "attention";
  else if (d.syncing) d.state = "syncing";
  else if (d.last_error) d.state = "offline";
  else d.state = state.roots.length ? "idle" : "paired";
}

export function isRetryable(code: string | null): boolean {
  return code === null || code === "connection.lost" || code === "too_many_requests" || code === "keeper.online_required" || code === "internal";
}

export function publicIssue(issue: BrowserIssueRow): SyncIssue {
  return {
    id: issue.id, kind: issue.kind, code: issue.code, details: issue.details.slice(0, 1000),
    chrome_id: issue.chrome_id, row_id: issue.row_id, operation_id: issue.operation_id,
    created_at: issue.created_at, state: issue.state === "dismissed" ? "dismissed" : "open",
  };
}

export function issueFromReply(reply: BrowserSyncReply): SyncIssue[] {
  return reply.issues.map(publicIssue);
}
