import { HubClient, KeeperApiError, KeeperClient, publicCredentialId, revokeKey } from "../api/client";
import type { BrowserSyncReply, IssueChoice, KeeperId, KeeperMethodName, KeeperParams, KeeperResult, RootChoice } from "../api/keeper.generated";
import type { ChromePlatform } from "../platform/chrome";
import type { StateStore } from "../store";
import { freshState, refreshDiagnostics, isRetryable, publicIssue, type Draft, type KeeperState, type NodeSnapshot, type SyncIssue } from "../state";
import { boundedText, randomId, safeHubOrigin, safeWebUrl } from "../util";
import { makeBackup, persistBackup } from "./backup";
import { drainApplyQueue, queueRemoteChanges } from "./apply";
import { makeLocalOperation, enqueueOperation, consumeChromeEvent, removalOperations } from "./operations";
import { buildReconcileChunks, prepareReconcileBatch, prepareSyncBatch } from "./reconcile";
import { checkedNode, contentHash, inSelectedRoot, snapshotRoots, validateRoots } from "./tree";

export interface EngineOptions { store: StateStore; browser: ChromePlatform; now?: () => number; hub?: HubClient; transport?: import("../api/client").RpcTransport }
export interface Capture { url: string; title: string; favicon: string | null }
export interface SaveDraft { kind: "bookmark" | "pin"; title: string; url: string; destination: string; section: string | null; note: string; tags: string[] }

export class KeeperEngine {
  private running: Promise<void> | null = null;
  private syncAgain = false;
  private readonly now: () => number;
  private readonly hub: HubClient;
  constructor(private readonly options: EngineOptions) { this.now = options.now ?? Date.now; this.hub = options.hub ?? new HubClient(); }
  get store(): StateStore { return this.options.store; }
  get browser(): ChromePlatform { return this.options.browser; }

  async state(): Promise<KeeperState> {
    const state = await this.store.read();
    if (!state) throw new Error("keeper.not_initialized");
    return state;
  }

  async install(): Promise<void> {
    if (await this.store.read()) return;
    await this.store.write(freshState(randomId("installation")), 0);
  }

  client(state: KeeperState): KeeperClient {
    if (!state.credential || !state.server || state.disconnected) throw new KeeperApiError("keeper.online_required", "Pair and connect this browser before using Keeper.");
    return new KeeperClient({ server: state.server, key: state.credential.key }, this.options.transport);
  }

  async call<M extends KeeperMethodName>(method: M, params: KeeperParams<M>): Promise<KeeperResult<M>> {
    const state = await this.state();
    try {
      return await this.client(state).call(method, params);
    } catch (error) {
      await this.recordError(error);
      throw error;
    }
  }

  async beginPairing(serverInput: string, nameInput: string): Promise<void> {
    const server = safeHubOrigin(serverInput);
    const name = boundedText(nameInput.trim(), 100) || "Chrome";
    let state = await this.state();
    const installation = state.installation_id || randomId("installation");
    const pending = await this.hub.startLimitedPairing(server, name);
    // Ask only after the durable one-time secret is safely stored.
    await this.store.transaction((draft) => {
      draft.installation_id = installation;
      draft.server = server;
      draft.pairing = { server, name, installation_id: installation, code: pending.code, secret: pending.secret, expires: pending.expires, created_at: this.now(), next_poll_at: this.now() + 1200, attempts: 0 };
      draft.diagnostics.state = "pairing";
      draft.diagnostics.last_error = null;
      draft.diagnostics.last_error_code = null;
    });
    const granted = await this.browser.permissions.request({ origins: [`${server}/*`] }).catch(() => false);
    if (!granted) {
      await this.store.transaction((draft) => {
        if (draft.pairing) draft.pairing.next_poll_at = this.now() + 60_000;
        draft.diagnostics.last_error = "Allow hub access, then continue pairing. Your pairing code is saved.";
        draft.diagnostics.last_error_code = "keeper.permission_required";
        refreshDiagnostics(draft);
      });
    }
  }

  async requestPairingPermission(): Promise<boolean> {
    const state = await this.state();
    if (!state.pairing) return false;
    const granted = await this.browser.permissions.request({ origins: [`${state.pairing.server}/*`] });
    if (granted) await this.store.transaction((draft) => { if (draft.pairing) draft.pairing.next_poll_at = this.now(); draft.diagnostics.last_error = null; draft.diagnostics.last_error_code = null; });
    return granted;
  }

