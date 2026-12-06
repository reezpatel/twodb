import { Effect } from "effect";
import type { Scope } from "../scope.js";
import { ulid } from "ulid";
import { notFound } from "../errors.js";
import { assertInProject, resolveProject, resolveTicket, type Db, type ProjectRow } from "./shared.js";
import { toApi, toApiList } from "../rows.js";

/** A project-scoped row by id, or 404. */
const requireInProject = (sql: Db, table: string, project: ProjectRow, id: string, singular: string) =>
  Effect.flatMap(sql`select * from ${sql(table)} where id = ${id} and project_id = ${project.id} limit 1`, (rows) =>
    rows[0] ? Effect.succeed(rows[0]) : notFound(singular),
  );

export const createDocument = (sql: Db, scope: Scope, project: ProjectRow, input: Record<string, unknown>) =>
  Effect.gen(function* () {
    if (input.parentId) yield* assertInProject(sql, "project_document", input.parentId as string, project.id, "parent document");
    const row = yield* sql`insert into project_document ${sql.insert({
      id: ulid(),
      project_id: project.id,
      kind: input.kind ?? "doc",
      parent_id: input.parentId ?? null,
      title: input.title,
      content: input.content ?? "",
      created_by: scope.userId,
      position: input.position ?? 0,
    })} returning *`;
    return toApi(row[0]);
  });

export const updateDocument = (sql: Db, project: ProjectRow, id: string, patch: Record<string, unknown>) =>
  Effect.gen(function* () {
    if (patch.parentId) yield* assertInProject(sql, "project_document", patch.parentId as string, project.id, "parent document");
    const set: Record<string, unknown> = { updated_at: new Date() };
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) set[k] = v;
    const rows = yield* sql`update project_document set ${sql.update(set)} where id = ${id} and project_id = ${project.id} returning *`;
    if (!rows[0]) return yield* notFound("document");
    return toApi(rows[0]);
  });

export const deleteDocument = (sql: Db, project: ProjectRow, id: string) =>
  Effect.flatMap(requireInProject(sql, "project_document", project, id, "document"), (d) =>
    sql`delete from project_document where id = ${id}`.pipe(Effect.as({ ok: true as const })),
  );

export const setDocumentTickets = (sql: Db, project: ProjectRow, id: string, ticketIds: string[]) =>
  Effect.gen(function* () {
    yield* assertInProject(sql, "project_document", id, project.id, "document");
    for (const t of ticketIds) yield* assertInProject(sql, "ticket", t, project.id, "ticket");
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`delete from project_document_ticket where document_id = ${id}`;
        if (ticketIds.length) yield* sql`insert into project_document_ticket ${sql.insert(ticketIds.map((ticket_id) => ({ document_id: id, ticket_id })))}`;
      }),
    );
    return { ok: true as const };
  });

export const listTicketDocuments = (sql: Db, scope: Scope, ticketId: string) =>
  Effect.gen(function* () {
    const t = yield* resolveTicket(sql, scope, ticketId);
    return toApiList(
      yield* sql`select id, project_id, kind, title, updated_at from project_document where id in (select document_id from project_document_ticket where ticket_id = ${t.id})`,
    );
  });

export const getDocumentTickets = (sql: Db, project: ProjectRow, id: string) =>
  Effect.gen(function* () {
    yield* requireInProject(sql, "project_document", project, id, "document");
    const rows = yield* sql`select ticket_id from project_document_ticket where document_id = ${id}`;
    return { ticketIds: rows.map((r) => r.ticket_id) };
  });

export const createDashboard = (sql: Db, project: ProjectRow, input: Record<string, unknown>) =>
  Effect.gen(function* () {
    const row = yield* sql`insert into dashboard ${sql.insert({
      id: ulid(),
      project_id: project.id,
      name: input.name,
      widgets: JSON.stringify(input.widgets ?? []),
      position: input.position ?? 0,
    })} returning *`;
    return { ...toApi(row[0]), widgets: (row[0].widgets as unknown) ?? [] };
  });

export const updateDashboard = (sql: Db, project: ProjectRow, id: string, patch: Record<string, unknown>) =>
  Effect.gen(function* () {
    const set: Record<string, unknown> = { updated_at: new Date() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.widgets !== undefined) set.widgets = JSON.stringify(patch.widgets);
    if (patch.position !== undefined) set.position = patch.position;
    const rows = yield* sql`update dashboard set ${sql.update(set)} where id = ${id} and project_id = ${project.id} returning *`;
    if (!rows[0]) return yield* notFound("dashboard");
    return { ...toApi(rows[0]), widgets: (rows[0].widgets as unknown) ?? [] };
  });

export const deleteDashboard = (sql: Db, project: ProjectRow, id: string) =>
  Effect.flatMap(requireInProject(sql, "dashboard", project, id, "dashboard"), () =>
    sql`delete from dashboard where id = ${id}`.pipe(Effect.as({ ok: true as const })),
  );

