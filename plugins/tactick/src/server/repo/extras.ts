import { Effect } from "effect";
import type { Scope } from "../scope.js";
import { ulid } from "ulid";
import { badRequest, conflict, notFound } from "../errors.js";
import { addWatcher, identifier, logActivity, notifyWatchers, resolveTicket, type Db } from "./shared.js";
import { toApi, toApiList } from "../rows.js";
import type { Attachment, Checklist, Comment, DevLink } from "../../shared/model.js";
import { PluginClient } from "@twodb/plugin-sdk/server";

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

// ── comments ────────────────────────────────────────────────────────────────────────────────────────────

export const createComment = (sql: Db, scope: Scope, ticketId: string, body: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const row = yield* sql`insert into ticket_comment ${sql.insert({ id: ulid(), ticket_id: t.id, user_id: scope.userId, body })} returning *`;
    yield* addWatcher(sql, t.id, scope.userId);
    yield* logActivity(sql, scope, t.id, "commented");
    yield* notifyWatchers(sql, scope, t.id, "comment", `New comment on ${identifier(t)}: ${t.title}`);
    return toApi(row[0]);
  });

export const updateComment = (sql: Db, scope: Scope, ticketId: string, id: string, body: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const rows =
      yield* sql`update ticket_comment set ${sql.update({ body, updated_at: new Date() })} where id = ${id} and ticket_id = ${t.id} and user_id = ${scope.userId} returning *`;
    if (!rows[0]) return yield* notFound("comment");
    return toApi(rows[0]);
  });

export const deleteComment = (sql: Db, scope: Scope, ticketId: string, id: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const rows = yield* sql`delete from ticket_comment where id = ${id} and ticket_id = ${t.id} and user_id = ${scope.userId} returning id`;
    if (!rows[0]) return yield* notFound("comment");
    return { ok: true as const };
  });

export const listActivity = (sql: Db, scope: Scope, ticketId: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    return toApiList(yield* sql`select * from ticket_activity where ticket_id = ${t.id} order by created_at`);
  });

export const setWatcher = (sql: Db, scope: Scope, ticketId: string, watching: boolean) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    if (!scope.userId) return yield* badRequest("watching needs a user session");
    if (watching) yield* addWatcher(sql, t.id, scope.userId);
    else yield* sql`delete from ticket_watcher where ticket_id = ${t.id} and user_id = ${scope.userId}`;
    return { ok: true as const };
  });

// ── checklists ──────────────────────────────────────────────────────────────────────────────────────────

export const createChecklist = (sql: Db, scope: Scope, ticketId: string, title: string): Effect.Effect<Checklist, any, any> =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const max = yield* sql`select coalesce(max(position), 0) as m from ticket_checklist where ticket_id = ${t.id}`;
    const row =
      yield* sql`insert into ticket_checklist ${sql.insert({ id: ulid(), ticket_id: t.id, title, position: Number(max[0]?.m ?? 0) + 1000 })} returning *`;
    return { ...toApi(row[0]), items: [] };
  });

export const updateChecklist = (sql: Db, scope: Scope, ticketId: string, id: string, patch: { title?: string; position?: number }) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const set: Record<string, unknown> = {};
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.position !== undefined) set.position = patch.position;
    const rows = Object.keys(set).length
      ? yield* sql`update ticket_checklist set ${sql.update(set)} where id = ${id} and ticket_id = ${t.id} returning *`
      : yield* sql`select * from ticket_checklist where id = ${id} and ticket_id = ${t.id}`;
    if (!rows[0]) return yield* notFound("checklist");
    return toApi(rows[0]);
  });

export const deleteChecklist = (sql: Db, scope: Scope, ticketId: string, id: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    yield* sql`delete from ticket_checklist where id = ${id} and ticket_id = ${t.id}`;
    return { ok: true as const };
  });

export const createChecklistItem = (sql: Db, scope: Scope, ticketId: string, checklistId: string, text: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const cl = yield* sql`select id from ticket_checklist where id = ${checklistId} and ticket_id = ${t.id} limit 1`;
    if (!cl[0]) return yield* notFound("checklist");
    const max = yield* sql`select coalesce(max(position), 0) as m from ticket_checklist_item where checklist_id = ${checklistId}`;
    const row =
      yield* sql`insert into ticket_checklist_item ${sql.insert({ id: ulid(), checklist_id: checklistId, text, position: Number(max[0]?.m ?? 0) + 1000 })} returning *`;
    return toApi(row[0]);
  });

