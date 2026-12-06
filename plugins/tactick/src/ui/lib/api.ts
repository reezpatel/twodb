// Thin client over Tactick's RPCs — the same get/post/patch/put/del surface the standalone webapp used against
// its REST API, so the pages are unchanged. Each legacy (method, path, body) call is translated to one plugin
// RPC (plugin.json) and executed by the console host (`context.call`), which owns identity and Space scoping.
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

/** Legacy REST route → RPC method. Item routes carry the id in the path; it moves into the payload. */
const ROUTES: Record<string, Record<string, string>> = {
  "/projects": { GET: "projects.list", POST: "projects.create" },
  "/projects/*": { GET: "projects.get", PATCH: "projects.update", DELETE: "projects.delete" },
  "/projects/*/archive": { POST: "projects.archive" },
  "/projects/*/stats": { GET: "projects.stats" },
  "/projects/*/config": { GET: "config.get" },
  "/projects/*/statuses": { POST: "statuses.create" },
  "/projects/*/statuses/*": { PATCH: "statuses.update", DELETE: "statuses.delete" },
  "/projects/*/ticket-types": { POST: "ticketTypes.create" },
  "/projects/*/ticket-types/*": { PATCH: "ticketTypes.update", DELETE: "ticketTypes.delete" },
  "/projects/*/label-groups": { POST: "labelGroups.create" },
  "/projects/*/label-groups/*": { PATCH: "labelGroups.update", DELETE: "labelGroups.delete" },
  "/projects/*/labels": { POST: "labels.create" },
  "/projects/*/labels/*": { PATCH: "labels.update", DELETE: "labels.delete" },
  "/projects/*/custom-fields": { POST: "customFields.create" },
  "/projects/*/custom-fields/*": { PATCH: "customFields.update", DELETE: "customFields.delete" },
  "/projects/*/custom-fields/*/options": { GET: "customFieldOptions.list", POST: "customFieldOptions.create" },
  "/projects/*/custom-fields/*/options/*": { PATCH: "customFieldOptions.update", DELETE: "customFieldOptions.delete" },

  "/projects/*/tickets": { GET: "tickets.list", POST: "tickets.create" },
  "/projects/*/tickets/bulk": { POST: "tickets.bulkUpdate" },
  "/tickets/*": { GET: "tickets.get", PATCH: "tickets.update", DELETE: "tickets.delete" },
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
  "/tickets/*/documents": { GET: "documentTickets.list" },

  "/projects/*/epics": { GET: "epics.list", POST: "epics.create" },
  "/projects/*/epics/*": { GET: "epics.get", PATCH: "epics.update", DELETE: "epics.delete" },
  "/projects/*/epics/*/labels": { PUT: "epics.setLabels" },
  "/projects/*/milestones": { GET: "milestones.list", POST: "milestones.create" },
  "/projects/*/milestones/*": { GET: "milestones.get", PATCH: "milestones.update", DELETE: "milestones.delete" },
  "/projects/*/milestones/*/complete": { POST: "milestones.complete" },
  "/projects/*/timeline": { GET: "timeline.get" },

  "/projects/*/views": { GET: "views.list", POST: "views.create" },
  "/projects/*/views/*": { PATCH: "views.update", DELETE: "views.delete" },
  "/projects/*/documents": { GET: "documents.list", POST: "documents.create" },
  "/projects/*/documents/*": { PATCH: "documents.update", DELETE: "documents.delete" },
  "/projects/*/documents/*/tickets": { PUT: "documentTickets.set", GET: "documentTickets.get" },
  "/projects/*/dashboards": { GET: "dashboards.list", POST: "dashboards.create" },
  "/projects/*/dashboards/*": { PATCH: "dashboards.update", DELETE: "dashboards.delete" },
  "/projects/*/ticket-templates": { GET: "ticketTemplates.list", POST: "ticketTemplates.create" },
  "/projects/*/ticket-templates/*": { PATCH: "ticketTemplates.update", DELETE: "ticketTemplates.delete" },
  "/projects/*/share": { GET: "shares.list", POST: "shares.create" },
  "/projects/*/share/*": { DELETE: "shares.revoke" },
  "/public/*": { GET: "shares.get" },

  "/project-templates": { GET: "projectTemplates.list" },
  "/projects/*/save-as-template": { POST: "projectTemplates.save" },
  "/project-templates/*": { DELETE: "projectTemplates.delete" },

  "/notifications": { GET: "notifications.list" },
  "/notifications/read": { POST: "notifications.markRead" },
  "/my/tickets": { GET: "my.tickets" },
  "/search": { GET: "search.query" },
  "/preferences/*": { GET: "preferences.get", PUT: "preferences.set" },

  "/projects/*/import/csv": { POST: "import.csv" },
  "/projects/*/import/linear": { POST: "import.linear" },
  "/projects/*/export": { GET: "export.tickets" },
};

