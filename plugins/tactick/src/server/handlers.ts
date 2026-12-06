import { Effect, Schema } from "effect";
import { CurrentInvocation, HostError, PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import type { PluginInvocation } from "@twodb/plugin-protocol";
import type { SqlClient } from "@effect/sql/SqlClient";
import { badRequest, conflict, decode, notFound, safe } from "./errors.js";
import { scope, scopeOf, validateSpaces, type Scope } from "./scope.js";
import * as shared from "./repo/shared.js";
import * as projects from "./repo/projects.js";
import * as config from "./repo/config.js";
import * as tickets from "./repo/tickets.js";
import * as epics from "./repo/epics.js";
import * as extras from "./repo/extras.js";
import * as content from "./repo/content.js";
import * as workspace from "./repo/workspace.js";
import * as imex from "./repo/import-export.js";

type Db = SqlClient;

// ---------------------------------------------------------------------------
// Input schemas (effect `Schema`). Mirrors apps/twoplan/src/routes/schemas.ts.
// ---------------------------------------------------------------------------

const DateStr = Schema.String.pipe(Schema.pattern(/^\d{4}-\d{2}-\d{2}$/));
const Color = Schema.String.pipe(Schema.pattern(/^#[0-9a-fA-F]{6}$/));
const Priority = Schema.Literal(...(["urgent", "high", "medium", "low"] as const));
const StatusCategory = Schema.Literal(...(["backlog", "todo", "in_progress", "done", "canceled"] as const));
const EpicStatus = Schema.Literal(...(["proposed", "planned", "active", "completed", "canceled"] as const));
const LinkRelation = Schema.Literal(...(["blocks", "relates_to", "duplicates"] as const));

const ProjectRef = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)) });
const TicketRef = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)) });

const CreateProjectInput = Schema.Struct({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  key: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1)),
  description: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.String),
  templateId: Schema.optional(Schema.String),
});
const UpdateProjectInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  description: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.NullOr(Schema.String)),
  spaceId: Schema.optional(Schema.String),
  pointsEstimateEnabled: Schema.optional(Schema.Boolean),
  timeEstimateEnabled: Schema.optional(Schema.Boolean),
  subtasksEnabled: Schema.optional(Schema.Boolean),
  checklistsEnabled: Schema.optional(Schema.Boolean),
});
const ProjectArchiveInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), restore: Schema.optional(Schema.Boolean) });
const ProjectStatsInput = ProjectRef;
const ProjectTemplateSaveInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1)),
  description: Schema.optional(Schema.String),
});
const ProjectTemplateDeleteInput = Schema.Struct({ id: Schema.String.pipe(Schema.minLength(1)) });
const ListProjectsInput = Schema.Struct({
  spaceId: Schema.optional(Schema.String),
  includeArchived: Schema.optional(Schema.Boolean),
});

// ── config CRUD ────────────────────────────────────────────────────────────────────────────────────────────

const StatusInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Color),
  category: Schema.optional(StatusCategory),
  position: Schema.optional(Schema.Number),
});
const TypeInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  icon: Schema.optional(Schema.String),
  color: Schema.optional(Color),
  position: Schema.optional(Schema.Number),
});
const LabelGroupInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  position: Schema.optional(Schema.Number),
});
const LabelInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Color),
  groupId: Schema.optional(Schema.NullOr(Schema.String)),
});
const FieldInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  type: Schema.optional(Schema.Literal("text", "number", "date", "select", "checkbox", "url")),
  position: Schema.optional(Schema.Number),
});
const FieldOptionInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  fieldId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  label: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Color),
  position: Schema.optional(Schema.Number),
});
const IdInput = Schema.Struct({ id: Schema.String.pipe(Schema.minLength(1)) });

const ItemInput = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  projectId: Schema.String.pipe(Schema.minLength(1)),
});

// ── tickets ────────────────────────────────────────────────────────────────────────────────────────────────

const CreateTicketInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  statusId: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.NullOr(Schema.String)),
  epicId: Schema.optional(Schema.NullOr(Schema.String)),
  milestoneId: Schema.optional(Schema.NullOr(Schema.String)),
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
  priority: Schema.optional(Schema.NullOr(Priority)),
  estimatePoints: Schema.optional(Schema.NullOr(Schema.Number)),
  estimateMinutes: Schema.optional(Schema.NullOr(Schema.Number.pipe(Schema.int()))),
  startDate: Schema.optional(Schema.NullOr(DateStr)),
  dueDate: Schema.optional(Schema.NullOr(DateStr)),
  labelIds: Schema.optional(Schema.Array(Schema.String)),
  templateId: Schema.optional(Schema.String),
});
const PatchTicketInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  description: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.NullOr(Priority)),
  statusId: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.NullOr(Schema.String)),
  epicId: Schema.optional(Schema.NullOr(Schema.String)),
  milestoneId: Schema.optional(Schema.NullOr(Schema.String)),
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
  estimatePoints: Schema.optional(Schema.NullOr(Schema.Number)),
  estimateMinutes: Schema.optional(Schema.NullOr(Schema.Number.pipe(Schema.int()))),
  startDate: Schema.optional(Schema.NullOr(DateStr)),
  dueDate: Schema.optional(Schema.NullOr(DateStr)),
  position: Schema.optional(Schema.Number),
  labelIds: Schema.optional(Schema.Array(Schema.String)),
});
const ArchiveTicketInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), restore: Schema.optional(Schema.Boolean) });
const ListTicketsInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  statusId: Schema.optional(Schema.String),
  statusCategory: Schema.optional(Schema.String),
  assigneeUserId: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.String),
  epicId: Schema.optional(Schema.String),
  milestoneId: Schema.optional(Schema.String),
  labelId: Schema.optional(Schema.String),
  parentId: Schema.optional(Schema.String),
  q: Schema.optional(Schema.String),
  dueBefore: Schema.optional(DateStr),
  dueAfter: Schema.optional(DateStr),
  archived: Schema.optional(Schema.Boolean),
  sort: Schema.optional(Schema.Literal("position", "createdAt", "updatedAt", "dueDate", "priority", "title", "sequence")),
  dir: Schema.optional(Schema.Literal("asc", "desc")),
  limit: Schema.optional(Schema.NumberFromString.pipe(Schema.int(), Schema.between(1, 1000))),
  offset: Schema.optional(Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(0))),
});
const BulkTicketsInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  ticketIds: Schema.Array(Schema.String).pipe(Schema.minItems(1), Schema.maxItems(500)),
  action: Schema.optionalWith(Schema.Literal("update", "archive", "delete"), { default: () => "update" as const }),
  patch: Schema.optional(
    Schema.Struct({
      statusId: Schema.optional(Schema.String),
      assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
      priority: Schema.optional(Schema.NullOr(Priority)),
      epicId: Schema.optional(Schema.NullOr(Schema.String)),
      milestoneId: Schema.optional(Schema.NullOr(Schema.String)),
      typeId: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
  addLabelIds: Schema.optional(Schema.Array(Schema.String)),
  removeLabelIds: Schema.optional(Schema.Array(Schema.String)),
});

// ── extras ─────────────────────────────────────────────────────────────────────────────────────────────────

const CommentInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), body: Schema.String.pipe(Schema.minLength(1)) });
const CommentItemInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.String.pipe(Schema.minLength(1)),
  body: Schema.String.pipe(Schema.minLength(1)),
});
const CommentDeleteInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const WatchInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  watching: Schema.optionalWith(Schema.Boolean, { default: () => true }),
});
const ChecklistInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), title: Schema.String.pipe(Schema.minLength(1)) });
const ChecklistItemInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String),
  position: Schema.optional(Schema.Number),
});
const ChecklistAddItemInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  checklistId: Schema.String.pipe(Schema.minLength(1)),
  text: Schema.String.pipe(Schema.minLength(1)),
});
const ChecklistPatchItemInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.String.pipe(Schema.minLength(1)),
  text: Schema.optional(Schema.String),
  done: Schema.optional(Schema.Boolean),
  position: Schema.optional(Schema.Number),
});
const LinkCreateInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  targetTicketId: Schema.String.pipe(Schema.minLength(1)),
  relation: LinkRelation,
});
const LinkDeleteInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const FieldValueInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  fieldId: Schema.String.pipe(Schema.minLength(1)),
  value: Schema.NullOr(Schema.Unknown),
});
const DevLinkCreateInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  url: Schema.String.pipe(Schema.pattern(/^https?:\/\//)),
  provider: Schema.optional(Schema.String),
  kind: Schema.optional(Schema.Literal("pull_request", "branch", "commit")),
  title: Schema.optional(Schema.String),
  state: Schema.optional(Schema.Literal("open", "draft", "merged", "closed")),
  ciState: Schema.optional(Schema.NullOr(Schema.Literal("pending", "success", "failure"))),
});
const DevLinkUpdateInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String),
  state: Schema.optional(Schema.Literal("open", "draft", "merged", "closed")),
  ciState: Schema.optional(Schema.NullOr(Schema.Literal("pending", "success", "failure"))),
});
const AttachmentUploadInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  fileName: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(500)),
  contentType: Schema.optionalWith(Schema.String, { default: () => "application/octet-stream" }),
  dataBase64: Schema.String.pipe(Schema.minLength(1)),
});
const AttachmentInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });

