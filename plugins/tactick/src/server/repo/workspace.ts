import { Effect } from "effect";
import { randomBytes } from "node:crypto";
import { ulid } from "ulid";
import { badRequest, notFound } from "../errors.js";
import { hydrateTickets, resolveProject, resolveTicket, type Db, type Scope, type ProjectRow } from "./shared.js";
import { toApi, toApiList } from "../rows.js";

export const listNotifications = (sql: Db, scope: Scope, unread: boolean | undefined, limit: number | undefined) =>
  Effect.gen(function* () {
    if (!scope.userId) return { items: [], unreadCount: 0 };
    const unreadFilter = unread ? sql`and n.read_at is null` : sql``;
    const rows = yield* sql`
      select n.id, n.kind, n.message, n.read_at, n.created_at, n.actor_user_id, n.ticket_id,
        p.key as project_key, t.sequence_number as sequence_number
      from notification n left join ticket t on t.id = n.ticket_id left join project p on p.id = t.project_id
      where n.workspace_id = ${scope.workspaceId} and n.user_id = ${scope.userId} ${unreadFilter}
      order by n.created_at desc limit ${limit ?? 100}`;
    const count =
      yield* sql`select count(*) as c from notification where workspace_id = ${scope.workspaceId} and user_id = ${scope.userId} and read_at is null`;
    return {
      items: (rows as any[]).map((r) => ({
        ...toApi(r),
        ticketIdentifier: r.project_key ? `${r.project_key}-${r.sequence_number}` : null,
      })),
      unreadCount: Number(count[0]?.c ?? 0),
    };
  });

export const markNotificationsRead = (sql: Db, scope: Scope, ids: string[] | undefined, all: boolean | undefined) =>
  Effect.gen(function* () {
    if (!scope.userId) return { ok: true as const };
    if (!all && !ids?.length) return yield* badRequest("ids or all=true required");
    yield* sql`update notification set read_at = ${new Date()}
      where workspace_id = ${scope.workspaceId} and user_id = ${scope.userId} and read_at is null
      ${all ? sql`` : sql`and id = any(${ids}::text[])`}`;
    return { ok: true as const };
  });

export const listMyTickets = (sql: Db, scope: Scope, kind: "assigned" | "watching" | "created", includeDone: boolean | undefined) =>
  Effect.gen(function* () {
    if (!scope.userId) return [];
    const where =
      kind === "assigned"
        ? sql`t.assignee_user_id = ${scope.userId}`
        : kind === "created"
          ? sql`t.created_by = ${scope.userId}`
          : sql`t.id in (select ticket_id from ticket_watcher where user_id = ${scope.userId})`;
    const done = includeDone ? sql`` : sql`and s.category in ('backlog','todo','in_progress')`;
    const rows = yield* sql`
      select t.*, p.key as project_key, p.name as project_name, s.name as status_name, s.color as status_color, s.category as status_category
      from ticket t join project p on p.id = t.project_id join status s on s.id = t.status_id
      where p.workspace_id = ${scope.workspaceId} and t.archived_at is null and p.archived_at is null and ${where} ${done}
      order by t.due_date nulls last, t.updated_at desc limit 300`;
    return (rows as any[]).map((r) => ({ ...toApi(r), identifier: `${r.project_key}-${r.sequence_number}` }));
  });

export const searchWorkspace = (sql: Db, scope: Scope, q: string, limit: number | undefined) =>
  Effect.gen(function* () {
    const like = `%${q.replace(/[%_]/g, "\\$&")}%`;
    const n = limit ?? 8;
    const ident = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(q.trim());
    const [projects, tickets, epics] = yield* Effect.all([
      sql`select id, key, name, space_id from project where workspace_id = ${scope.workspaceId} and (name ilike ${like} or key ilike ${like}) limit ${n}`,
      ident
        ? sql`select t.id, t.title, t.sequence_number, p.key as project_key from ticket t join project p on p.id = t.project_id
            where p.workspace_id = ${scope.workspaceId} and ((p.key = ${ident[1].toUpperCase()} and t.sequence_number = ${Number(ident[2])}) or t.title ilike ${like})
            order by t.updated_at desc limit ${n}`
        : sql`select t.id, t.title, t.sequence_number, p.key as project_key from ticket t join project p on p.id = t.project_id
            where p.workspace_id = ${scope.workspaceId} and t.title ilike ${like} order by t.updated_at desc limit ${n}`,
      sql`select e.id, e.title, p.key as project_key from epic e join project p on p.id = e.project_id
          where p.workspace_id = ${scope.workspaceId} and e.title ilike ${like} limit ${n}`,
    ]);
    return {
      projects: toApiList(projects),
      tickets: (tickets as any[]).map((t) => ({ id: t.id, title: t.title, identifier: `${t.project_key}-${t.sequence_number}`, projectKey: t.project_key })),
      epics: toApiList(epics),
    };
  });

