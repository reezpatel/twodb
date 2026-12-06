import { Effect } from "effect";
import { ulid } from "ulid";
import { badRequest, conflict } from "../errors.js";
import type { Scope } from "../scope.js";
import { assertInProject, resolveProject, type Db, type ProjectRow } from "./shared.js";
import { toApi } from "../rows.js";
import type { Project } from "../../shared/model.js";

export const DEFAULT_STATUSES = [
  { name: "Backlog", color: "#9ca3af", category: "backlog" },
  { name: "Todo", color: "#6b7280", category: "todo" },
  { name: "In Progress", color: "#f59e0b", category: "in_progress" },
  { name: "In Review", color: "#8b5cf6", category: "in_progress" },
  { name: "Done", color: "#22c55e", category: "done" },
  { name: "Canceled", color: "#ef4444", category: "canceled" },
] as const;

export const DEFAULT_TYPES = [
  { name: "Task", icon: "check-square", color: "#3b82f6" },
  { name: "Bug", icon: "bug", color: "#ef4444" },
  { name: "Feature", icon: "sparkles", color: "#8b5cf6" },
  { name: "Chore", icon: "wrench", color: "#6b7280" },
] as const;

export interface Snapshot {
  settings: {
    pointsEstimateEnabled: boolean;
    timeEstimateEnabled: boolean;
    subtasksEnabled: boolean;
    checklistsEnabled: boolean;
  };
  statuses: { name: string; color: string; category: string }[];
  ticketTypes: { name: string; icon: string; color: string }[];
  labelGroups: string[];
  labels: { name: string; color: string; group: string | null }[];
  customFields: { name: string; type: string; options: { label: string; color: string }[] }[];
  ticketTemplates: {
    name: string;
    title: string;
    description: string;
    type: string | null;
    priority: string | null;
    labels: (string | null)[];
    checklist: unknown;
  }[];
}

export function snapshotConfig(sql: Db, projectId: string): Effect.Effect<Snapshot, any, any> {
  return Effect.gen(function* () {
    const [statuses, types, groups, labels, fields, templates, project] = yield* Effect.all([
      sql`select * from status where project_id = ${projectId} order by position`,
      sql`select * from ticket_type where project_id = ${projectId} order by position`,
      sql`select * from label_group where project_id = ${projectId} order by position`,
      sql`select * from label where project_id = ${projectId} order by name`,
      sql`select * from custom_field where project_id = ${projectId} order by position`,
      sql`select * from ticket_template where project_id = ${projectId} order by position`,
      sql<ProjectRow>`select * from project where id = ${projectId}`,
    ]);
    const options = fields.length
      ? yield* sql`select * from custom_field_option where field_id in (select id from custom_field where project_id = ${projectId}) order by position`
      : [];
    const groupName = new Map((groups as any[]).map((g) => [g.id, g.name]));
    const typeName = new Map((types as any[]).map((t) => [t.id, t.name]));
    const labelName = new Map((labels as any[]).map((l) => [l.id, l.name]));
    const p = project[0];
    return {
      settings: {
        pointsEstimateEnabled: p.points_estimate_enabled,
        timeEstimateEnabled: p.time_estimate_enabled,
        subtasksEnabled: p.subtasks_enabled,
        checklistsEnabled: p.checklists_enabled,
      },
      statuses: (statuses as any[]).map((s) => ({ name: s.name, color: s.color, category: s.category })),
      ticketTypes: (types as any[]).map((t) => ({ name: t.name, icon: t.icon, color: t.color })),
      labelGroups: (groups as any[]).map((g) => g.name),
      labels: (labels as any[]).map((l) => ({ name: l.name, color: l.color, group: l.group_id ? (groupName.get(l.group_id) ?? null) : null })),
      customFields: (fields as any[]).map((f) => ({
        name: f.name,
        type: f.type,
        options: (options as any[]).filter((o) => o.field_id === f.id).map((o) => ({ label: o.label, color: o.color })),
      })),
      ticketTemplates: (templates as any[]).map((t) => ({
        name: t.name,
        title: t.title,
        description: t.description,
        type: t.type_id ? (typeName.get(t.type_id) ?? null) : null,
        priority: t.priority,
        labels: (t.label_ids as string[]).map((id) => labelName.get(id) ?? null).filter((x) => x !== null),
        checklist: t.checklist,
      })),
    };
  });
}