  async finishPairing(force = false): Promise<boolean> {
    const current = await this.state();
    const pairing = current.pairing;
    if (!pairing || (!force && pairing.next_poll_at > this.now())) return false;
    let permission = true;
    try { permission = await this.browser.permissions.request({ origins: [`${pairing.server}/*`] }); } catch { permission = false; }
    if (!permission) {
      await this.store.transaction((draft) => { draft.diagnostics.last_error = "Allow hub access to finish pairing."; draft.diagnostics.last_error_code = "keeper.permission_required"; refreshDiagnostics(draft); });
      return false;
    }
    if (pairing.expires < this.now()) {
      await this.store.transaction((draft) => { draft.pairing = null; draft.diagnostics.last_error = "Pairing expired. Start again to obtain a new code."; draft.diagnostics.last_error_code = "pairing.invalid"; refreshDiagnostics(draft); });
      return false;
    }
    try {
      const paired = await this.hub.finishLimitedPairing(pairing.server, pairing.secret);
      await this.store.transaction((draft) => {
        if (draft.pairing) { draft.pairing.attempts += 1; draft.pairing.next_poll_at = this.now() + Math.min(10_000, 1500 * 2 ** Math.min(3, draft.pairing.attempts)); }
      });
      if (!paired) return false;
      const credentialId = publicCredentialId(paired.key);
      const client = new KeeperClient({ server: pairing.server, key: paired.key }, this.options.transport);
      const me = await client.call("keeper.start", {});
      // Profile registration is the only place the hub credential id crosses into Keeper; user/workspace come from the key.
      const profile = await client.call("keeper.profile.register", { installation_id: pairing.installation_id, name: pairing.name, credential_id: credentialId });
      if (profile.installation_id !== pairing.installation_id || profile.credential_id !== credentialId || profile.revoked_at !== null) {
        throw new KeeperApiError("keeper.invalid", "The hub returned a profile that does not match this installation.");
      }
      const matched = me.profiles.find((item) => item.id === profile.id);
      if (matched && (matched.installation_id !== pairing.installation_id || matched.credential_id !== credentialId)) throw new KeeperApiError("keeper.invalid", "The profile binding failed verification.");
      await this.store.transaction((draft) => {
        draft.credential = { key: paired.key, credential_id: credentialId, user_id: profile.owner_id, workspace_id: paired.workspace, device_id: paired.device };
        draft.identity = { user_id: profile.owner_id, workspace_id: paired.workspace };
        draft.profile = profile;
        draft.overview = me;
        draft.default_board_id = me.preference?.default_board_id ?? null;
        draft.default_folder_id = me.preference?.default_folder_id ?? null;
        draft.pairing = null;
        draft.disconnected = false;
        draft.diagnostics.last_error = null;
        draft.diagnostics.last_error_code = null;
        draft.diagnostics.next_retry_at = null;
        refreshDiagnostics(draft);
      });
      return true;
    } catch (error) {
      await this.recordError(error);
      if (error instanceof KeeperApiError && (error.code === "key.revoked" || error.code === "pairing.invalid")) await this.store.transaction((draft) => { draft.pairing = null; });
      throw error;
    }
  }

  async roots(): Promise<{ id: string; title: string; path: string; disabled: boolean }[]> {
    const tree = await this.browser.bookmarks.getTree();
    const result: { id: string; title: string; path: string; disabled: boolean }[] = [];
    const visit = (nodes: typeof tree, path: string[]): void => {
      for (const node of nodes) {
        const next = [...path, node.title || "Bookmarks"];
        if (node.children && node.id !== "0") result.push({ id: node.id, title: node.title || "Bookmarks", path: next.join(" / "), disabled: node.unmodifiable === "managed" });
        if (node.children) visit(node.children, next);
      }
    };
    visit(tree, []);
    return result;
  }

