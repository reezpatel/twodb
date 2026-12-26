import type { BrowserLocalChange } from "../api/protocol";
import { KeeperApiError, KeeperClient } from "../api/client";
import type { BrowserRemoteChange, BrowserSyncReply } from "../api/keeper.generated";
import type { BrowserBookmarks } from "../platform/chrome";
import type { KeeperState, RemoteApply } from "../state";
import { refreshDiagnostics } from "../state";
import type { StateStore } from "../store";
import { KeeperApiError as ApiError } from "../api/client";
import { checkedNode, contentHash } from "./tree";

export async function drainApplyQueue(store: StateStore, bookmarks: BrowserBookmarks): Promise<boolean> {
  let state = await store.read();
  if (!state) throw new Error("keeper.not_initialized");
  while (state?.applies.length) {
    const apply = state.applies[0]!;
    if (apply.state === "written") {
      await finishApply(store, apply);
      state = await store.read();
      continue;
    }
    let failure: unknown = null;
    try {
      const actualId = await performChromeChange(bookmarks, apply);
      await store.transaction((draft) => {
        const found = draft.applies.find((item) => item.intent_id === apply.intent_id);
        if (found) {
          found.actual_chrome_id = actualId;
          // The real Chrome id is durable before the create event can be consumed or a child apply starts.
          found.state = "written";
          found.written_at = Date.now();
        }
      });
    } catch (error) {
      failure = error;
      const message = safeError(error);
      await store.transaction((draft) => {
        const found = draft.applies.find((item) => item.intent_id === apply.intent_id);
        if (found) found.attempts += 1;
        draft.diagnostics.last_error = message;
        draft.diagnostics.last_error_code = errorCode(error);
        const repeated = (found?.attempts ?? 0) >= 2;
        if (repeated && !draft.issues.some((issue) => issue.id === `apply_${apply.intent_id}` && issue.state === "open")) {
          draft.issues.push({
            id: `apply_${apply.intent_id}`, kind: "apply_failed", code: errorCode(error), details: message,
            chrome_id: apply.chrome_id ?? apply.node?.chrome_id ?? null, row_id: apply.keeper_row_id,
            operation_id: apply.operation_id, created_at: Date.now(), state: "open",
          });
          draft.reconcile = null;
        }
        refreshDiagnostics(draft);
      });
    }
    if (failure) return false;
    await finishApply(store, apply);
    state = await store.read();
  }
  return true;
}

async function finishApply(store: StateStore, apply: RemoteApply): Promise<void> {
  await store.transaction((state) => {
    const found = state.applies.find((item) => item.intent_id === apply.intent_id);
    if (!found || found.state !== "written") return;
    const id = found.actual_chrome_id ?? found.node?.chrome_id ?? found.chrome_id;
    if (id) {
      if (found.operation === "remove") delete state.nodes[id];
      else if (found.node) {
        const old = state.nodes[id];
        const value = checkedNode(found.node);
        const node = { ...value, chrome_id: id, root_chrome_id: old?.root_chrome_id ?? findRoot(state, value), keeper_row_id: found.keeper_row_id ?? old?.keeper_row_id ?? null, content_hash: contentHash(value), mapping_generation: state.generation ?? "" };
        state.nodes[id] = node;
        if (found.operation === "create" && found.chrome_id && found.chrome_id !== id) delete state.nodes[found.chrome_id];
      }
    }
    state.applies = state.applies.filter((item) => item.intent_id !== apply.intent_id);
    const pending = state.remote_page;
    if (pending && found.revision === pending.after_revision + 1) pending.after_revision = found.revision;
    if (pending && state.applies.length === 0 && pending.after_revision >= pending.next_revision) {
      state.cursor = pending.after_revision;
      // The next request persists this cursor before it is sent. A lost reply repeats the same acknowledgement batch.
    }
    refreshDiagnostics(state);
  });
}

function findRoot(state: KeeperState, node: BrowserRemoteChange["node"]): string {
  let parent = node?.parent_chrome_id ? state.nodes[node.parent_chrome_id] : undefined;
  const seen = new Set<string>();
  while (parent && !seen.has(parent.chrome_id)) {
    if (parent.root_chrome_id) return parent.root_chrome_id;
    seen.add(parent.chrome_id);
    parent = parent.parent_chrome_id ? state.nodes[parent.parent_chrome_id] : undefined;
  }
  return node?.chrome_id ?? "";
}