export function seedProject(sql: Db, projectId: string, cfg: Partial<Snapshot> | undefined): Effect.Effect<void, any, any> {
  return Effect.gen(function* () {
    const statuses = cfg?.statuses?.length ? cfg.statuses : DEFAULT_STATUSES;
    yield* sql`insert into status ${sql.insert(
      statuses.map((s, i) => ({ id: ulid(), project_id: projectId, name: s.name, color: s.color, category: s.category, position: (i + 1) * 1000 })),
    )}`;
    const types = cfg?.ticketTypes?.length ? cfg.ticketTypes : DEFAULT_TYPES;
    yield* sql`insert into ticket_type ${sql.insert(
      types.map((t, i) => ({ id: ulid(), project_id: projectId, name: t.name, icon: t.icon, color: t.color, position: (i + 1) * 1000 })),
    )}`;
    if (!cfg) return;
    const groupIds = new Map<string, string>();
    for (const [i, name] of (cfg.labelGroups ?? []).entries()) {
      const id = ulid();
      groupIds.set(name, id);
      yield* sql`insert into label_group ${sql.insert({ id, project_id: projectId, name, position: (i + 1) * 1000 })}`;
    }
    const labelIds = new Map<string, string>();
    for (const l of cfg.labels ?? []) {
      const id = ulid();
      labelIds.set(l.name, id);
      yield* sql`insert into label ${sql.insert({
        id,
        project_id: projectId,
        name: l.name,
        color: l.color,
        group_id: l.group ? (groupIds.get(l.group) ?? null) : null,
      })}`;
    }
    for (const [i, f] of (cfg.customFields ?? []).entries()) {
      const id = ulid();
      yield* sql`insert into custom_field ${sql.insert({ id, project_id: projectId, name: f.name, type: f.type, position: (i + 1) * 1000 })}`;
      for (const [j, o] of f.options.entries()) {
        yield* sql`insert into custom_field_option ${sql.insert({ id: ulid(), field_id: id, label: o.label, color: o.color, position: (j + 1) * 1000 })}`;
      }
    }
    for (const [i, t] of (cfg.ticketTemplates ?? []).entries()) {
      const typeId = t.type ? yield* resolveTemplateType(sql, projectId, t.type) : null;
      yield* sql`insert into ticket_template ${sql.insert({
        id: ulid(),
        project_id: projectId,
        name: t.name,
        title: t.title,
        description: t.description,
        type_id: typeId,
        priority: t.priority,
        label_ids: JSON.stringify((t.labels ?? []).map((name) => (name ? labelIds.get(name) : null)).filter((x) => x !== null && x !== undefined)),
        checklist: JSON.stringify(t.checklist ?? []),
        position: (i + 1) * 1000,
      })}`;
    }
  });
}

export function resolveTemplateType(sql: Db, projectId: string, name: string): Effect.Effect<string | null, any, any> {
  return Effect.map(sql<{ id: string }>`select id from ticket_type where project_id = ${projectId} and name = ${name} limit 1`, (rows) => rows[0]?.id ?? null);
}

export const projectToApi = (row: ProjectRow): Project => toApi(row);

export function listProjects(sql: Db, scope: Scope, spaceId: string | undefined, includeArchived: boolean): Effect.Effect<Project[], any, any> {
  return Effect.gen(function* () {
    const spaceFilter = spaceId ? sql`and space_id = ${spaceId}` : sql``;
    const rows = yield* sql<ProjectRow & { ticket_count: string; open_ticket_count: string }>`
      select p.*,
        (select count(*) from ticket t where t.project_id = p.id) as ticket_count,
        (select count(*) from ticket t join status s on s.id = t.status_id where t.project_id = p.id and t.archived_at is null and s.category in ('backlog','todo','in_progress')) as open_ticket_count
      from project p
      where p.workspace_id = ${scope.workspaceId} ${spaceFilter} ${includeArchived ? sql`` : sql`and p.archived_at is null`}
      order by p.created_at`;
    return rows.map((r) => ({ ...toApi<Project>(r), ticketCount: Number(r.ticket_count), openTicketCount: Number(r.open_ticket_count) }));
  });
}

export function createProject(
  sql: Db,
  scope: Scope,
  input: { spaceId: string; key: string; name: string; description?: string; icon?: string; templateId?: string },
): Effect.Effect<Project, any, any> {
  return Effect.gen(function* () {
    let cfg: Partial<Snapshot> | undefined;
    if (input.templateId) {
      const tpl = yield* sql`select * from project_template where id = ${input.templateId} and workspace_id = ${scope.workspaceId} limit 1`;
      if (!tpl[0]) return yield* badRequest("template not found", "template_not_found");
      cfg = tpl[0].config as Partial<Snapshot>;
    }
    const inserted = yield* sql<ProjectRow>`
      insert into project ${sql.insert({
        id: ulid(),
        workspace_id: scope.workspaceId,
        space_id: input.spaceId,
        key: input.key,
        name: input.name,
        description: input.description ?? "",
        icon: input.icon ?? null,
        created_by: scope.userId,
      })} returning *`;
    yield* seedProject(sql, inserted[0].id, cfg);
    return toApi(inserted[0]);
  });
}

export function updateProject(sql: Db, project: ProjectRow, patch: Record<string, unknown>): Effect.Effect<Project, any, any> {
  const map: Record<string, string> = {
    name: "name",
    description: "description",
    icon: "icon",
    spaceId: "space_id",
    pointsEstimateEnabled: "points_estimate_enabled",
    timeEstimateEnabled: "time_estimate_enabled",
    subtasksEnabled: "subtasks_enabled",
    checklistsEnabled: "checklists_enabled",
  };
  const set: Record<string, unknown> = { updated_at: now() };
  for (const [k, col] of Object.entries(map)) if (patch[k] !== undefined) set[col] = patch[k];
  return Effect.map(sql<ProjectRow>`update project set ${sql.update(set)} where id = ${project.id} returning *`, (rows) => toApi(rows[0]));
}

const now = () => new Date();

export { assertInProject, conflict, resolveProject };