  async saveRoots(roots: RootChoice[]): Promise<void> {
    const state = await this.state();
    if (!state.profile) throw new KeeperApiError("keeper.online_required", "Pair this browser first.");
    const tree = await this.browser.bookmarks.getTree();
    const checked = validateRoots(roots, tree);
    const old = new Map(state.roots.map((root) => [root.chrome_id, root.enabled]));
    const destructive = checked.some((root) => root.enabled && old.get(root.chrome_id) !== true) || state.backups.length === 0;
    if (destructive) {
      const backup = await makeBackup(this.browser.bookmarks, checked, state.backups.length ? "before-root-change" : "before-first-sync", null);
      await persistBackup(this.store, backup);
    }
    const generation = randomId("generation");
    const reply = await this.call("keeper.profile.roots", { profile: state.profile.id, roots: checked });
    await this.store.transaction((draft) => {
      draft.roots = checked;
      draft.generation = generation;
      draft.cursor = 0;
      draft.remote_page = null;
      draft.in_flight = null;
      draft.outbox = [];
      draft.applies = [];
      draft.reconcile_chunks = {};
      draft.reconcile = { generation, server_started: false, started_at: this.now(), next_chunk: 0, complete_upload: false, snapshot_hash: "", chunk_ids: [], applied: false };
      this.mergeIssues(draft, reply.issues.map(publicIssue));
      refreshDiagnostics(draft);
    });
    // No old-generation work can run while the new complete snapshot is staged.
    await this.prepareReconciliation(reply.generation || generation);
  }

  async prepareReconciliation(generation?: string): Promise<void> {
    const current = await this.state();
    if (!current.profile) throw new KeeperApiError("keeper.online_required", "Pair this browser first.");
    if (current.reconcile && current.reconcile.generation === generation && (current.reconcile.chunk_ids.length > 0 || current.reconcile.complete_upload)) return;
    const enabled = current.roots.filter((root) => root.enabled);
    if (!enabled.length) {
      await this.store.transaction((draft) => { draft.reconcile = null; draft.reconcile_chunks = {}; draft.in_flight = null; refreshDiagnostics(draft); });
      return;
    }
    const snapshots = await snapshotRoots(this.browser.bookmarks, current.roots);
    if (snapshots.length !== enabled.length || snapshots.some((snapshot) => !snapshot.complete)) {
      await this.addLocalIssue({ id: randomId("snapshot"), kind: "needs_reconcile", code: "keeper.cursor_reset", details: "The selected Chrome roots could not be read completely. No deletions were inferred.", chrome_id: null, row_id: null, operation_id: null, created_at: this.now(), state: "open" });
      throw new KeeperApiError("keeper.cursor_reset", "A complete selected-root snapshot is required before reconciliation.");
    }
    const needed = current.backups.length === 0 || !current.reconcile || current.reconcile.complete_upload;
    if (needed) {
      const last = current.last_backup_at ?? 0;
      if (this.now() - last > 60_000 || current.backups.length === 0) {
        await persistBackup(this.store, await makeBackup(this.browser.bookmarks, current.roots, current.backups.length ? "before-reconcile" : "before-first-sync", generation ?? current.generation));
      } else if (current.backups.length === 0) throw new Error("keeper.backup_required");
    }
    await this.store.transaction((draft) => {
      draft.generation = generation ?? draft.generation ?? randomId("generation");
      draft.nodes = { ...draft.nodes };
      for (const snapshot of snapshots) {
        for (const node of snapshot.nodes) {
          const previous = draft.nodes[node.chrome_id];
          draft.nodes[node.chrome_id] = { ...node, keeper_row_id: previous?.keeper_row_id ?? null, content_hash: previous?.content_hash ?? null, mapping_generation: draft.generation! };
        }
      }
      const built = buildReconcileChunks(draft);
      draft.reconcile = built.session;
      draft.reconcile_chunks = built.chunks;
      draft.in_flight = null;
      draft.remote_page = null;
      draft.diagnostics.last_error = null;
      draft.diagnostics.last_error_code = null;
      refreshDiagnostics(draft);
    });
  }

  sync(): Promise<void> {
    if (this.running) {
      this.syncAgain = true;
      void this.store.transaction((draft) => { draft.sync_requested = true; }).catch(() => {});
      return this.running;
    }
    this.syncAgain = false;
    this.running = this.store.transaction((draft) => { draft.sync_requested = true; }).then(() => this.runSync()).finally(() => { this.running = null; });
    return this.running;
  }