async function performChromeChange(bookmarks: BrowserBookmarks, apply: RemoteApply): Promise<string> {
  const id = apply.actual_chrome_id ?? apply.chrome_id ?? apply.node?.chrome_id;
  if (apply.operation === "remove") {
    if (!id) return "";
    try {
      const [node] = await bookmarks.get(id);
      if (!node) return id;
      if (node.url === undefined) await bookmarks.removeTree(id); else await bookmarks.remove(id);
    } catch (error) {
      if (!/not found|can't find|no bookmark/i.test(String(error))) throw error;
    }
    return id;
  }
  const node = apply.node;
  if (!node) throw new ApiError("keeper.invalid", "The remote change has no bookmark value.");
  if (apply.operation === "create" || apply.operation === "restore") {
    if (id) {
      try {
        const [existing] = await bookmarks.get(id);
        if (existing && (existing.url ?? null) === (node.url ?? null) && existing.title === node.title) return existing.id;
      } catch { /* A prior create may have succeeded with a server-assigned id; idempotent apply below handles it. */ }
    }
    const created = await bookmarks.create({ parentId: node.parent_chrome_id ?? undefined, index: node.position, title: node.title, url: node.url ?? undefined });
    if (created.url === undefined && apply.chrome_id && apply.chrome_id !== created.id) {
      // Folder recursion is represented by separate ordered remote changes. A placeholder never substitutes for them.
    }
    return created.id;
  }
  if (!id) throw new ApiError("keeper.mapping_missing", "The remote change has no Chrome mapping.");
  const [existing] = await bookmarks.get(id);
  if (!existing) throw new ApiError("keeper.mapping_missing", "The mapped Chrome bookmark no longer exists.");
  if (apply.operation === "update" && existing.title === node.title && (existing.url ?? null) === (node.url ?? null)) return id;
  if (apply.operation === "move") {
    await bookmarks.move(id, { parentId: apply.parent_chrome_id ?? node.parent_chrome_id ?? undefined, index: apply.position ?? node.position });
  } else {
    await bookmarks.update(id, { title: node.title, url: node.url ?? undefined });
    if (apply.parent_chrome_id || apply.position !== null) await bookmarks.move(id, { parentId: apply.parent_chrome_id ?? node.parent_chrome_id ?? undefined, index: apply.position ?? node.position });
  }
  return id;
}

function errorCode(error: unknown): string {
  return error instanceof KeeperApiError ? error.code : "keeper.apply_failed";
}
function safeError(error: unknown): string {
  if (error instanceof KeeperApiError) return error.message;
  return "Chrome could not apply a remote change. Retry or reconcile before changing it again.";
}

/** Advance only a contiguous, completely applied page prefix. */
export function queueRemoteChanges(state: KeeperState, reply: BrowserSyncReply, sentChanges: BrowserLocalChange[] = state.in_flight?.changes ?? []): boolean {
  if (state.generation && reply.generation !== state.generation) throw new ApiError("keeper.cursor_reset", "The hub changed the reconciliation generation.");
  if (!state.generation) state.generation = reply.generation;
  const localEchoes = new Set(sentChanges.map((change) => change.operation_id));
  const localById = new Map(sentChanges.map((change) => [change.operation_id, change]));
  const known = new Set(state.applies.map((apply) => apply.intent_id));
  const sorted = [...reply.changes].sort((left, right) => left.revision - right.revision);
  const previousPage = state.remote_page;
  const page = { after_revision: Math.max(state.cursor, previousPage?.after_revision ?? 0), next_revision: reply.next_revision ?? Math.max(state.cursor, previousPage?.after_revision ?? 0, ...sorted.map((change) => change.revision)), head_revision: Math.max(reply.head_revision, previousPage?.after_revision ?? 0), generation: reply.generation, acknowledged: false };
  state.remote_page = page;
  let expected = page.after_revision + 1;
  for (const change of sorted) {
    if (change.revision <= state.cursor) continue;
    if (change.revision !== expected) throw new ApiError("keeper.cursor_reset", "The remote change feed has a gap; reconcile before continuing.");
    const echoed = localEchoes.has(change.operation_id);
    if (echoed) {
      const local = localById.get(change.operation_id);
      if (local?.chrome_id) {
        const old = state.nodes[local.chrome_id];
        if (change.node && old) state.nodes[local.chrome_id] = { ...old, content_hash: contentHash(checkedNode(change.node)), keeper_row_id: change.keeper_row_id ?? old.keeper_row_id };
      }
      expected = change.revision + 1;
      if (state.remote_page) state.remote_page.after_revision = Math.max(state.remote_page.after_revision, change.revision);
      continue;
    }
    if (!known.has(`apply_${change.revision}_${change.operation_id}`)) state.applies.push({ ...change, intent_id: `apply_${change.revision}_${change.operation_id}`, state: "pending", attempts: 0 });
    expected = change.revision + 1;
  }
  page.next_revision = reply.next_revision ?? Math.max(page.after_revision, ...sorted.map((change) => change.revision));
  page.head_revision = Math.max(reply.head_revision, page.after_revision);
  return state.applies.length === 0 && (reply.next_revision === null || page.next_revision <= page.after_revision);
}

export { KeeperClient };
