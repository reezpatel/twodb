// RPC transport. The console owns identity and Space scoping.
import type { ConsolePluginContext } from "@twodb/plugin-sdk/browser";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

let host: Pick<ConsolePluginContext, "call"> | null = null;

/** Bind the client to the console host. Called once by the plugin's root component. */
export function bindApi(context: Pick<ConsolePluginContext, "call">) {
  host = context;
}

async function rpc<T>(method: string, payload: unknown): Promise<T> {
  if (!host) throw new ApiError(0, "not_mounted", "Tactick is not mounted in the console yet");
  try {
    return await host.call<T>(method, payload);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause ?? "error");
    throw new ApiError(0, message, message);
  }
}

/** Small internal path adapter: UI paths map to explicit plugin RPC methods. */
const ROUTES: Record<string, Record<string, string>> = {
  "/smart-tickets": { GET: "smartTickets.list" },
  "/calendar": { GET: "calendar.list" },
  "/space-defaults": { GET: "spaceDefaults.list", PUT: "spaceDefaults.set" },
  "/habits": { GET: "habits.list", POST: "habits.create" },
  "/habits/*": { PATCH: "habits.update", DELETE: "habits.delete" },
  "/habits/*/log": { POST: "habits.log" },
  "/boards": { GET: "boards.list", POST: "boards.create" },
  "/boards/*": { GET: "boards.get", PATCH: "boards.update", DELETE: "boards.delete" },
  "/boards/*/archive": { POST: "boards.archive" },
  "/boards/*/config": { GET: "config.get" },
  "/boards/*/statuses": { POST: "statuses.create" },
  "/boards/*/statuses/*": { PATCH: "statuses.update", DELETE: "statuses.delete" },
  "/boards/*/ticket-types": { POST: "ticketTypes.create" },
  "/boards/*/ticket-types/*": { PATCH: "ticketTypes.update", DELETE: "ticketTypes.delete" },
  "/boards/*/label-groups": { POST: "labelGroups.create" },
  "/boards/*/label-groups/*": { PATCH: "labelGroups.update", DELETE: "labelGroups.delete" },
  "/boards/*/labels": { POST: "labels.create" },
  "/boards/*/labels/*": { PATCH: "labels.update", DELETE: "labels.delete" },
  "/boards/*/custom-fields": { POST: "customFields.create" },
  "/boards/*/custom-fields/*": { PATCH: "customFields.update", DELETE: "customFields.delete" },
  "/boards/*/custom-fields/*/options": { POST: "customFieldOptions.create" },
  "/boards/*/custom-fields/*/options/*": { PATCH: "customFieldOptions.update", DELETE: "customFieldOptions.delete" },
  "/boards/*/tickets": { GET: "tickets.list", POST: "tickets.create" },
  "/boards/*/tickets/bulk": { POST: "tickets.bulkUpdate" },
  "/tickets/*": { GET: "tickets.get", PATCH: "tickets.update", DELETE: "tickets.delete" },
  "/tickets/*/complete": { POST: "tickets.complete" },
  "/tickets/*/archive": { POST: "tickets.archive" },
  "/tickets/*/comments": { POST: "comments.create" },
  "/tickets/*/comments/*": { PATCH: "comments.update", DELETE: "comments.delete" },
  "/tickets/*/activity": { GET: "activity.list" },
  "/tickets/*/watch": { PUT: "watchers.set" },
  "/tickets/*/checklists": { POST: "checklists.create" },
  "/tickets/*/checklists/*": { PATCH: "checklists.update", DELETE: "checklists.delete" },
  "/tickets/*/checklists/*/items": { POST: "checklistItems.create" },
  "/tickets/*/checklist-items/*": { PATCH: "checklistItems.update", DELETE: "checklistItems.delete" },
  "/tickets/*/links": { POST: "links.create" },
  "/tickets/*/links/*": { DELETE: "links.delete" },
  "/tickets/*/fields/*": { PUT: "fieldValues.set" },
  "/tickets/*/dev-links": { POST: "devLinks.create" },
  "/tickets/*/dev-links/*": { PATCH: "devLinks.update", DELETE: "devLinks.delete" },
  "/tickets/*/attachments": { POST: "attachments.upload" },
  "/tickets/*/attachments/*": { GET: "attachments.download", DELETE: "attachments.delete" },
};
const patterns = Object.keys(ROUTES).sort((a, b) => b.length - a.length);
function resolve(method: string, path: string): { method: string; params: Record<string, string> } {
  const clean = path.split("?")[0];
  const segments = clean.split("/").filter(Boolean);
  for (const pattern of patterns) {
    const expected = pattern.split("/").filter(Boolean);
    if (expected.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let wildcard = 0;
    const match = expected.every((part, i) => {
      if (part === "*") {
        params[`p${wildcard++}`] = decodeURIComponent(segments[i]);
        return true;
      }
      return part === segments[i];
    });
    if (!match) continue;
    const rpcMethod = ROUTES[pattern][method];
    if (!rpcMethod) throw new ApiError(0, "method_not_allowed", `${method} ${clean}`);
    return { method: rpcMethod, params };
  }
  throw new ApiError(0, "unknown_route", `${method} ${clean}`);
}
const PARAM_KEYS: Record<string, string[]> = {
  "habits.update": ["id"],
  "habits.delete": ["id"],
  "habits.log": ["id"],
  "boards.get": ["boardId"],
  "boards.update": ["boardId"],
  "boards.delete": ["boardId"],
  "boards.archive": ["boardId"],
  "config.get": ["boardId"],
  "statuses.create": ["boardId"],
  "statuses.update": ["boardId", "id"],
  "statuses.delete": ["boardId", "id"],
  "ticketTypes.create": ["boardId"],
  "ticketTypes.update": ["boardId", "id"],
  "ticketTypes.delete": ["boardId", "id"],
  "labelGroups.create": ["boardId"],
  "labelGroups.update": ["boardId", "id"],
  "labelGroups.delete": ["boardId", "id"],
  "labels.create": ["boardId"],
  "labels.update": ["boardId", "id"],
  "labels.delete": ["boardId", "id"],
  "customFields.create": ["boardId"],
  "customFields.update": ["boardId", "id"],
  "customFields.delete": ["boardId", "id"],
  "customFieldOptions.create": ["boardId", "fieldId"],
  "customFieldOptions.update": ["boardId", "fieldId", "id"],
  "customFieldOptions.delete": ["boardId", "fieldId", "id"],
  "tickets.list": ["boardId"],
  "tickets.create": ["boardId"],
  "tickets.bulkUpdate": ["boardId"],
  "tickets.get": ["ticketId"],
  "tickets.update": ["ticketId"],
  "tickets.delete": ["ticketId"],
  "tickets.archive": ["ticketId"],
  "comments.create": ["ticketId"],
  "comments.update": ["ticketId", "id"],
  "comments.delete": ["ticketId", "id"],
  "activity.list": ["ticketId"],
  "watchers.set": ["ticketId"],
  "checklists.create": ["ticketId"],
  "checklists.update": ["ticketId", "id"],
  "checklists.delete": ["ticketId", "id"],
  "checklistItems.create": ["ticketId", "checklistId"],
  "checklistItems.update": ["ticketId", "id"],
  "checklistItems.delete": ["ticketId", "id"],
  "links.create": ["ticketId"],
  "links.delete": ["ticketId", "id"],
  "fieldValues.set": ["ticketId", "fieldId"],
  "devLinks.create": ["ticketId"],
  "devLinks.update": ["ticketId", "id"],
  "devLinks.delete": ["ticketId", "id"],
  "attachments.upload": ["ticketId"],
  "attachments.download": ["ticketId", "id"],
  "attachments.delete": ["ticketId", "id"],
};

function namedParams(method: string, params: Record<string, string>, body: Record<string, unknown>): Record<string, unknown> {
  const keys = PARAM_KEYS[method] ?? [];
  const out: Record<string, unknown> = { ...body };
  let i = 0;
  for (const key of keys) {
    if (params[`p${i}`] !== undefined && !(key in out)) out[key] = params[`p${i}`];
    i += 1;
  }
  return out;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { method: rpcMethod, params } = resolve(method, path);
  const parsed = parseQuery(path);
  const payload = namedParams(rpcMethod, params, body !== undefined && typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {});
  for (const [k, v] of Object.entries(parsed)) if (!(k in payload)) payload[k] = v;
  return rpc<T>(rpcMethod, payload);
}

export const api = <T = any>(method: string, path: string, body?: unknown): Promise<T> => call<T>(method, path, body);
export const get = <T = any>(p: string) => api<T>("GET", p);
export const post = <T = any>(p: string, b: unknown = {}) => api<T>("POST", p, b);
export const patch = <T = any>(p: string, b: unknown) => api<T>("PATCH", p, b);
export const put = <T = any>(p: string, b: unknown) => api<T>("PUT", p, b);
export const del = <T = any>(p: string) => api<T>("DELETE", p);

export function qs(params: Record<string, unknown>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "" && v !== false) u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** Query string → payload object (the legacy GETs passed filters in the query; RPCs take them in the payload). */
export function parseQuery(path: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const q = path.split("?")[1];
  if (!q) return out;
  for (const [k, v] of new URLSearchParams(q)) out[k] = k === "spaceIds" ? v.split(",").filter(Boolean) : v === "true" ? true : v === "false" ? false : v;
  return out;
}

/** Attachments are uploaded as base64 (the host RPC transport is JSON); the download returns base64 → a blob URL. */
export async function uploadAttachment(ticketId: string, file: File) {
  const dataBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return post<{ id: string }>(`/tickets/${ticketId}/attachments`, {
    fileName: file.name,
    contentType: file.type || "application/octet-stream",
    dataBase64,
  });
}

export async function attachmentUrl(ticketId: string, id: string): Promise<string> {
  const res = await get<{ dataBase64: string; contentType: string }>(`/tickets/${ticketId}/attachments/${id}`);
  return `data:${res.contentType};base64,${res.dataBase64}`;
}