export const createTicketTemplate = (sql: Db, project: ProjectRow, input: Record<string, unknown>) =>
  Effect.gen(function* () {
    if (input.typeId) yield* assertInProject(sql, "ticket_type", input.typeId as string, project.id, "type");
    const row = yield* sql`insert into ticket_template ${sql.insert({
      id: ulid(),
      project_id: project.id,
      name: input.name,
      title: input.title ?? "",
      description: input.description ?? "",
      type_id: input.typeId ?? null,
      priority: input.priority ?? null,
      label_ids: JSON.stringify(input.labelIds ?? []),
      checklist: JSON.stringify(input.checklist ?? []),
      position: input.position ?? 0,
    })} returning *`;
    return { ...toApi(row[0]), labelIds: (row[0].label_ids as unknown) ?? [], checklist: (row[0].checklist as unknown) ?? [] };
  });

export const updateTicketTemplate = (sql: Db, project: ProjectRow, id: string, patch: Record<string, unknown>) =>
  Effect.gen(function* () {
    if (patch.typeId) yield* assertInProject(sql, "ticket_type", patch.typeId as string, project.id, "type");
    const set: Record<string, unknown> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.description !== undefined) set.description = patch.description;
    if (patch.typeId !== undefined) set.type_id = patch.typeId;
    if (patch.priority !== undefined) set.priority = patch.priority;
    if (patch.labelIds !== undefined) set.label_ids = JSON.stringify(patch.labelIds);
    if (patch.checklist !== undefined) set.checklist = JSON.stringify(patch.checklist);
    if (patch.position !== undefined) set.position = patch.position;
    const rows = yield* sql`update ticket_template set ${sql.update(set)} where id = ${id} and project_id = ${project.id} returning *`;
    if (!rows[0]) return yield* notFound("ticket_template");
    return { ...toApi(rows[0]), labelIds: (rows[0].label_ids as unknown) ?? [], checklist: (rows[0].checklist as unknown) ?? [] };
  });

export const deleteTicketTemplate = (sql: Db, project: ProjectRow, id: string) =>
  Effect.flatMap(requireInProject(sql, "ticket_template", project, id, "ticket_template"), () =>
    sql`delete from ticket_template where id = ${id}`.pipe(Effect.as({ ok: true as const })),
  );

export const listDocuments = (sql: Db, project: ProjectRow) =>
  Effect.map(sql`select * from project_document where project_id = ${project.id} order by position`, (rows) => toApiList(rows));

export const listDashboards = (sql: Db, project: ProjectRow) =>
  Effect.map(sql`select * from dashboard where project_id = ${project.id} order by position`, (rows) =>
    (rows as any[]).map((r) => ({ ...toApi(r), widgets: (r.widgets ?? []) as unknown[] })),
  );

export const listTicketTemplates = (sql: Db, project: ProjectRow) =>
  Effect.map(sql`select * from ticket_template where project_id = ${project.id} order by position`, (rows) =>
    (rows as any[]).map((r) => ({ ...toApi(r), labelIds: (r.label_ids ?? []) as string[], checklist: (r.checklist ?? []) as unknown[] })),
  );

export const listViews = (sql: Db, project: ProjectRow) =>
  Effect.map(sql`select * from project_view where project_id = ${project.id} order by position, created_at`, (rows) =>
    (rows as any[]).map((r) => ({ ...toApi(r), filters: (r.filters ?? {}) as Record<string, unknown> })),
  );

export const createView = (sql: Db, scope: Scope, project: ProjectRow, input: Record<string, unknown>) =>
  Effect.gen(function* () {
    const row = yield* sql`insert into project_view ${sql.insert({
      id: ulid(),
      project_id: project.id,
      name: input.name,
      layout: input.layout ?? "table",
      filters: JSON.stringify(input.filters ?? {}),
      sort_by: input.sortBy ?? "position",
      sort_dir: input.sortDir ?? "asc",
      group_by: input.groupBy ?? null,
      owner_user_id: scope.userId,
      shared: input.shared ?? true,
      position: input.position ?? 0,
    })} returning *`;
    return { ...toApi(row[0]), filters: (row[0].filters ?? {}) as Record<string, unknown> };
  });

export const updateView = (sql: Db, project: ProjectRow, id: string, patch: Record<string, unknown>) =>
  Effect.gen(function* () {
    const set: Record<string, unknown> = { updated_at: new Date() };
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) set[k] = k === "filters" ? JSON.stringify(v) : v;
    const rows = yield* sql`update project_view set ${sql.update(set)} where id = ${id} and project_id = ${project.id} returning *`;
    if (!rows[0]) return yield* notFound("view");
    return { ...toApi(rows[0]), filters: (rows[0].filters ?? {}) as Record<string, unknown> };
  });

export const deleteView = (sql: Db, project: ProjectRow, id: string) =>
  Effect.flatMap(requireInProject(sql, "project_view", project, id, "view"), () =>
    sql`delete from project_view where id = ${id}`.pipe(Effect.as({ ok: true as const })),
  );

export { assertInProject, notFound, resolveProject, resolveTicket, toApi, toApiList };