  private async runSync(): Promise<void> {
    const initial = await this.state();
    if (initial.pairing) { try { await this.finishPairing(); } catch { /* polling/backoff state already persisted */ } }
    let state = await this.state();
    if (!state.credential || state.disconnected || !state.profile) { await this.updateBadge(); return; }
    await this.store.transaction((draft) => { draft.diagnostics.syncing = true; draft.diagnostics.last_attempt_at = this.now(); refreshDiagnostics(draft); });
    try {
      for (let rounds = 0; rounds < 10_000; rounds += 1) {
        state = await this.state();
        if (!state.credential || state.disconnected || !state.profile) break;
        if (!state.applies.length && !state.in_flight) {
          await this.store.transaction(async (draft) => {
            if (draft.reconcile) await prepareReconcileBatch(draft);
            else await prepareSyncBatch(draft);
            draft.sync_requested = false;
          });
          state = await this.state();
        }
        if (state.in_flight) {
          const reply = await this.client(state).call("keeper.browser.sync", state.in_flight.request);
          await this.acceptReply(reply);
          continue;
        }
        if (state.applies.length) {
          if (!await drainApplyQueue(this.store, this.browser.bookmarks)) break;
          continue;
        }
        if (state.reconcile) break;
        if (state.outbox.length) continue;
        break;
      }
      state = await this.state();
      const complete = !state.in_flight && !state.applies.length && !state.outbox.length && !state.reconcile;
      await this.store.transaction((draft) => {
        if (complete) {
          draft.diagnostics.last_error = null;
          draft.diagnostics.last_error_code = null;
          draft.diagnostics.next_retry_at = null;
          draft.diagnostics.retry_count = 0;
          draft.diagnostics.last_success_at = this.now();
        } else if (state.applies.length && !draft.diagnostics.next_retry_at) {
          draft.diagnostics.next_retry_at = this.now() + 60_000;
        }
        refreshDiagnostics(draft);
      });
    } catch (error) {
      await this.recordError(error);
    } finally {
      await this.store.transaction((draft) => { draft.diagnostics.syncing = false; refreshDiagnostics(draft); });
      await this.updateBadge();
      const latest = await this.state();
      if (latest.diagnostics.next_retry_at) this.browser.alarms.create("keeper.sync", { delayInMinutes: Math.max(1, (latest.diagnostics.next_retry_at - this.now()) / 60_000), periodInMinutes: 15 });
      if (this.syncAgain) { this.syncAgain = false; void this.sync(); }
    }
  }