// Longest-pattern-first so a 3-segment pattern beats a 2-segment one.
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

/** Map path params (in positional order) to their named keys for the target RPC. */
const PARAM_KEYS: Record<string, string[]> = {
  "projects.get": ["projectId"],
  "projects.update": ["projectId"],
  "projects.delete": ["projectId"],
  "projects.archive": ["projectId"],
  "projects.stats": ["projectId"],
  "config.get": ["projectId"],
  "statuses.create": ["projectId"],
  "statuses.update": ["projectId", "id"],
  "statuses.delete": ["projectId", "id"],
  "ticketTypes.create": ["projectId"],
  "ticketTypes.update": ["projectId", "id"],
  "ticketTypes.delete": ["projectId", "id"],
  "labelGroups.create": ["projectId"],
  "labelGroups.update": ["projectId", "id"],
  "labelGroups.delete": ["projectId", "id"],
  "labels.create": ["projectId"],
  "labels.update": ["projectId", "id"],
  "labels.delete": ["projectId", "id"],
  "customFields.create": ["projectId"],
  "customFields.update": ["projectId", "id"],
  "customFields.delete": ["projectId", "id"],
  "customFieldOptions.list": ["projectId", "fieldId"],
  "customFieldOptions.create": ["projectId", "fieldId"],
  "customFieldOptions.update": ["projectId", "fieldId", "id"],
  "customFieldOptions.delete": ["projectId", "fieldId", "id"],
  "tickets.list": ["projectId"],
  "tickets.create": ["projectId"],
  "tickets.bulkUpdate": ["projectId"],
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
  "documentTickets.list": ["ticketId"],
  "epics.list": ["projectId"],
  "epics.create": ["projectId"],
  "epics.get": ["projectId", "id"],
  "epics.update": ["projectId", "id"],
  "epics.delete": ["projectId", "id"],
  "epics.setLabels": ["projectId", "id"],
  "milestones.list": ["projectId"],
  "milestones.create": ["projectId"],
  "milestones.get": ["projectId", "id"],
  "milestones.update": ["projectId", "id"],
  "milestones.delete": ["projectId", "id"],
  "milestones.complete": ["projectId", "id"],
  "timeline.get": ["projectId"],
  "views.list": ["projectId"],
  "views.create": ["projectId"],
  "views.update": ["projectId", "id"],
  "views.delete": ["projectId", "id"],
  "documents.list": ["projectId"],
  "documents.create": ["projectId"],
  "documents.update": ["projectId", "id"],
  "documents.delete": ["projectId", "id"],
  "documentTickets.set": ["projectId", "id"],
  "documentTickets.get": ["projectId", "id"],
  "dashboards.list": ["projectId"],
  "dashboards.create": ["projectId"],
  "dashboards.update": ["projectId", "id"],
  "dashboards.delete": ["projectId", "id"],
  "ticketTemplates.list": ["projectId"],
  "ticketTemplates.create": ["projectId"],
  "ticketTemplates.update": ["projectId", "id"],
  "ticketTemplates.delete": ["projectId", "id"],
  "shares.list": ["projectId"],
  "shares.create": ["projectId"],
  "shares.revoke": ["projectId", "id"],
  "shares.get": ["token"],
  "projectTemplates.save": ["projectId"],
  "projectTemplates.delete": ["id"],
  "preferences.get": ["key"],
  "preferences.set": ["key"],
  "import.csv": ["projectId"],
  "import.linear": ["projectId"],
  "export.tickets": ["projectId"],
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
  for (const [k, v] of new URLSearchParams(q)) out[k] = v === "true" ? true : v === "false" ? false : v;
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

/** Export comes back as a text payload (CSV/JSON) rather than a direct file download. */
export async function exportTickets(projectKey: string, format: "csv" | "json"): Promise<{ data: string; contentType: string; fileName: string }> {
  return get<{ data: string; contentType: string; fileName: string }>(`/projects/${projectKey}/export${qs({ format })}`);
}