export const updateChecklistItem = (sql: Db, scope: Scope, ticketId: string, id: string, patch: { text?: string; done?: boolean; position?: number }) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const set: Record<string, unknown> = {};
    if (patch.text !== undefined) set.text = patch.text;
    if (patch.done !== undefined) set.done = patch.done;
    if (patch.position !== undefined) set.position = patch.position;
    const rows = Object.keys(set).length
      ? yield* sql`update ticket_checklist_item set ${sql.update(set)} where id = ${id} and checklist_id in (select id from ticket_checklist where ticket_id = ${t.id}) returning *`
      : yield* sql`select * from ticket_checklist_item where id = ${id} and checklist_id in (select id from ticket_checklist where ticket_id = ${t.id})`;
    if (!rows[0]) return yield* notFound("checklist_item");
    return toApi(rows[0]);
  });

export const deleteChecklistItem = (sql: Db, scope: Scope, ticketId: string, id: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    yield* sql`delete from ticket_checklist_item where id = ${id} and checklist_id in (select id from ticket_checklist where ticket_id = ${t.id})`;
    return { ok: true as const };
  });

// ── links ───────────────────────────────────────────────────────────────────────────────────────────────

export const createLink = (sql: Db, scope: Scope, ticketId: string, targetTicketId: string, relation: string) =>
  Effect.gen(function* () {
    const a = yield* resolveTicket(sql, scope, ticketId);
    const b = yield* resolveTicket(sql, scope, targetTicketId);
    if (a.id === b.id) return yield* badRequest("cannot link a ticket to itself");
    if (relation === "blocks") {
      const back = yield* sql`select id from ticket_link where source_ticket_id = ${b.id} and target_ticket_id = ${a.id} and relation = 'blocks' limit 1`;
      if (back.length) return yield* conflict("this would create a circular blocking dependency");
    }
    const rows =
      yield* sql`insert into ticket_link ${sql.insert({ id: ulid(), source_ticket_id: a.id, target_ticket_id: b.id, relation })} on conflict do nothing returning *`;
    if (!rows[0]) return yield* conflict("link already exists");
    yield* logActivity(sql, scope, a.id, "linked", relation.replace("_", " "), null, identifier(b));
    yield* logActivity(sql, scope, b.id, "linked", `${relation.replace("_", " ")} (incoming)`, null, identifier(a));
    return toApi(rows[0]);
  });

export const deleteLink = (sql: Db, scope: Scope, ticketId: string, id: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    yield* sql`delete from ticket_link where id = ${id} and (source_ticket_id = ${t.id} or target_ticket_id = ${t.id})`;
    return { ok: true as const };
  });

// ── custom field values ────────────────────────────────────────────────────────────────────────────────

export const setFieldValue = (sql: Db, scope: Scope, ticketId: string, fieldId: string, value: unknown) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const f = yield* sql`select * from custom_field where id = ${fieldId} and project_id = ${t.project_id} limit 1`;
    if (!f[0]) return yield* notFound("custom_field");
    const field = f[0] as any;
    if (value !== null) {
      const bad = (m: string) => badRequest(`invalid ${field.type} value: ${m}`);
      if (field.type === "number" && typeof value !== "number") return yield* bad("expected a number");
      if (field.type === "checkbox" && typeof value !== "boolean") return yield* bad("expected a boolean");
      if ((field.type === "text" || field.type === "url" || field.type === "date") && typeof value !== "string") return yield* bad("expected a string");
      if (field.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value as string)) return yield* bad("expected YYYY-MM-DD");
      if (field.type === "select") {
        const o = yield* sql`select id from custom_field_option where id = ${value as string} and field_id = ${fieldId} limit 1`;
        if (!o[0]) return yield* bad("unknown option");
      }
    }
    if (value === null) yield* sql`delete from ticket_field_value where ticket_id = ${t.id} and field_id = ${fieldId}`;
    else
      yield* sql`insert into ticket_field_value ${sql.insert({ ticket_id: t.id, field_id: fieldId, value: JSON.stringify(value) })}
        on conflict (ticket_id, field_id) do update set value = ${JSON.stringify(value)}`;
    yield* logActivity(sql, scope, t.id, "updated", field.name, null, value === null ? null : String(value));
    return { ok: true as const };
  });