export const getPreference = (sql: Db, scope: Scope, key: string) =>
  Effect.gen(function* () {
    if (!scope.userId) return {};
    const rows = yield* sql`select value from user_preference where workspace_id = ${scope.workspaceId} and user_id = ${scope.userId} and key = ${key} limit 1`;
    return (rows[0]?.value as object) ?? {};
  });

export const setPreference = (sql: Db, scope: Scope, key: string, value: unknown) =>
  Effect.gen(function* () {
    if (!scope.userId) return yield* badRequest("preferences need a user session");
    yield* sql`insert into user_preference (workspace_id, user_id, key, value) values (${scope.workspaceId}, ${scope.userId}, ${key}, ${JSON.stringify(value)})
      on conflict (workspace_id, user_id, key) do update set value = ${JSON.stringify(value)}`;
    return { ok: true as const };
  });

export const createShareLink = (sql: Db, scope: Scope, project: ProjectRow, ticketId: string | undefined) =>
  Effect.gen(function* () {
    if (ticketId) yield* resolveTicket(sql, scope, ticketId);
    const token = randomBytes(24).toString("base64url");
    const row =
      yield* sql`insert into share_link ${sql.insert({ id: ulid(), token, project_id: project.id, ticket_id: ticketId ?? null, created_by: scope.userId })} returning *`;
    return toApi(row[0]);
  });

export const listShareLinks = (sql: Db, project: ProjectRow) =>
  Effect.map(sql`select * from share_link where project_id = ${project.id} and revoked_at is null order by created_at desc`, (rows) => toApiList(rows));

export const revokeShareLink = (sql: Db, project: ProjectRow, id: string) =>
  Effect.gen(function* () {
    yield* sql`update share_link set revoked_at = ${new Date()} where id = ${id} and project_id = ${project.id}`;
    return { ok: true as const };
  });

/** Public read-only view (no auth — the token IS the credential). */
export const getPublicShare = (sql: Db, token: string) =>
  Effect.gen(function* () {
    const link = yield* sql`select * from share_link where token = ${token} and revoked_at is null limit 1`;
    if (!link[0]) return yield* notFound("share");
    const project = yield* sql<ProjectRow>`select * from project where id = ${link[0].project_id} limit 1`;
    const p = project[0];
    const statuses = yield* sql`select * from status where project_id = ${p.id} order by position`;
    const strip = (t: Record<string, any>) => ({
      ...toApi(t),
      description: "",
      fieldValues: undefined,
      attachments: undefined,
    });
    if (link[0].ticket_id) {
      const tRows = yield* sql`select ticket.*, project.key as project_key, project.workspace_id as workspace_id, project.name as project_name
        from ticket join project on project.id = ticket.project_id where ticket.id = ${link[0].ticket_id} limit 1`;
      if (!tRows[0]) return yield* notFound("ticket");
      const t = tRows[0];
      const [hydrated] = yield* hydrateTickets(sql, p.key, [t]);
      const checklists = yield* sql`select * from ticket_checklist where ticket_id = ${t.id} order by position`;
      const items = checklists.length
        ? yield* sql`select * from ticket_checklist_item where checklist_id = any(${checklists.map((c: any) => c.id)}::text[]) order by position`
        : [];
      const comments = yield* sql`select id, body, created_at from ticket_comment where ticket_id = ${t.id} order by created_at`;
      return {
        kind: "ticket",
        project: toApi(p),
        statuses: toApiList(statuses),
        ticket: strip(hydrated),
        checklists: (checklists as any[]).map((c) => ({ ...toApi(c), items: toApiList((items as any[]).filter((i) => i.checklist_id === c.id)) })),
        comments: toApiList(comments),
      };
    }
    const rows = yield* sql`select * from ticket where project_id = ${p.id} and archived_at is null order by position limit 1000`;
    return { kind: "project", project: toApi(p), statuses: toApiList(statuses), tickets: (yield* hydrateTickets(sql, p.key, rows)).map(strip) };
  });

export { badRequest, notFound, resolveProject };