// ── epics / milestones ─────────────────────────────────────────────────────────────────────────────────────

const EpicInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  description: Schema.optional(Schema.String),
  status: Schema.optional(EpicStatus),
  ownerUserId: Schema.optional(Schema.NullOr(Schema.String)),
  priority: Schema.optional(Schema.NullOr(Priority)),
  startDate: Schema.optional(Schema.NullOr(DateStr)),
  targetDate: Schema.optional(Schema.NullOr(DateStr)),
  position: Schema.optional(Schema.Number),
});
const EpicItemInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const EpicLabelsInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.String.pipe(Schema.minLength(1)),
  labelIds: Schema.Array(Schema.String),
});
const MilestoneInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  goal: Schema.optional(Schema.String),
  startDate: Schema.optional(DateStr),
  endDate: Schema.optional(DateStr),
});
const MilestoneItemInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const MilestoneCompleteInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.String.pipe(Schema.minLength(1)),
  moveOpenTo: Schema.optional(Schema.NullOr(Schema.String)),
});

// ── content ────────────────────────────────────────────────────────────────────────────────────────────────

const ViewInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  layout: Schema.optional(Schema.Literal("table", "board", "timeline")),
  filters: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
  sortBy: Schema.optional(Schema.String),
  sortDir: Schema.optional(Schema.Literal("asc", "desc")),
  groupBy: Schema.optional(Schema.NullOr(Schema.String)),
  shared: Schema.optional(Schema.Boolean),
  position: Schema.optional(Schema.Number),
});
const ViewItemInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const DocInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  kind: Schema.optional(Schema.Literal("doc", "note")),
  content: Schema.optional(Schema.String),
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  position: Schema.optional(Schema.Number),
});
const DocItemInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const DocumentTicketsSetInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.String.pipe(Schema.minLength(1)),
  ticketIds: Schema.Array(Schema.String),
});
const DashboardInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  widgets: Schema.optional(Schema.Array(Schema.Unknown)),
  position: Schema.optional(Schema.Number),
});
const DashboardItemInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const TemplateInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.NullOr(Schema.String)),
  priority: Schema.optional(Schema.NullOr(Priority)),
  labelIds: Schema.optional(Schema.Array(Schema.String)),
  checklist: Schema.optional(Schema.Array(Schema.Unknown)),
  position: Schema.optional(Schema.Number),
});
const TemplateItemInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });

// ── workspace ──────────────────────────────────────────────────────────────────────────────────────────────

const NotificationsInput = Schema.Struct({
  unread: Schema.optional(Schema.Boolean),
  limit: Schema.optional(Schema.NumberFromString.pipe(Schema.int(), Schema.between(1, 200))),
});
const NotificationsReadInput = Schema.Struct({
  ids: Schema.optional(Schema.Array(Schema.String)),
  all: Schema.optional(Schema.Boolean),
});
const MyTicketsInput = Schema.Struct({
  scope: Schema.optionalWith(Schema.Literal("assigned", "watching", "created"), { default: () => "assigned" as const }),
  includeDone: Schema.optional(Schema.Boolean),
});
const SearchInput = Schema.Struct({
  q: Schema.String.pipe(Schema.minLength(1)),
  limit: Schema.optional(Schema.NumberFromString.pipe(Schema.int(), Schema.between(1, 50))),
});
const PreferenceGetInput = Schema.Struct({ key: Schema.String.pipe(Schema.minLength(1)) });
const PreferenceSetInput = Schema.Struct({ key: Schema.String.pipe(Schema.minLength(1)), value: Schema.Unknown });
const ShareCreateInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), ticketId: Schema.optional(Schema.String) });
const ShareListInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)) });
const ShareRevokeInput = Schema.Struct({ projectId: Schema.String.pipe(Schema.minLength(1)), id: Schema.String.pipe(Schema.minLength(1)) });
const ShareGetInput = Schema.Struct({ token: Schema.String.pipe(Schema.minLength(1)) });
const ImportCsvInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  csv: Schema.String.pipe(Schema.minLength(1)),
  createMissing: Schema.optionalWith(Schema.Boolean, { default: () => true }),
});
const ImportLinearInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  apiKey: Schema.String.pipe(Schema.minLength(10)),
  teamKey: Schema.String.pipe(Schema.minLength(1)),
});
const ExportInput = Schema.Struct({
  projectId: Schema.String.pipe(Schema.minLength(1)),
  format: Schema.optionalWith(Schema.Literal("csv", "json"), { default: () => "csv" as const }),
  statusId: Schema.optional(Schema.String),
  statusCategory: Schema.optional(Schema.String),
  assigneeUserId: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.String),
  epicId: Schema.optional(Schema.String),
  milestoneId: Schema.optional(Schema.String),
  labelId: Schema.optional(Schema.String),
  parentId: Schema.optional(Schema.String),
  q: Schema.optional(Schema.String),
  dueBefore: Schema.optional(DateStr),
  dueAfter: Schema.optional(DateStr),
  archived: Schema.optional(Schema.Boolean),
});