// ── dev links ───────────────────────────────────────────────────────────────────────────────────────────

export const createDevLink = (
  sql: Db,
  scope: Scope,
  ticketId: string,
  input: { url: string; provider?: string; kind?: string; title?: string; state?: string; ciState?: string | null },
) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const row = yield* sql`insert into ticket_dev_link ${sql.insert({
      id: ulid(),
      ticket_id: t.id,
      url: input.url,
      provider: input.provider ?? (input.url.includes("gitlab") ? "gitlab" : "github"),
      kind: input.kind ?? "pull_request",
      title: input.title ?? input.url,
      state: input.state ?? "open",
      ci_state: input.ciState ?? null,
    })} returning *`;
    yield* logActivity(sql, scope, t.id, "linked", "development", null, input.title ?? input.url);
    return toApi(row[0]);
  });

export const updateDevLink = (sql: Db, scope: Scope, ticketId: string, id: string, patch: { title?: string; state?: string; ciState?: string | null }) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const set: Record<string, unknown> = { updated_at: new Date() };
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.state !== undefined) set.state = patch.state;
    if (patch.ciState !== undefined) set.ci_state = patch.ciState;
    const rows = yield* sql`update ticket_dev_link set ${sql.update(set)} where id = ${id} and ticket_id = ${t.id} returning *`;
    if (!rows[0]) return yield* notFound("dev_link");
    return toApi(rows[0]);
  });

export const deleteDevLink = (sql: Db, scope: Scope, ticketId: string, id: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    yield* sql`delete from ticket_dev_link where id = ${id} and ticket_id = ${t.id}`;
    return { ok: true as const };
  });

// ── attachments (bytes in object storage; metadata in Postgres) ────────────────────────────────────────

export const uploadAttachment = (
  sql: Db,
  scope: Scope,
  ticketId: string,
  input: { fileName: string; contentType: string; dataBase64: string },
): Effect.Effect<Attachment, any, any> =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const buf = Buffer.from(input.dataBase64, "base64");
    if (!buf.length) return yield* badRequest("empty body");
    if (buf.length > MAX_ATTACHMENT_BYTES) return yield* badRequest("file too large", "file_too_large");
    const id = ulid();
    const fileName = input.fileName.replace(/[\\/]/g, "_").trim() || "file";
    const key = `attachments/${t.project_id}/${t.id}/${id}`;
    yield* PluginClient.pipe(Effect.flatMap((client) => client.storage.put(key, new Uint8Array(buf), input.contentType)));
    const row = yield* sql`insert into ticket_attachment ${sql.insert({
      id,
      ticket_id: t.id,
      storage_key: key,
      file_name: fileName,
      content_type: input.contentType,
      size: buf.length,
      uploaded_by: scope.userId,
    })} returning id, ticket_id, file_name, content_type, size, uploaded_by, created_at`;
    yield* logActivity(sql, scope, t.id, "attached", "file", null, fileName);
    return toApi(row[0]);
  });

export const downloadAttachment = (
  sql: Db,
  scope: Scope,
  ticketId: string,
  id: string,
): Effect.Effect<{ fileName: string; contentType: string; dataBase64: string }, any, any> =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const rows = yield* sql`select * from ticket_attachment where id = ${id} and ticket_id = ${t.id} limit 1`;
    if (!rows[0]) return yield* notFound("attachment");
    const a = rows[0] as any;
    const got = yield* PluginClient.pipe(Effect.flatMap((client) => client.storage.get(a.storage_key)));
    return { fileName: a.file_name, contentType: a.content_type, dataBase64: Buffer.from(got.content).toString("base64") };
  });

export const deleteAttachment = (sql: Db, scope: Scope, ticketId: string, id: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    const rows = yield* sql`delete from ticket_attachment where id = ${id} and ticket_id = ${t.id} returning storage_key, file_name`;
    if (rows[0]) {
      yield* PluginClient.pipe(Effect.flatMap((client) => client.storage.delete((rows[0] as any).storage_key))).pipe(Effect.catchAll(() => Effect.void));
      yield* logActivity(sql, scope, t.id, "removed", "file", (rows[0] as any).file_name, null);
    }
    return { ok: true as const };
  });

export { notFound, toApi, toApiList };
