/** Fixed anonymous TwoDrive HTTP API. No arbitrary RPC or plugin path proxy is exposed. */
export interface PublicNode {
  id: string;
  kind: "file" | "folder";
  name: string;
  size: number;
  mime: string;
  updated_at: number;
}
export interface PublicBootstrap {
  root: PublicNode;
  items: PublicNode[];
  breadcrumb: { id: string | null; name: string }[];
  next: string | null;
  expires_at: number | null;
}
export interface PublicArchive {
  id: string;
  state: "queued" | "running" | "ready" | "failed" | "cancelled" | "expired";
  files_done: number;
  files_total: number;
  bytes_done: number;
  bytes_total: number;
  error: string | null;
}
export interface PublicLinkFailure extends Error { code?: string }

const endpoint = "/api/b/twodrive/public";
async function answer<T>(response: Response): Promise<T> {
  if (response.ok) return response.json() as Promise<T>;
  const body = await response.json().catch(() => null) as { error?: { message?: string; data?: { code?: string } } } | null;
  const error = new Error(body?.error?.message ?? `The shared link could not be opened (${response.status}).`) as PublicLinkFailure;
  error.code = body?.error?.data?.code;
  throw error;
}

export async function exchangePublicSecret(fragment: string): Promise<{ url: string }> {
  const parameters = new URLSearchParams(fragment.replace(/^#/, ""));
  const workspace = parameters.get("w") ?? "";
  const link = parameters.get("l") ?? "";
  const secret = parameters.get("k") ?? "";
  if (!workspace || !link || !secret) throw new Error("This shared link is incomplete. Ask the sender for the original link.");
  const response = await fetch(`${endpoint}/session?workspace=${encodeURIComponent(workspace)}`, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspace, link_id: link, secret }),
  });
  return answer<{ url: string }>(response);
}

export async function publicBootstrap(nodeId?: string, cursor?: string | null): Promise<PublicBootstrap> {
  const query = new URLSearchParams();
  if (nodeId) query.set("node", nodeId);
  if (cursor) query.set("cursor", cursor);
  const response = await fetch(`${endpoint}/browse?${query}`, { credentials: "same-origin", cache: "no-store" });
  return answer<PublicBootstrap>(response);
}

export async function publicArchive(nodeId?: string): Promise<PublicArchive> {
  const response = await fetch(`${endpoint}/archive`, {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "content-type": "application/json" }, body: JSON.stringify({ node_id: nodeId ?? null }),
  });
  return answer<PublicArchive>(response);
}

export async function publicArchiveStatus(id: string): Promise<PublicArchive> {
  return answer<PublicArchive>(await fetch(`${endpoint}/archive/${encodeURIComponent(id)}`, { credentials: "same-origin", cache: "no-store" }));
}

export function publicFileUrl(nodeId: string, download = false): string {
  return `${endpoint}/${download ? "download" : "preview"}/${encodeURIComponent(nodeId)}`;
}
export function publicArchiveUrl(id: string): string { return `${endpoint}/archive/${encodeURIComponent(id)}/download`; }

export async function publicBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) { await answer(response); throw new Error("This file could not be read."); }
  return response.blob();
}

/** Pure parser used by tests before any network request. */
export function parsePublicFragment(fragment: string): { workspace: string; link: string; secret: string } | null {
  const p = new URLSearchParams(fragment.replace(/^#/, ""));
  const workspace = p.get("w"); const link = p.get("l"); const secret = p.get("k");
  return workspace && link && secret ? { workspace, link, secret } : null;
}
