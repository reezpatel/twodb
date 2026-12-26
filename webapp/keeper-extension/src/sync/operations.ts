import type { BrowserLocalChange } from "../api/protocol";
import type { LocalOperation, NodeSnapshot, RemoteApply, SyncIssue } from "../state";
import { randomId } from "../util";
import { asBrowserNode, checkedNode, contentHash, removalIssue, subtree } from "./tree";

export function makeLocalOperation(node: NodeSnapshot, operation: BrowserLocalChange["operation"], baseHash: string | null = node.content_hash): LocalOperation {
  return {
    operation_id: randomId("kop"), operation, node: asBrowserNode(node), chrome_id: node.chrome_id,
    parent_chrome_id: node.parent_chrome_id, position: node.position, base_hash: baseHash, descendants: [],
    created_at: Date.now(), attempts: 0,
  };
}

/** Coalesce only same-node intent. Distinct Chrome nodes and duplicate URLs are never merged. */
export function enqueueOperation(outbox: LocalOperation[], next: LocalOperation): LocalOperation[] {
  const previousIndex = outbox.findIndex((operation) => operation.chrome_id === next.chrome_id && operation.operation !== "remove");
  if (previousIndex < 0) return [...outbox, next];
  const previous = outbox[previousIndex]!;
  if (next.operation === "remove") return [...outbox.filter((_, index) => index !== previousIndex), next];
  const merged: LocalOperation = {
    ...next,
    operation_id: previous.operation_id,
    operation: previous.operation === "create" ? "create" : next.operation,
    base_hash: previous.base_hash,
  };
  return outbox.map((operation, index) => index === previousIndex ? merged : operation);
}

export function consumeChromeEvent(outbox: LocalOperation[], applies: RemoteApply[], chromeId: string, actual: NodeSnapshot): { outbox: LocalOperation[]; applies: RemoteApply[]; consumed: boolean } {
  const hash = contentHash(actual);
  const intentIndex = applies.findIndex((apply) => {
    if (apply.state !== "pending") return false;
    if (apply.operation === "remove") return false;
    if (apply.chrome_id && apply.chrome_id !== chromeId) return false;
    if (apply.actual_chrome_id && apply.actual_chrome_id !== chromeId) return false;
    return apply.node ? contentHash(checkedNode(apply.node)) === hash : true;
  });
  if (intentIndex < 0) return { outbox, applies, consumed: false };
  const appliesNext = applies.map((apply, index) => index === intentIndex ? { ...apply, state: "written" as const, actual_chrome_id: chromeId, written_at: Date.now() } : apply);
  return { outbox, applies: appliesNext, consumed: true };
}

/** A removal manifest is all-or-nothing. If it cannot be proved, no remove operation is returned. */
export function removalOperations(nodes: Record<string, NodeSnapshot>, rootId: string): { operations: LocalOperation[]; issue: SyncIssue | null; present: NodeSnapshot[] } {
  const descendants = subtree(nodes, rootId);
  const root = nodes[rootId];
  if (!root) return { operations: [], issue: removalIssue(rootId), present: [] };
  const reachable = reachableIds(nodes, rootId);
  const orphans = Object.values(nodes).filter((node) => node.present && node.root_chrome_id === root.root_chrome_id && !reachable.has(node.chrome_id) && isUnderBrokenParent(nodes, node, rootId));
  if (!root || descendants.length === 0 || descendants[0]?.chrome_id !== rootId || descendants.some((node) => !node.root_chrome_id || !node.mapping_generation) || orphans.length > 0) {
    return { operations: [], issue: removalIssue(rootId), present: [] };
  }
  const operations = descendants.filter((node) => node.present).map((node) => ({
    ...makeLocalOperation({ ...node, present: false }, "remove"),
    operation_id: `remove_${rootId}_${node.chrome_id}_${node.mapping_generation}`,
  }));
  const rootOperation = operations.find((operation) => operation.chrome_id === rootId);
  if (!rootOperation) return { operations: [], issue: removalIssue(rootId), present: [] };
  const manifestNodes = descendants.filter((node) => node.present).map(asBrowserNode);
  rootOperation.descendants = manifestNodes.map((node) => node.chrome_id);
  rootOperation.removal_manifest = {
    root_chrome_id: rootId,
    descendants: manifestNodes,
    complete: true,
    snapshot_hash: contentHash({ ...root, present: false }),
  };
  // One batch id protects this atomic manifest even for a subtree too large for ordinary chunking.
  return { operations, issue: null, present: descendants.filter((node) => node.present) };
}

function reachableIds(nodes: Record<string, NodeSnapshot>, rootId: string): Set<string> {
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id) || !nodes[id]?.present) return;
    visited.add(id);
    for (const child of Object.values(nodes)) if (child.parent_chrome_id === id) visit(child.chrome_id);
  };
  visit(rootId);
  return visited;
}
function isUnderBrokenParent(nodes: Record<string, NodeSnapshot>, node: NodeSnapshot, rootId: string): boolean {
  const visited = new Set<string>();
  let parent = node.parent_chrome_id;
  while (parent && !visited.has(parent)) {
    visited.add(parent);
    if (parent === rootId) return true;
    parent = nodes[parent]?.parent_chrome_id ?? null;
  }
  // A missing parent inside this root's persisted snapshot is conservatively treated as relevant to removal.
  return node.root_chrome_id === nodes[rootId]?.root_chrome_id && visited.size > 0 && !nodes[node.parent_chrome_id ?? ""];
}
