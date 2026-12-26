import { KeeperApiError } from "../api/client";
import type { BrowserLocalChange, BrowserSync } from "../api/protocol";
import type { KeeperState } from "../state";
import { packOperations } from "./batch";
import { requestHash, stableJson } from "./backup";
import { randomId } from "../util";
import { asBrowserNode, hashString } from "./tree";

export async function prepareSyncBatch(state: KeeperState): Promise<BrowserSync | null> {
  if (state.in_flight) return state.in_flight.request;
  if (!state.profile || state.reconcile) return null;
  if (state.remote_page && !state.applies.length && !state.remote_page.acknowledged) {
    const page = state.remote_page;
    return withBatch(state, { profile: state.profile.id, batch_id: `ack_${page.generation}_${page.after_revision}`, after_revision: page.after_revision, generation: null, changes: [], count: 0 }, [], "sync");
  }
  if (!state.outbox.length && !state.remote_page && !state.sync_requested) return null;
  if (!state.outbox.length && state.remote_page && state.remote_page.acknowledged) return null;
  const packed = packOperations(state.outbox);
  if (!packed.changes.length && state.outbox.length) throw new KeeperApiError("keeper.limit", "An atomic subtree operation exceeds the safe batch limit. Full reconciliation is required before any removal.");
  const request: BrowserSync = { profile: state.profile.id, batch_id: randomId("batch"), after_revision: state.cursor, generation: null, changes: packed.changes, count: packed.changes.length };
  return withBatch(state, request, packed.operationIds, "sync");
}

export async function withBatch(state: KeeperState, request: BrowserSync, operationIds: string[], kind: "sync" | "reconcile" | "roots"): Promise<BrowserSync> {
  state.in_flight = { id: request.batch_id, operation_ids: operationIds, changes: request.changes as import("../state").LocalOperation[], request_hash: await requestHash(request), request, started_at: Date.now(), kind };
  return request;
}

/** Every chunk is materialized once into durable state; upload releases it after acknowledgement. */
export function buildReconcileChunks(state: KeeperState): { session: NonNullable<KeeperState["reconcile"]>; chunks: Record<string, BrowserLocalChange[]> } {
  if (!state.generation) throw new Error("keeper.cursor_reset: No reconciliation generation is available.");
  const nodes = Object.values(state.nodes).filter((node) => node.present && state.roots.some((root) => root.enabled && root.chrome_id === node.root_chrome_id));
  const chunks: Record<string, BrowserLocalChange[]> = {};
  const ids: string[] = [];
  for (const root of state.roots.filter((choice) => choice.enabled)) {
    const rootNodes = nodes.filter((node) => node.root_chrome_id === root.chrome_id);
    const total = Math.max(1, Math.ceil(rootNodes.length / 400));
    for (let chunkIndex = 0; chunkIndex < total; chunkIndex += 1) {
      const id = `snapshot_${state.generation}_${root.chrome_id}_${chunkIndex}`;
      const values = rootNodes.slice(chunkIndex * 400, (chunkIndex + 1) * 400).map(asBrowserNode);
      const operation: BrowserLocalChange = {
        operation_id: id, operation: "snapshot", node: null, chrome_id: root.chrome_id,
        parent_chrome_id: null, position: null, base_hash: null, descendants: [],
        chunk: { root_chrome_id: root.chrome_id, index: chunkIndex, count: values.length, total, nodes: values, final: chunkIndex === total - 1, request_hash: hashString(stableJson(values)) },
      };
      chunks[id] = packOperations([{ ...operation, created_at: Date.now(), attempts: 0 }]).changes;
      ids.push(id);
    }
  }
  return { session: { generation: state.generation, server_started: false, started_at: Date.now(), next_chunk: 0, complete_upload: ids.length === 0, snapshot_hash: hashString(stableJson(nodes.map(asBrowserNode))), chunk_ids: ids, applied: false }, chunks };
}

export async function prepareReconcileBatch(state: KeeperState): Promise<BrowserSync | null> {
  if (!state.profile || !state.reconcile) return null;
  if (state.in_flight) return state.in_flight.request;
  const session = state.reconcile;
  if (!session.server_started) return withBatch(state, { profile: state.profile.id, batch_id: `reconcile_start_${session.generation}`, after_revision: state.cursor, generation: session.generation, changes: [], count: 0 }, [], "roots");
  const id = session.chunk_ids[session.next_chunk];
  if (id) {
    const changes = state.reconcile_chunks[id] ?? [];
    return withBatch(state, { profile: state.profile.id, batch_id: id, after_revision: state.cursor, generation: session.generation, changes, count: changes.length }, changes.map((change) => change.operation_id), "reconcile");
  }
  if (!session.complete_upload) return withBatch(state, { profile: state.profile.id, batch_id: `reconcile_complete_${session.generation}`, after_revision: state.cursor, generation: session.generation, changes: [], count: 0 }, [], "roots");
  if (state.applies.length) return null;
  if (!session.applied) return withBatch(state, { profile: state.profile.id, batch_id: `reconcile_exported_${session.generation}`, after_revision: state.cursor, generation: session.generation, changes: [], count: 0 }, [], "roots");
  const page = state.remote_page;
  if (page && !page.acknowledged) return withBatch(state, { profile: state.profile.id, batch_id: `ack_${page.generation}_${page.after_revision}`, after_revision: page.after_revision, generation: null, changes: [], count: 0 }, [], "sync");
  return withBatch(state, { profile: state.profile.id, batch_id: `reconcile_finish_${session.generation}_${session.snapshot_hash}`, after_revision: state.cursor, generation: session.generation, activation: true, changes: [], count: 0 }, [], "roots");
}