  private async acceptReply(reply: BrowserSyncReply): Promise<void> {
    await this.store.transaction((draft) => {
      const batch = draft.in_flight;
      if (!batch) throw new KeeperApiError("keeper.batch_conflict", "A sync reply did not match the durable request.");
      if (reply.profile !== draft.profile?.id) throw new KeeperApiError("keeper.invalid", "The reply belongs to another browser profile.");
      if (draft.generation && reply.generation !== draft.generation && !draft.reconcile) throw new KeeperApiError("keeper.cursor_reset", "The profile generation changed. Reconcile before applying changes.");
      const accepted = new Map(reply.accepted.map((result) => [result.operation_id, result]));
      const previousCursor = batch.request.after_revision;
      const acknowledging = batch.id.startsWith("ack_");
      const done = new Set(reply.accepted.filter((result) => result.state === "applied" || result.state === "duplicate" || result.state === "conflict").map((result) => result.operation_id));
      const rejected = new Set(reply.accepted.filter((result) => result.state === "rejected").map((result) => result.operation_id));
      for (const result of reply.accepted) {
        if (result.state === "conflict" || result.state === "rejected") {
          const id = `operation_${result.operation_id}`;
          if (!draft.issues.some((issue) => issue.id === id)) draft.issues.push({ id, kind: result.state === "conflict" ? "conflict" : "apply_failed", code: result.code ?? "keeper.conflict", details: "Keeper kept both values. Open recovery to choose how to continue.", chrome_id: result.chrome_id, row_id: result.keeper_row_id, operation_id: result.operation_id, created_at: this.now(), state: "open" });
        }
      }
      draft.outbox = draft.outbox.filter((operation) => !done.has(operation.operation_id) && !rejected.has(operation.operation_id));
      for (const operation of batch.changes) {
        const result = accepted.get(operation.operation_id);
        if (!result || (result.state !== "applied" && result.state !== "duplicate")) continue;
        if (operation.chrome_id && operation.node) {
          const old = draft.nodes[operation.chrome_id];
          const value = checkedNode(operation.node);
          draft.nodes[operation.chrome_id] = { ...value, root_chrome_id: old?.root_chrome_id ?? value.chrome_id, keeper_row_id: result.keeper_row_id ?? old?.keeper_row_id ?? null, content_hash: result.server_hash ?? contentHash(value), mapping_generation: draft.generation ?? "" };
        }
      }
      if (draft.reconcile) {
        const session = draft.reconcile;
        if (!session.server_started) { session.server_started = true; draft.generation = reply.generation; }
        else if (session.next_chunk < session.chunk_ids.length) {
          const id = session.chunk_ids[session.next_chunk]!;
          if (batch.id === id && reply.accepted.every((result) => result.state === "applied" || result.state === "duplicate")) { delete draft.reconcile_chunks[id]; session.next_chunk += 1; }
        } else if (!session.complete_upload && batch.id.startsWith("reconcile_complete_")) session.complete_upload = true;
        else if (session.complete_upload && !session.applied && batch.id.startsWith("reconcile_exported_")) session.applied = true;
        else if (session.complete_upload && session.applied && batch.id.startsWith("reconcile_finish_") && !reply.reconcile_required) {
          draft.reconcile = null;
          draft.reconcile_chunks = {};
        }
      }
      if (!draft.generation) draft.generation = reply.generation;
      queueRemoteChanges(draft, reply, batch.changes);
      if (!batch.id.startsWith("ack_") && !draft.reconcile && draft.remote_page && draft.remote_page.after_revision >= draft.remote_page.next_revision && draft.remote_page.after_revision <= draft.cursor && draft.applies.length === 0) {
        draft.cursor = Math.max(draft.cursor, batch.request.after_revision);
        draft.remote_page = null;
      }
      if (acknowledging && draft.remote_page && draft.remote_page.after_revision >= previousCursor && draft.applies.length === 0) {
        draft.cursor = previousCursor;
        draft.remote_page.acknowledged = true;
        draft.remote_page.after_revision = previousCursor;
        draft.remote_page.next_revision = Math.max(previousCursor, draft.remote_page.next_revision);
      }
      this.mergeIssues(draft, reply.issues.map(publicIssue));
      draft.in_flight = null;
      if (reply.reconcile_required && !draft.reconcile) draft.diagnostics.last_error_code = "keeper.cursor_reset";
      refreshDiagnostics(draft);
    });
    if (reply.reconcile_required) await this.prepareReconciliation(reply.generation);
  }

  private async recordError(error: unknown): Promise<void> {
    const code = error instanceof KeeperApiError ? error.code : "keeper.apply_failed";
    const retryable = isRetryable(code);
    await this.store.transaction((draft) => {
      draft.diagnostics.last_error = error instanceof KeeperApiError ? error.message : "The operation could not be completed. Your local bookmarks and drafts were left intact.";
      draft.diagnostics.last_error_code = code;
      draft.diagnostics.retry_count += 1;
      draft.diagnostics.next_retry_at = retryable ? this.now() + backoff(draft.diagnostics.retry_count, error instanceof KeeperApiError ? error.retryAfter : null) : null;
      if (code === "key.revoked" || code === "keeper.profile_revoked") { draft.credential = null; draft.in_flight = null; }
      refreshDiagnostics(draft);
    });
  }

