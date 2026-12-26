import type { BrowserNodeValue, RootChoice } from "../api/keeper.generated";
import type { NodeSnapshot, SyncIssue } from "../state";
import type { BookmarkTreeNode, BrowserBookmarks } from "../platform/chrome";
import { chromeNode } from "../util";

export interface FlatTree { root: RootChoice; nodes: NodeSnapshot[]; complete: boolean; truncated: boolean; root_hash: string }
export const SNAPSHOT_NODE_LIMIT = 100_000;

export function validateRoots(choices: RootChoice[], tree: BookmarkTreeNode[]): RootChoice[] {
  const paths = new Map<string, string[]>();
  walkPaths(tree, [], paths);
  const enabled = choices.filter((choice) => choice.enabled);
  const ids = new Set<string>();
  for (const choice of enabled) {
    if (ids.has(choice.chrome_id)) throw rootError("keeper.invalid", "Each root can only be selected once.");
    ids.add(choice.chrome_id);
    const ancestors = paths.get(choice.chrome_id);
    if (!ancestors) throw rootError("keeper.invalid", "A selected Chrome root no longer exists.");
    for (const other of enabled) {
      if (other.chrome_id === choice.chrome_id) continue;
      const otherPath = paths.get(other.chrome_id)!;
      if (ancestors.length > otherPath.length && otherPath.every((id, index) => ancestors[index] === id)) {
        throw rootError("keeper.folder_cycle", "Selected roots must not contain one another.");
      }
    }
  }
  return choices;
}

function rootError(code: string, message: string): never { throw new Error(`${code}: ${message}`); }

function walkPaths(nodes: BookmarkTreeNode[], parent: string[], output: Map<string, string[]>): void {
  for (const node of nodes) {
    const path = [...parent, node.id];
    output.set(node.id, path);
    if (node.children) walkPaths(node.children, path, output);
  }
}

export function flattenTree(rootNode: BookmarkTreeNode, rootId: string, path: string): FlatTree {
  const nodes: NodeSnapshot[] = [];
  let truncated = false;
  const visit = (node: BookmarkTreeNode, parentId: string | null, index: number): void => {
    if (nodes.length >= SNAPSHOT_NODE_LIMIT) { truncated = true; return; }
    const value = chromeNode(node, parentId, index);
    const children = node.children;
    // Folder nodes are allowed to omit children only in non-snapshot APIs. getSubTree must provide them.
    const complete = value.kind === "bookmark" || Array.isArray(children);
    nodes.push({ ...value, keeper_row_id: null, content_hash: null, root_chrome_id: rootId, mapping_generation: "" });
    if (!complete) truncated = true;
    if (children) children.forEach((child, childIndex) => visit(child, node.id, childIndex));
  };
  visit(rootNode, rootNode.parentId ?? null, rootNode.index ?? 0);
  if (truncated || nodes.length === 0 || nodes[0]?.chrome_id !== rootId) {
    return { root: { chrome_id: rootId, path, enabled: true }, nodes: [], complete: false, truncated: true, root_hash: "" };
  }
  return { root: { chrome_id: rootId, path, enabled: true }, nodes, complete: true, truncated, root_hash: hashString(JSON.stringify(nodes.map(projectNode))) };
}

export async function snapshotRoots(bookmarks: BrowserBookmarks, roots: RootChoice[]): Promise<FlatTree[]> {
  const enabled = roots.filter((root) => root.enabled);
  const output: FlatTree[] = [];
  for (const root of enabled) {
    const subtree = await bookmarks.getSubTree(root.chrome_id);
    if (subtree.length !== 1) return [...output, { root, nodes: [], complete: false, truncated: true, root_hash: "" }];
    const flat = flattenTree(subtree[0]!, root.chrome_id, root.path);
    output.push(flat);
    if (!flat.complete) return output;
  }
  return output;
}

export function projectNode(node: Pick<NodeSnapshot, "kind" | "title" | "url" | "parent_chrome_id" | "position" | "present">): string {
  return JSON.stringify([node.kind, node.title, node.url, node.parent_chrome_id, node.position, node.present]);
}
export function contentHash(node: Pick<NodeSnapshot, "kind" | "title" | "url" | "parent_chrome_id" | "position" | "present">): string {
  return `fnv1a:${hashString(projectNode(node))}`;
}
/** Stable non-crypto comparison hash. Server request hashes can upgrade this without changing mapping identity. */
export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function inSelectedRoot(chromeId: string | null | undefined, nodes: Record<string, NodeSnapshot>, roots: RootChoice[]): string | null {
  if (!chromeId) return null;
  if (roots.some((root) => root.enabled && root.chrome_id === chromeId)) return chromeId;
  const seen = new Set<string>();
  let current: NodeSnapshot | undefined = nodes[chromeId];
  while (current && !seen.has(current.chrome_id)) {
    const node: NodeSnapshot = current;
    seen.add(node.chrome_id);
    if (node.root_chrome_id && roots.some((root) => root.enabled && root.chrome_id === node.root_chrome_id)) return node.root_chrome_id;
    current = node.parent_chrome_id ? nodes[node.parent_chrome_id] : undefined;
  }
  return null;
}

export function subtree(nodes: Record<string, NodeSnapshot>, rootId: string): NodeSnapshot[] {
  const children = new Map<string, NodeSnapshot[]>();
  for (const node of Object.values(nodes)) {
    if (!node.parent_chrome_id) continue;
    const siblings = children.get(node.parent_chrome_id) ?? [];
    siblings.push(node);
    children.set(node.parent_chrome_id, siblings);
  }
  const result: NodeSnapshot[] = [];
  const visit = (id: string): void => {
    const node = nodes[id];
    if (!node) return;
    result.push(node);
    for (const child of children.get(id) ?? []) visit(child.chrome_id);
  };
  visit(rootId);
  // A valid snapshot must have every parent link represented in its selected-root forest.
  for (const node of result) {
    if (node.parent_chrome_id && node.chrome_id !== rootId && !nodes[node.parent_chrome_id]) return [];
  }
  return result.sort((left, right) => right.position - left.position);
}

export function removalIssue(rootId: string): SyncIssue {
  return {
    id: `local_${rootId}_removal`, kind: "needs_reconcile", code: "keeper.cursor_reset",
    details: "This folder's saved descendant map is incomplete. Sync was stopped before any deletion; reconcile to recover it safely.",
    chrome_id: rootId, row_id: null, operation_id: null, created_at: Date.now(), state: "open",
  };
}

export function asBrowserNode(node: NodeSnapshot): BrowserNodeValue {
  return { chrome_id: node.chrome_id, kind: node.kind, parent_chrome_id: node.parent_chrome_id, title: node.title, url: node.url, position: node.position, added_at: node.added_at, present: node.present };
}
export function checkedNode(node: BrowserNodeValue | BrowserNodeValueInput): Pick<NodeSnapshot, "chrome_id" | "kind" | "parent_chrome_id" | "title" | "url" | "position" | "added_at" | "present"> {
  if (node.kind !== "folder" && node.kind !== "bookmark") throw new Error("keeper.invalid: Remote node kind is invalid.");
  return { chrome_id: node.chrome_id, kind: node.kind, parent_chrome_id: node.parent_chrome_id ?? null, title: node.title, url: node.url ?? null, position: node.position, added_at: node.added_at ?? null, present: node.present };
}
export type BrowserNodeValueInput = import("../api/keeper.generated").BrowserNodeValueInput;