// ---------------------------------------------------------------------------
// Handlers. `safe` maps unknown failures to `tactick_failed`; typed HostErrors keep their code.
// ---------------------------------------------------------------------------

const ok = { ok: true as const };
const db = PluginDatabase;

/** Resolve a project (by id or key) + the actor's scope, for project-scoped handlers. */
const projectCtx = (ref: string) =>
  Effect.all({ sql: db, scope }).pipe(Effect.flatMap(({ sql, scope: sc }) => Effect.map(shared.resolveProject(sql, sc, ref), (p) => ({ sql, scope: sc, p }))));

export const handlers = {
  // ── projects ──────────────────────────────────────────────────────────────────────────────────────────────
  "projects.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ListProjectsInput, input ?? {});
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* projects.listProjects(sql, sc, body.spaceId, body.includeArchived ?? false);
      }),
    ),
  "projects.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreateProjectInput, input);
        const [sql, sc, inv] = yield* Effect.all([db, scope, CurrentInvocation]);
        const valid = yield* validateSpaces([body.spaceId]);
        if (!valid.length) return yield* badRequest("space not found", "space_not_found");
        if (!scopeOf(inv).allSpaces && !scopeOf(inv).spaceIds.includes(body.spaceId)) return yield* badRequest("space_forbidden", "space_forbidden");
        return yield* projects.createProject(sql, sc, { ...body, key: body.key.trim().toUpperCase() });
      }),
    ),
  "projects.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const p = yield* shared.resolveProject(sql, sc, projectId);
        return yield* projects.listProjects(sql, sc, undefined, true).pipe(Effect.map((all) => all.find((x) => x.id === p.id)));
      }),
    ),
  "projects.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, ...patch } = yield* decode(UpdateProjectInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const p = yield* shared.resolveProject(sql, sc, projectId);
        return yield* projects.updateProject(sql, p, patch as Record<string, unknown>);
      }),
    ),
  "projects.archive": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, restore } = yield* decode(ProjectArchiveInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const p = yield* shared.resolveProject(sql, sc, projectId);
        const row =
          yield* sql`update project set ${sql.update({ archived_at: restore ? null : new Date(), updated_at: new Date() })} where id = ${p.id} returning *`;
        return shared.toApi(row[0]);
      }),
    ),
  "projects.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const p = yield* shared.resolveProject(sql, sc, projectId);
        yield* sql`delete from project where id = ${p.id}`;
        return ok;
      }),
    ),
  "projects.stats": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        const group = (col: string) =>
          Effect.map(
            sql`select ${sql(col)} as k, count(*) as count from ticket where project_id = ${p.id} and archived_at is null group by ${sql(col)}`,
            (rows) => (rows as any[]).map((r) => ({ key: r.k, count: Number(r.count) })),
          );
        const [byStatus, byPriority, byAssignee, byType, byEpic, byMilestone] = yield* Effect.all([
          group("status_id"),
          group("priority"),
          group("assignee_user_id"),
          group("type_id"),
          group("epic_id"),
          group("milestone_id"),
        ]);
        const since = new Date(Date.now() - 28 * 864e5);
        const created = yield* sql`select count(*) as c from ticket where project_id = ${p.id} and archived_at is null and created_at >= ${since}`;
        const doneRows =
          yield* sql`select count(*) as c from ticket t join status s on s.id = t.status_id where t.project_id = ${p.id} and s.category = 'done' and t.updated_at >= ${since}`;
        const overdue =
          yield* sql`select count(*) as c from ticket t join status s on s.id = t.status_id where t.project_id = ${p.id} and t.archived_at is null and s.category in ('backlog','todo','in_progress') and t.due_date < ${new Date()}`;
        return {
          byStatus,
          byPriority,
          byAssignee,
          byType,
          byEpic,
          byMilestone,
          createdLast28d: Number(created[0]?.c ?? 0),
          completedLast28d: Number(doneRows[0]?.c ?? 0),
          overdue: Number(overdue[0]?.c ?? 0),
        };
      }),
    ),
  "projectTemplates.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const [sql, sc] = yield* Effect.all([db, scope]);
        return shared.toApiList(
          yield* sql`select id, workspace_id, name, description, created_at from project_template where workspace_id = ${sc.workspaceId} order by name`,
        );
      }),
    ),
  "projectTemplates.save": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, name, description } = yield* decode(ProjectTemplateSaveInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(projectId);
        const dup = yield* sql`select id from project_template where workspace_id = ${sc.workspaceId} and name = ${name} limit 1`;
        if (dup.length) return yield* conflict("a template with this name already exists");
        const snapshot = yield* projects.snapshotConfig(sql, p.id);
        const row =
          yield* sql`insert into project_template ${sql.insert({ id: ulid(), workspace_id: sc.workspaceId, name, description: description ?? "", config: JSON.stringify(snapshot), created_by: sc.userId })} returning id, workspace_id, name, description, created_at`;
        return shared.toApi(row[0]);
      }),
    ),
  "projectTemplates.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { id } = yield* decode(ProjectTemplateDeleteInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        yield* sql`delete from project_template where id = ${id} and workspace_id = ${sc.workspaceId}`;
        return ok;
      }),
    ),

  // ── config ────────────────────────────────────────────────────────────────────────────────────────────────
  "config.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* config.getProjectConfig(sql, p);
      }),
    ),
  "statuses.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(StatusInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "status", singular: "status", columns: ["name", "color", "category", "position"] })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "statuses.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...StatusInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "status", singular: "status", columns: ["name", "color", "category", "position"] }).update(sql, p, id, patch);
      }),
    ),
  "statuses.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "status", singular: "status", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "ticketTypes.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(TypeInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "ticket_type", singular: "ticket_type", columns: ["name", "icon", "color", "position"] })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "ticketTypes.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...TypeInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "ticket_type", singular: "ticket_type", columns: ["name", "icon", "color", "position"] })
          .update(sql, p, id, patch);
      }),
    ),
  "ticketTypes.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "ticket_type", singular: "ticket_type", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "labelGroups.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(LabelGroupInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "label_group", singular: "label_group", columns: ["name", "position"] }).create(sql, p, body, sc.userId);
      }),
    ),
  "labelGroups.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...LabelGroupInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "label_group", singular: "label_group", columns: ["name", "position"] }).update(sql, p, id, patch);
      }),
    ),
  "labelGroups.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "label_group", singular: "label_group", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "labels.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(LabelInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "label", singular: "label", columns: ["name", "color", "groupId"], fks: { groupId: "label_group" } })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "labels.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...LabelInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "label", singular: "label", columns: ["name", "color", "groupId"], fks: { groupId: "label_group" } })
          .update(sql, p, id, patch);
      }),
    ),
  "labels.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "label", singular: "label", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "customFields.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(FieldInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "custom_field", singular: "custom_field", columns: ["name", "type", "position"] })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "customFields.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...FieldInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "custom_field", singular: "custom_field", columns: ["name", "position"] }).update(sql, p, id, patch);
      }),
    ),
  "customFields.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config.projectCrud({ table: "custom_field", singular: "custom_field", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "customFieldOptions.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(FieldOptionInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        const f = yield* sql`select id from custom_field where id = ${body.fieldId} and project_id = ${p.id} limit 1`;
        if (!f[0]) return yield* notFound("custom_field");
        return shared.toApiList(yield* sql`select * from custom_field_option where field_id = ${body.fieldId} order by position`);
      }),
    ),
  "customFieldOptions.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(FieldOptionInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        const f = yield* sql`select id, type from custom_field where id = ${body.fieldId} and project_id = ${p.id} limit 1`;
        if (!f[0]) return yield* notFound("custom_field");
        if (f[0].type !== "select") return yield* conflict("options only apply to select fields");
        const max = yield* sql`select coalesce(max(position), 0) as m from custom_field_option where field_id = ${body.fieldId}`;
        const row =
          yield* sql`insert into custom_field_option ${sql.insert({ id: ulid(), field_id: body.fieldId, label: body.label, color: body.color ?? "#6b7280", position: Number(max[0]?.m ?? 0) + 1000 })} returning *`;
        return shared.toApi(row[0]);
      }),
    ),
  "customFieldOptions.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...FieldOptionInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { sql, p } = yield* projectCtx(body.projectId);
        const f = yield* sql`select id from custom_field where id = ${body.fieldId} and project_id = ${p.id} limit 1`;
        if (!f[0]) return yield* notFound("custom_field");
        const set: Record<string, unknown> = {};
        if (body.label !== undefined) set.label = body.label;
        if (body.color !== undefined) set.color = body.color;
        if (body.position !== undefined) set.position = body.position;
        const rows = Object.keys(set).length
          ? yield* sql`update custom_field_option set ${sql.update(set)} where id = ${body.id} and field_id = ${body.fieldId} returning *`
          : yield* sql`select * from custom_field_option where id = ${body.id} and field_id = ${body.fieldId}`;
        if (!rows[0]) return yield* notFound("option");
        return shared.toApi(rows[0]);
      }),
    ),
  "customFieldOptions.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...FieldOptionInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { sql, p } = yield* projectCtx(body.projectId);
        const f = yield* sql`select id from custom_field where id = ${body.fieldId} and project_id = ${p.id} limit 1`;
        if (!f[0]) return yield* notFound("custom_field");
        yield* sql`delete from custom_field_option where id = ${body.id} and field_id = ${body.fieldId}`;
        return ok;
      }),
    ),

  // ── tickets ────────────────────────────────────────────────────────────────────────────────────────────────
  "tickets.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ListTicketsInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* tickets.listTickets(sql, p, body as any, body.sort ?? "position", body.dir ?? "asc", body.limit ?? 500, body.offset ?? 0);
      }),
    ),
  "tickets.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreateTicketInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        if (!(body.title ?? "").trim() && !body.templateId) return yield* badRequest("title is required");
        const row = yield* tickets.createTicketRow(sql, sc, p, body as any);
        const [h] = yield* shared.hydrateTickets(sql, p.key, [row]);
        return h ?? shared.toApi(row);
      }),
    ),
  "tickets.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId } = yield* decode(TicketRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* tickets.getTicketDetail(sql, sc, ticketId);
      }),
    ),
  "tickets.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, ...patch } = yield* decode(PatchTicketInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const t = yield* shared.resolveTicket(sql, sc, ticketId);
        const row = yield* tickets.applyTicketPatch(sql, sc, t, patch as any);
        const [h] = yield* shared.hydrateTickets(sql, t.project_key, [row]);
        return h;
      }),
    ),
  "tickets.archive": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, restore } = yield* decode(ArchiveTicketInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const t = yield* shared.resolveTicket(sql, sc, ticketId);
        yield* sql`update ticket set ${sql.update({ archived_at: restore ? null : new Date(), updated_at: new Date() })} where id = ${t.id}`;
        yield* shared.logActivity(sql, sc, t.id, restore ? "restored" : "archived");
        return ok;
      }),
    ),
  "tickets.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId } = yield* decode(TicketRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const t = yield* shared.resolveTicket(sql, sc, ticketId);
        yield* sql`delete from ticket where id = ${t.id}`;
        return ok;
      }),
    ),
  "tickets.bulkUpdate": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(BulkTicketsInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        const rows = (yield* sql`select * from ticket where project_id = ${p.id} and id = any(${body.ticketIds}::text[])`) as any[];
        if (!rows.length) return yield* notFound("ticket");
        if (body.action === "delete") {
          yield* sql`delete from ticket where id = any(${rows.map((r: any) => r.id)}::text[])`;
          return { ok: true as const, count: rows.length };
        }
        for (const r of rows) {
          const full = { ...r, project_key: p.key } as any;
          if (body.action === "archive") {
            yield* sql`update ticket set ${sql.update({ archived_at: new Date(), updated_at: new Date() })} where id = ${r.id}`;
            yield* shared.logActivity(sql, sc, r.id, "archived");
            continue;
          }
          const patch: any = { ...(body.patch ?? {}) };
          if (body.addLabelIds?.length || body.removeLabelIds?.length) {
            const cur = yield* sql`select label_id from ticket_label where ticket_id = ${r.id}`;
            patch.labelIds = [...new Set([...(cur as any[]).map((x) => x.label_id), ...(body.addLabelIds ?? [])])].filter(
              (id) => !(body.removeLabelIds ?? []).includes(id),
            );
          }
          yield* tickets.applyTicketPatch(sql, sc, full, patch);
        }
        return { ok: true as const, count: rows.length };
      }),
    ),

  // ── extras ─────────────────────────────────────────────────────────────────────────────────────────────────
  "comments.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, body } = yield* decode(CommentInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.createComment(sql, sc, ticketId, body);
      }),
    ),
  "comments.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id, body } = yield* decode(CommentItemInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.updateComment(sql, sc, ticketId, id, body);
      }),
    ),
  "comments.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id } = yield* decode(CommentDeleteInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.deleteComment(sql, sc, ticketId, id);
      }),
    ),
  "activity.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId } = yield* decode(TicketRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.listActivity(sql, sc, ticketId);
      }),
    ),
  "watchers.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, watching } = yield* decode(WatchInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.setWatcher(sql, sc, ticketId, watching);
      }),
    ),
  "checklists.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, title } = yield* decode(ChecklistInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.createChecklist(sql, sc, ticketId, title);
      }),
    ),
  "checklists.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id, title, position } = yield* decode(ChecklistItemInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.updateChecklist(sql, sc, ticketId, id, { title, position });
      }),
    ),
  "checklists.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id } = yield* decode(CommentDeleteInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.deleteChecklist(sql, sc, ticketId, id);
      }),
    ),
  "checklistItems.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, checklistId, text } = yield* decode(ChecklistAddItemInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.createChecklistItem(sql, sc, ticketId, checklistId, text);
      }),
    ),
  "checklistItems.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id, ...patch } = yield* decode(ChecklistPatchItemInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.updateChecklistItem(sql, sc, ticketId, id, patch);
      }),
    ),
  "checklistItems.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id } = yield* decode(CommentDeleteInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.deleteChecklistItem(sql, sc, ticketId, id);
      }),
    ),
  "links.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, targetTicketId, relation } = yield* decode(LinkCreateInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.createLink(sql, sc, ticketId, targetTicketId, relation);
      }),
    ),
  "links.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id } = yield* decode(LinkDeleteInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.deleteLink(sql, sc, ticketId, id);
      }),
    ),
  "fieldValues.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, fieldId, value } = yield* decode(FieldValueInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.setFieldValue(sql, sc, ticketId, fieldId, value);
      }),
    ),
  "devLinks.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, ...rest } = yield* decode(DevLinkCreateInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.createDevLink(sql, sc, ticketId, rest);
      }),
    ),
  "devLinks.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id, ...patch } = yield* decode(DevLinkUpdateInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.updateDevLink(sql, sc, ticketId, id, patch);
      }),
    ),
  "devLinks.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id } = yield* decode(LinkDeleteInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.deleteDevLink(sql, sc, ticketId, id);
      }),
    ),
  "attachments.upload": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, fileName, contentType, dataBase64 } = yield* decode(AttachmentUploadInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.uploadAttachment(sql, sc, ticketId, { fileName, contentType, dataBase64 });
      }),
    ),
  "attachments.download": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id } = yield* decode(AttachmentInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.downloadAttachment(sql, sc, ticketId, id);
      }),
    ),
  "attachments.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId, id } = yield* decode(AttachmentInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* extras.deleteAttachment(sql, sc, ticketId, id);
      }),
    ),

  // ── epics / milestones ─────────────────────────────────────────────────────────────────────────────────────
  "epics.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* epics.listEpics(sql, p);
      }),
    ),
  "epics.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(EpicItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* epics.getEpic(sql, p, id);
      }),
    ),
  "epics.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(EpicInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({
            table: "epic",
            singular: "epic",
            columns: ["title", "description", "status", "ownerUserId", "priority", "startDate", "targetDate", "position"],
          })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "epics.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...EpicInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({
            table: "epic",
            singular: "epic",
            columns: ["title", "description", "status", "ownerUserId", "priority", "startDate", "targetDate", "position"],
          })
          .update(sql, p, id, patch);
      }),
    ),
  "epics.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(EpicItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* config.projectCrud({ table: "epic", singular: "epic", columns: [] }).remove(sql, p, id);
      }),
    ),
  "epics.setLabels": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id, labelIds } = yield* decode(EpicLabelsInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        yield* epics.setEpicLabels(sql, p, id, [...labelIds]);
        return ok;
      }),
    ),
  "milestones.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* epics.listMilestones(sql, p);
      }),
    ),
  "milestones.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(MilestoneItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* epics.getMilestone(sql, p, id);
      }),
    ),
  "milestones.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(MilestoneInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "milestone", singular: "milestone", columns: ["name", "goal", "startDate", "endDate"], position: null })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "milestones.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...MilestoneInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* config
          .projectCrud({ table: "milestone", singular: "milestone", columns: ["name", "goal", "startDate", "endDate"], position: null })
          .update(sql, p, id, patch);
      }),
    ),
  "milestones.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(MilestoneItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* config.projectCrud({ table: "milestone", singular: "milestone", columns: [], position: null }).remove(sql, p, id);
      }),
    ),
  "milestones.complete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id, moveOpenTo } = yield* decode(MilestoneCompleteInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        const m = yield* sql`select * from milestone where id = ${id} and project_id = ${p.id} limit 1`;
        if (!m[0]) return yield* notFound("milestone");
        yield* sql`update milestone set ${sql.update({ completed_at: new Date(), updated_at: new Date() })} where id = ${id}`;
        if (moveOpenTo) {
          const target = yield* sql`select id from milestone where id = ${moveOpenTo} and project_id = ${p.id} limit 1`;
          if (!target[0]) return yield* notFound("milestone");
          yield* sql`update ticket set milestone_id = ${moveOpenTo} where milestone_id = ${id} and archived_at is null and status_id in (select id from status where category in ('backlog','todo','in_progress'))`;
        }
        return ok;
      }),
    ),
  "timeline.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* epics.getTimeline(sql, p);
      }),
    ),

  // ── content ────────────────────────────────────────────────────────────────────────────────────────────────
  "documents.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.listDocuments(sql, p);
      }),
    ),
  "dashboards.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.listDashboards(sql, p);
      }),
    ),
  "ticketTemplates.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.listTicketTemplates(sql, p);
      }),
    ),
  "views.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ProjectRef, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.listViews(sql, p);
      }),
    ),
  "views.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ViewInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* content.createView(sql, sc, p, body as Record<string, unknown>);
      }),
    ),
  "views.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...ViewInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* content.updateView(sql, p, id, patch);
      }),
    ),
  "views.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(ViewItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.deleteView(sql, p, id);
      }),
    ),
  "documents.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(DocInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(body.projectId);
        return yield* content.createDocument(sql, sc, p, body as Record<string, unknown>);
      }),
    ),
  "documents.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...DocInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* content.updateDocument(sql, p, id, patch);
      }),
    ),
  "documents.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(DocItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.deleteDocument(sql, p, id);
      }),
    ),
  "documentTickets.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id, ticketIds } = yield* decode(DocumentTicketsSetInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.setDocumentTickets(sql, p, id, [...ticketIds]);
      }),
    ),
  "documentTickets.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ticketId } = yield* decode(TicketRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* content.listTicketDocuments(sql, sc, ticketId);
      }),
    ),
  "documentTickets.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(DocItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.getDocumentTickets(sql, p, id);
      }),
    ),
  "dashboards.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(DashboardInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* content.createDashboard(sql, p, body as Record<string, unknown>);
      }),
    ),
  "dashboards.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...DashboardInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* content.updateDashboard(sql, p, id, patch);
      }),
    ),
  "dashboards.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(DashboardItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.deleteDashboard(sql, p, id);
      }),
    ),
  "ticketTemplates.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(TemplateInput, input);
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* content.createTicketTemplate(sql, p, body as Record<string, unknown>);
      }),
    ),
  "ticketTemplates.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...TemplateInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* projectCtx(body.projectId);
        return yield* content.updateTicketTemplate(sql, p, id, patch);
      }),
    ),
  "ticketTemplates.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(TemplateItemInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* content.deleteTicketTemplate(sql, p, id);
      }),
    ),

  // ── workspace ──────────────────────────────────────────────────────────────────────────────────────────────
  "notifications.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { unread, limit } = yield* decode(NotificationsInput, input ?? {});
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* workspace.listNotifications(sql, sc, unread, limit);
      }),
    ),
  "notifications.markRead": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { ids, all } = yield* decode(NotificationsReadInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* workspace.markNotificationsRead(sql, sc, ids ? [...ids] : undefined, all);
      }),
    ),
  "my.tickets": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { scope: kind, includeDone } = yield* decode(MyTicketsInput, input ?? {});
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* workspace.listMyTickets(sql, sc, kind, includeDone);
      }),
    ),
  "search.query": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { q, limit } = yield* decode(SearchInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* workspace.searchWorkspace(sql, sc, q, limit);
      }),
    ),
  "preferences.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { key } = yield* decode(PreferenceGetInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* workspace.getPreference(sql, sc, key);
      }),
    ),
  "preferences.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { key, value } = yield* decode(PreferenceSetInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* workspace.setPreference(sql, sc, key, value);
      }),
    ),
  "shares.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, ticketId } = yield* decode(ShareCreateInput, input);
        const { sql, scope: sc, p } = yield* projectCtx(projectId);
        return yield* workspace.createShareLink(sql, sc, p, ticketId);
      }),
    ),
  "shares.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId } = yield* decode(ShareListInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* workspace.listShareLinks(sql, p);
      }),
    ),
  "shares.revoke": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, id } = yield* decode(ShareRevokeInput, input);
        const { sql, p } = yield* projectCtx(projectId);
        return yield* workspace.revokeShareLink(sql, p, id);
      }),
    ),
  "shares.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { token } = yield* decode(ShareGetInput, input);
        const sql = yield* db;
        return yield* workspace.getPublicShare(sql, token);
      }),
    ),

  // ── import / export ───────────────────────────────────────────────────────────────────────────────────────
  "import.csv": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, csv, createMissing } = yield* decode(ImportCsvInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* imex.importCsv(sql, sc, projectId, csv, createMissing);
      }),
    ),
  "import.linear": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { projectId, apiKey, teamKey } = yield* decode(ImportLinearInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* imex.importLinear(sql, sc, projectId, apiKey, teamKey);
      }),
    ),
  "export.tickets": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ExportInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* imex.exportTickets(sql, sc, body.projectId, body.format, body as any);
      }),
    ),
};

export type TactickHandlers = typeof handlers;

// (coerce limit/offset/limit from query-string strings)