  async onCreated(id: string): Promise<void> { await this.captureLocal(id, "create"); }
  async onChanged(id: string): Promise<void> { await this.captureLocal(id, "update"); }
  async onMoved(id: string): Promise<void> { await this.captureLocal(id, "move"); }
  private async captureLocal(id: string, operation: "create" | "update" | "move"): Promise<void> {
    const state = await this.state();
    if (!state.credential || state.disconnected) return;
    const [chromeNode] = await this.browser.bookmarks.get(id).catch(() => []);
    if (!chromeNode) return;
    const previous = state.nodes[id];
    const node = toSnapshot(chromeNode, previous, state);
    const parentRoot = node.parent_chrome_id ? state.nodes[node.parent_chrome_id]?.root_chrome_id : null;
    let selected = inSelectedRoot(id, state.nodes, state.roots) ?? inSelectedRoot(node.parent_chrome_id, state.nodes, state.roots) ?? (parentRoot && state.roots.some((root) => root.enabled && root.chrome_id === parentRoot) ? parentRoot : null) ?? (state.roots.some((root) => root.enabled && root.chrome_id === node.parent_chrome_id) ? node.parent_chrome_id : null);
    if (!selected && operation === "create") selected = await this.liveParentRoot(node.parent_chrome_id, state);
    if (!selected) return;
    await this.store.transaction((draft) => {
      const current = draft.nodes[id];
      const actual = { ...node, root_chrome_id: selected, keeper_row_id: current?.keeper_row_id ?? null, content_hash: current?.content_hash ?? null, mapping_generation: draft.generation ?? "" };
      const consumed = consumeChromeEvent(draft.outbox, draft.applies, id, actual);
      if (consumed.consumed) { draft.applies = consumed.applies; return; }
      if (current?.present && current.keeper_row_id && current.mapping_generation && !current.content_hash && operation !== "create") {
        draft.reconcile = null;
        draft.diagnostics.last_error_code = "keeper.cursor_reset";
        draft.diagnostics.last_error = "Chrome identity changed unexpectedly. Reconcile before overwriting this bookmark.";
        return;
      }
      draft.nodes[id] = actual;
      const next = makeLocalOperation(actual, operation);
      draft.outbox = enqueueOperation(draft.outbox, next);
      refreshDiagnostics(draft);
    });
    this.scheduleRetry(1);
  }

  private async liveParentRoot(parentId: string | null, state: KeeperState): Promise<string | null> {
    const seen = new Set<string>();
    let current = parentId;
    while (current && !seen.has(current)) {
      if (state.roots.some((root) => root.enabled && root.chrome_id === current)) return current;
      seen.add(current);
      const [node] = await this.browser.bookmarks.get(current).catch(() => []);
      current = node?.parentId ?? null;
    }
    return null;
  }

  async onRemoved(id: string): Promise<void> {
    const state = await this.state();
    if (!state.credential || state.disconnected || !state.nodes[id]) return;
    const removedIntent = state.applies.find((apply) => apply.chrome_id === id && apply.operation === "remove" && apply.state === "pending");
    if (removedIntent) {
      await this.store.transaction((draft) => {
        const found = draft.applies.find((apply) => apply.intent_id === removedIntent.intent_id);
        if (found) { found.state = "written"; found.written_at = this.now(); found.actual_chrome_id = id; }
      });
      return;
    }
    if (!inSelectedRoot(id, state.nodes, state.roots) && !state.roots.some((root) => root.enabled && root.chrome_id === id)) return;
    const removal = removalOperations(state.nodes, id);
    if (removal.issue) {
      await this.addLocalIssue(removal.issue);
      await this.prepareReconciliation().catch(() => {});
      return;
    }
    await this.store.transaction((draft) => {
      draft.outbox = draft.outbox.filter((operation) => !removal.present.some((node) => node.chrome_id === operation.chrome_id));
      for (const operation of removal.operations) draft.outbox.push(operation);
      for (const node of removal.present) if (draft.nodes[node.chrome_id]) draft.nodes[node.chrome_id]!.present = false;
      refreshDiagnostics(draft);
    });
    this.scheduleRetry(1);
  }

  async capture(): Promise<Capture> {
    const [tab] = await this.browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) throw new KeeperApiError("keeper.url_unsupported", "The current page cannot be saved. Open an HTTP(S) website first.");
    return { url: safeWebUrl(tab.url), title: boundedText(tab.title || tab.url, 2048), favicon: tab.favIconUrl ?? null };
  }

  async saveDraft(input: SaveDraft, existingId?: string): Promise<Draft> {
    const state = await this.state();
    const id = existingId ?? randomId("draft");
    const url = safeWebUrl(input.url);
    const title = boundedText(input.title.trim() || input.url, 2048);
    const note = boundedText(input.note, 20_000);
    const tags = input.tags.map((tag) => boundedText(tag.trim(), 100)).filter(Boolean).slice(0, 50);
    let draft: Draft;
    if (input.kind === "pin") {
      const board = input.destination as KeeperId<"Board">;
      if (!state.overview?.boards.some((summary) => summary.board.id === board && !summary.board.archived)) throw new KeeperApiError("keeper.not_found", "Choose an available board; no fallback board is used.");
      draft = { id, kind: "pin", created_at: this.now(), attempts: 0, status: "not_saved", error: null, params: { id: randomId("pin") as KeeperId<"Pin">, board, url, title, note, tags, section: (input.section || null) as KeeperId<"BoardSection"> | null } };
    } else {
      draft = { id, kind: "bookmark", created_at: this.now(), attempts: 0, status: "not_saved", error: null, params: { id: randomId("bookmark") as KeeperId<"Bookmark">, folder: (input.destination || null) as KeeperId<"BookmarkFolder"> | null, url, title, note, tags } };
    }
    await this.store.transaction((current) => {
      const old = current.drafts.find((item) => item.id === id);
      if (old) { draft.params = old.params; draft.created_at = old.created_at; draft.attempts = old.attempts; }
      current.drafts = [...current.drafts.filter((item) => item.id !== id), draft];
    });
    await this.sendDraft(id);
    const saved = await this.state();
    return saved.drafts.find((item) => item.id === id)!;
  }

  async sendDraft(id: string): Promise<void> {
    const current = await this.state();
    const draft = current.drafts.find((item) => item.id === id);
    if (!draft || draft.status === "saved" || draft.status === "sending") return;
    await this.store.transaction((state) => { const found = state.drafts.find((item) => item.id === id); if (found) { found.status = "sending"; found.error = null; } });
    try {
      const result = draft.kind === "pin" ? await this.call("keeper.pin.add", draft.params) : await this.call("keeper.bookmark.add", draft.params);
      if (draft.kind === "bookmark" && (!result || !("folder_id" in result) || result.id !== draft.params.id)) {
        throw new KeeperApiError("keeper.invalid", "The hub did not confirm this bookmark. The draft is retained for retry.");
      }
      if (draft.kind === "pin" && (!result || !("board_id" in result) || result.id !== draft.params.id)) {
        throw new KeeperApiError("keeper.invalid", "The hub did not confirm this pin. The draft is retained for retry.");
      }
      await this.store.transaction((state) => {
        const found = state.drafts.find((item) => item.id === id);
        if (found) { found.status = "saved"; found.error = null; }
        if (draft.kind === "pin") { state.default_board_id = draft.params.board; }
        else state.default_folder_id = draft.params.folder ?? null;
        if (result && state.overview && draft.kind === "bookmark" && "folder_id" in result) state.overview.recent_bookmarks = [result, ...state.overview.recent_bookmarks.filter((item) => item.id !== result.id)].slice(0, 20);
        refreshDiagnostics(state);
      });
    } catch (error) {
      await this.store.transaction((state) => {
        const found = state.drafts.find((item) => item.id === id);
        if (found) { found.status = "failed"; found.attempts += 1; found.error = error instanceof KeeperApiError ? error.message : "Not saved. Retry when the hub is reachable."; }
        refreshDiagnostics(state);
      });
    }
  }

  async discardDraft(id: string): Promise<void> { await this.store.transaction((state) => { state.drafts = state.drafts.filter((draft) => draft.id !== id); refreshDiagnostics(state); }); }

  async resolveIssue(issue: SyncIssue, choice: IssueChoice): Promise<void> {
    if (issue.id.startsWith("local_") || issue.id.startsWith("apply_") || issue.id.startsWith("operation_") || issue.id.startsWith("snapshot_")) {
      if (choice === "dismiss") await this.store.transaction((state) => { const found = state.issues.find((item) => item.id === issue.id); if (found) found.state = "dismissed"; });
      else await this.prepareReconciliation();
      return;
    }
    const reply = await this.call("keeper.browser.issue.resolve", { id: issue.id as KeeperId<"BrowserIssue">, choice });
    await this.store.transaction((state) => { state.in_flight = null; this.acceptReplyInTransaction(state, reply); });
    await drainApplyQueue(this.store, this.browser.bookmarks);
  }

  private acceptReplyInTransaction(state: KeeperState, reply: BrowserSyncReply): void {
    // Issue resolution has no local batch to retire; remote changes still pass through the same durable apply queue.
    queueRemoteChanges(state, reply);
    state.issues = state.issues.filter((issue) => issue.id !== reply.issues.find((item) => item.id === issue.id)?.id || reply.issues.find((item) => item.id === issue.id)?.state === "open");
    this.mergeIssues(state, reply.issues.map(publicIssue));
  }

  async disconnect(): Promise<void> { await this.store.transaction((state) => { state.disconnected = true; state.diagnostics.syncing = false; state.in_flight = null; refreshDiagnostics(state); }); await this.updateBadge(); }
  async connect(): Promise<void> { await this.store.transaction((state) => { state.disconnected = false; refreshDiagnostics(state); }); await this.sync(); }
  async revoke(): Promise<void> {
    const state = await this.state();
    await this.store.transaction((draft) => {
      draft.credential = null;
      draft.identity = null;
      draft.in_flight = null;
      draft.applies = [];
      draft.outbox = [];
      draft.reconcile = null;
      draft.reconcile_chunks = {};
      draft.disconnected = true;
      draft.diagnostics.last_error = "Pair again to resume sync. Chrome bookmarks and safety backups were kept.";
      draft.diagnostics.last_error_code = "keeper.profile_revoked";
      refreshDiagnostics(draft);
    });
    if (state.credential && state.server) {
      if (state.profile) await new KeeperClient({ server: state.server, key: state.credential.key }, this.options.transport).call("keeper.profile.revoke", { profile: state.profile.id }).catch(() => {});
      await revokeKey(state.server, state.credential.key, this.options.transport).catch(() => {});
    }
    await this.updateBadge();
  }
  async resetLocal(): Promise<void> {
    const installation = randomId("installation");
    await this.store.clear();
    await this.store.write(freshState(installation), 0);
  }

  async refreshOverview(): Promise<void> {
    const overview = await this.call("keeper.start", {});
    await this.store.transaction((state) => {
      state.overview = overview;
      state.default_board_id = overview.preference?.default_board_id ?? state.default_board_id;
      state.default_folder_id = overview.preference?.default_folder_id ?? state.default_folder_id;
      refreshDiagnostics(state);
    });
  }

  scheduleRetry(delayMinutes = 15): void { this.browser.alarms.create("keeper.sync", { delayInMinutes: delayMinutes, periodInMinutes: 15 }); }

  async updateBadge(): Promise<void> {
    const state = await this.state();
    const attention = !state.credential && state.profile || state.issues.some((issue) => issue.state === "open" && issue.kind === "conflict");
    await this.browser.action.setBadgeBackgroundColor({ color: "#b32834" });
    await this.browser.action.setBadgeText({ text: attention ? "!" : "" });
  }

  private mergeIssues(state: KeeperState, issues: SyncIssue[]): void {
    for (const issue of issues) {
      const index = state.issues.findIndex((item) => item.id === issue.id);
      if (index >= 0) state.issues[index] = issue; else state.issues.push(issue);
    }
  }
  private async addLocalIssue(issue: SyncIssue): Promise<void> { await this.store.transaction((state) => { this.mergeIssues(state, [issue]); refreshDiagnostics(state); }); }
}

function toSnapshot(node: import("../platform/chrome").BookmarkTreeNode, old: NodeSnapshot | undefined, state: KeeperState): NodeSnapshot {
  return { chrome_id: node.id, kind: node.url === undefined ? "folder" : "bookmark", parent_chrome_id: node.parentId ?? null, title: boundedText(node.title, 2048), url: node.url ?? null, position: node.index ?? 0, added_at: node.dateAdded ?? null, present: true, keeper_row_id: old?.keeper_row_id ?? null, content_hash: old?.content_hash ?? null, root_chrome_id: old?.root_chrome_id ?? "", mapping_generation: old?.mapping_generation ?? state.generation ?? "" };
}

function backoff(attempt: number, asked: number | null): number {
  if (asked) return Math.min(3_600_000, asked);
  const ceiling = Math.min(15 * 60_000, 1000 * 2 ** Math.min(10, attempt));
  return Math.floor(ceiling / 2 + Math.random() * ceiling / 2);
}
