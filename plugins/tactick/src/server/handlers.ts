import { Effect, Schema } from "effect";
import { CurrentInvocation, PluginDatabase } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import { badRequest, conflict, decode, notFound, safe } from "./errors.js";
import { allowsSpace, scope, scopeOf, validateSpaces } from "./scope.js";
import * as shared from "./repo/shared.js";
import * as boards from "./repo/boards.js";
import * as config from "./repo/config.js";
import * as tickets from "./repo/tickets.js";
import * as extras from "./repo/extras.js";
import * as discovery from "./repo/discovery.js";
import * as habits from "./repo/habits.js";

// Every payload is decoded and all authorization scope comes from CurrentInvocation.

const DateStr = Schema.String.pipe(Schema.pattern(/^\d{4}-\d{2}-\d{2}$/));
const RecurrenceRule = Schema.String.pipe(Schema.pattern(/^FREQ=(DAILY|WEEKLY|MONTHLY)(;INTERVAL=[1-9][0-9]*)?(;BYDAY=(SU|MO|TU|WE|TH|FR|SA)(,(SU|MO|TU|WE|TH|FR|SA))*)?(;COUNT=[1-9][0-9]*)?(;UNTIL=\d{4}-\d{2}-\d{2})?$/), Schema.maxLength(300));
const Color = Schema.String.pipe(Schema.pattern(/^#[0-9a-fA-F]{6}$/));
const Priority = Schema.Literal(...(["urgent", "high", "medium", "low"] as const));
const StatusCategory = Schema.Literal(...(["backlog", "todo", "in_progress", "done", "canceled"] as const));
const LinkRelation = Schema.Literal(...(["blocks", "relates_to", "duplicates"] as const));

const BoardRef = Schema.Struct({ boardId: Schema.String.pipe(Schema.minLength(1)) });
const TicketRef = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)) });

const CreateBoardInput = Schema.Struct({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  prefix: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(10)),
  mode: Schema.optionalWith(Schema.Literal("task", "todo"), { default: () => "task" as const }),
  name: Schema.String.pipe(Schema.minLength(1)),
  description: Schema.optional(Schema.String),
});
const UpdateBoardInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  description: Schema.optional(Schema.String),
  spaceId: Schema.optional(Schema.String),
  pointsEstimateEnabled: Schema.optional(Schema.Boolean),
  timeEstimateEnabled: Schema.optional(Schema.Boolean),
  subtasksEnabled: Schema.optional(Schema.Boolean),
  checklistsEnabled: Schema.optional(Schema.Boolean),
});
const BoardArchiveInput = Schema.Struct({ boardId: Schema.String.pipe(Schema.minLength(1)), restore: Schema.optional(Schema.Boolean) });
const ListBoardsInput = Schema.Struct({
  spaceId: Schema.optional(Schema.String),
  includeArchived: Schema.optional(Schema.Boolean),
});

// ── config CRUD ────────────────────────────────────────────────────────────────────────────────────────────

const StatusInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Color),
  category: Schema.optional(StatusCategory),
  position: Schema.optional(Schema.Number),
});
const TypeInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Color),
  position: Schema.optional(Schema.Number),
});
const LabelGroupInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  position: Schema.optional(Schema.Number),
});
const LabelInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Color),
  groupId: Schema.optional(Schema.NullOr(Schema.String)),
});
const FieldInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  type: Schema.optional(Schema.Literal("text", "number", "date", "select", "checkbox", "url")),
  position: Schema.optional(Schema.Number),
});
const FieldOptionInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  fieldId: Schema.String.pipe(Schema.minLength(1)),
  id: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  label: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Color),
  position: Schema.optional(Schema.Number),
});

const ItemInput = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  boardId: Schema.String.pipe(Schema.minLength(1)),
});

// ── tickets ────────────────────────────────────────────────────────────────────────────────────────────────

const CreateTicketInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  statusId: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.NullOr(Schema.String)),
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
  priority: Schema.optional(Schema.NullOr(Priority)),
  estimatePoints: Schema.optional(Schema.NullOr(Schema.Number)),
  estimateMinutes: Schema.optional(Schema.NullOr(Schema.Number.pipe(Schema.int()))),
  startDate: Schema.optional(Schema.NullOr(DateStr)),
  dueDate: Schema.optional(Schema.NullOr(DateStr)),
  recurrenceRule: Schema.optional(Schema.NullOr(RecurrenceRule)),
  labelIds: Schema.optional(Schema.Array(Schema.String)),
});
const PatchTicketInput = Schema.Struct({
  ticketId: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  description: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.NullOr(Priority)),
  statusId: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.NullOr(Schema.String)),
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
  estimatePoints: Schema.optional(Schema.NullOr(Schema.Number)),
  estimateMinutes: Schema.optional(Schema.NullOr(Schema.Number.pipe(Schema.int()))),
  startDate: Schema.optional(Schema.NullOr(DateStr)),
  dueDate: Schema.optional(Schema.NullOr(DateStr)),
  recurrenceRule: Schema.optional(Schema.NullOr(RecurrenceRule)),
  position: Schema.optional(Schema.Number),
  labelIds: Schema.optional(Schema.Array(Schema.String)),
});
const ArchiveTicketInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), restore: Schema.optional(Schema.Boolean) });
const ListTicketsInput = Schema.Struct({
  boardId: Schema.String.pipe(Schema.minLength(1)),
  statusId: Schema.optional(Schema.String),
  statusCategory: Schema.optional(Schema.String),
  assigneeUserId: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.String),
  typeId: Schema.optional(Schema.String),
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
  boardId: Schema.String.pipe(Schema.minLength(1)),
  ticketIds: Schema.Array(Schema.String).pipe(Schema.minItems(1), Schema.maxItems(500)),
  action: Schema.optionalWith(Schema.Literal("update", "archive", "delete"), { default: () => "update" as const }),
  patch: Schema.optional(
    Schema.Struct({
      statusId: Schema.optional(Schema.String),
      assigneeUserId: Schema.optional(Schema.NullOr(Schema.String)),
      priority: Schema.optional(Schema.NullOr(Priority)),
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

const ok = { ok: true as const };
const SpaceIds = Schema.optional(Schema.Array(Schema.String));
const selectedSpaceIds = (sc: { allSpaces: boolean; spaceIds: string[] }, requested?: readonly string[]): string[] | undefined => {
  if (requested) return requested.filter((id) => sc.allSpaces || sc.spaceIds.includes(id));
  return sc.allSpaces ? undefined : sc.spaceIds;
};
const SmartListInput = Schema.Struct({
  smart: Schema.Literal("today", "tomorrow", "week", "month", "all", "completed"),
  spaceIds: SpaceIds,
  today: Schema.optional(DateStr),
});
const CalendarInput = Schema.Struct({ from: DateStr, to: DateStr, spaceIds: SpaceIds });
const DefaultBoardInput = Schema.Struct({ spaceId: Schema.String.pipe(Schema.minLength(1)), boardId: Schema.NullOr(Schema.String) });
const HabitFields = {
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1)),
  color: Schema.optional(Schema.NullOr(Color)),
  schedule: Schema.optional(Schema.Literal("daily", "weekly", "interval", "monthly")),
  intervalDays: Schema.optional(Schema.NullOr(Schema.Number.pipe(Schema.int(), Schema.between(1, 365)))),
  byWeekday: Schema.optional(Schema.NullOr(Schema.Array(Schema.Number.pipe(Schema.int(), Schema.between(0, 6))))),
  targetCount: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 1000))),
  goalStreak: Schema.optional(Schema.NullOr(Schema.Number.pipe(Schema.int(), Schema.between(1, 10000)))),
};
const CreateHabitInput = Schema.Struct(HabitFields);
const UpdateHabitInput = Schema.Struct({
  id: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
  color: Schema.optional(Schema.NullOr(Color)),
  schedule: Schema.optional(Schema.Literal("daily", "weekly", "interval", "monthly")),
  intervalDays: HabitFields.intervalDays,
  byWeekday: HabitFields.byWeekday,
  targetCount: HabitFields.targetCount,
  goalStreak: HabitFields.goalStreak,
  archived: Schema.optional(Schema.Boolean),
});
const HabitRef = Schema.Struct({ id: Schema.String.pipe(Schema.minLength(1)) });
const HabitLogInput = Schema.Struct({ id: Schema.String.pipe(Schema.minLength(1)), date: DateStr, delta: Schema.Number.pipe(Schema.int(), Schema.between(-1000, 1000)) });
const CompleteTicketInput = Schema.Struct({ ticketId: Schema.String.pipe(Schema.minLength(1)), done: Schema.optionalWith(Schema.Boolean, { default: () => true }) });
const db = PluginDatabase;

/** Resolve a board (by id or prefix) + the actor's scope, for board-scoped handlers. */
const boardCtx = (ref: string) =>
  Effect.all({ sql: db, scope }).pipe(Effect.flatMap(({ sql, scope: sc }) => Effect.map(shared.resolveBoard(sql, sc, ref), (p) => ({ sql, scope: sc, p }))));

export const handlers = {
  "boards.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ListBoardsInput, input ?? {});
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* boards.listBoards(sql, sc, body.spaceId, body.includeArchived ?? false);
      }),
    ),
  "boards.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreateBoardInput, input);
        const [sql, sc, inv] = yield* Effect.all([db, scope, CurrentInvocation]);
        const valid = yield* validateSpaces([body.spaceId]);
        if (!valid.length) return yield* badRequest("space not found", "space_not_found");
        if (!scopeOf(inv).allSpaces && !scopeOf(inv).spaceIds.includes(body.spaceId)) return yield* badRequest("space_forbidden", "space_forbidden");
        return yield* boards.createBoard(sql, sc, body);
      }),
    ),
  "boards.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { boardId } = yield* decode(BoardRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const p = yield* shared.resolveBoard(sql, sc, boardId);
        return yield* boards.listBoards(sql, sc, undefined, true).pipe(Effect.map((all) => all.find((x) => x.id === p.id)));
      }),
    ),
  "boards.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { boardId, ...patch } = yield* decode(UpdateBoardInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const board = yield* shared.resolveBoard(sql, sc, boardId);
        if (patch.spaceId !== undefined) {
          const valid = yield* validateSpaces([patch.spaceId]);
          if (!valid.length) return yield* badRequest("space not found", "space_not_found");
          if (!sc.allSpaces && !sc.spaceIds.includes(patch.spaceId)) return yield* badRequest("space forbidden", "space_forbidden");
        }
        return yield* boards.updateBoard(sql, board, { ...patch, space_id: patch.spaceId });
      }),
    ),
  "boards.archive": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { boardId, restore } = yield* decode(BoardArchiveInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const board = yield* shared.resolveBoard(sql, sc, boardId);
        return yield* boards.archiveBoard(sql, board, restore ?? false);
      }),
    ),
  "boards.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { boardId } = yield* decode(BoardRef, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        const p = yield* shared.resolveBoard(sql, sc, boardId);
        yield* sql`delete from board where id = ${p.id}`;
        return ok;
      }),
    ),
  "config.get": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { boardId } = yield* decode(BoardRef, input);
        const { sql, p } = yield* boardCtx(boardId);
        return yield* config.getBoardConfig(sql, p);
      }),
    ),
  "statuses.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(StatusInput, input);
        const { sql, scope: sc, p } = yield* boardCtx(body.boardId);
        return yield* config
          .boardCrud({ table: "status", singular: "status", columns: ["name", "color", "category", "position"] })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "statuses.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...StatusInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "status", singular: "status", columns: ["name", "color", "category", "position"] }).update(sql, p, id, patch);
      }),
    ),
  "statuses.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "status", singular: "status", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "ticketTypes.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(TypeInput, input);
        const { sql, scope: sc, p } = yield* boardCtx(body.boardId);
        return yield* config
          .boardCrud({ table: "ticket_type", singular: "ticket_type", columns: ["name", "icon", "color", "position"] })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "ticketTypes.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...TypeInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config
          .boardCrud({ table: "ticket_type", singular: "ticket_type", columns: ["name", "icon", "color", "position"] })
          .update(sql, p, id, patch);
      }),
    ),
  "ticketTypes.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "ticket_type", singular: "ticket_type", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "labelGroups.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(LabelGroupInput, input);
        const { sql, scope: sc, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "label_group", singular: "label_group", columns: ["name", "position"] }).create(sql, p, body, sc.userId);
      }),
    ),
  "labelGroups.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...LabelGroupInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "label_group", singular: "label_group", columns: ["name", "position"] }).update(sql, p, id, patch);
      }),
    ),
  "labelGroups.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "label_group", singular: "label_group", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "labels.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(LabelInput, input);
        const { sql, scope: sc, p } = yield* boardCtx(body.boardId);
        return yield* config
          .boardCrud({ table: "label", singular: "label", columns: ["name", "color", "groupId"], fks: { groupId: "label_group" } })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "labels.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...LabelInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config
          .boardCrud({ table: "label", singular: "label", columns: ["name", "color", "groupId"], fks: { groupId: "label_group" } })
          .update(sql, p, id, patch);
      }),
    ),
  "labels.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "label", singular: "label", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "customFields.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(FieldInput, input);
        const { sql, scope: sc, p } = yield* boardCtx(body.boardId);
        return yield* config
          .boardCrud({ table: "custom_field", singular: "custom_field", columns: ["name", "type", "position"] })
          .create(sql, p, body, sc.userId);
      }),
    ),
  "customFields.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ ...FieldInput.fields, id: Schema.String.pipe(Schema.minLength(1)) }), input);
        const { id, ...patch } = body as any;
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "custom_field", singular: "custom_field", columns: ["name", "position"] }).update(sql, p, id, patch);
      }),
    ),
  "customFields.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(ItemInput, input);
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* config.boardCrud({ table: "custom_field", singular: "custom_field", columns: [] }).remove(sql, p, body.id);
      }),
    ),
  "customFieldOptions.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(FieldOptionInput, input);
        const { sql, p } = yield* boardCtx(body.boardId);
        const f = yield* sql`select id from custom_field where id = ${body.fieldId} and board_id = ${p.id} limit 1`;
        if (!f[0]) return yield* notFound("custom_field");
        return shared.toApiList(yield* sql`select * from custom_field_option where field_id = ${body.fieldId} order by position`);
      }),
    ),
  "customFieldOptions.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(FieldOptionInput, input);
        const { sql, p } = yield* boardCtx(body.boardId);
        const f = yield* sql`select id, type from custom_field where id = ${body.fieldId} and board_id = ${p.id} limit 1`;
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
        const { sql, p } = yield* boardCtx(body.boardId);
        const f = yield* sql`select id from custom_field where id = ${body.fieldId} and board_id = ${p.id} limit 1`;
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
        const { sql, p } = yield* boardCtx(body.boardId);
        const f = yield* sql`select id from custom_field where id = ${body.fieldId} and board_id = ${p.id} limit 1`;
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
        const { sql, p } = yield* boardCtx(body.boardId);
        return yield* tickets.listTickets(sql, p, body as any, body.sort ?? "position", body.dir ?? "asc", body.limit ?? 500, body.offset ?? 0);
      }),
    ),
  "tickets.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreateTicketInput, input);
        const { sql, scope: sc, p } = yield* boardCtx(body.boardId);
        if (!(body.title ?? "").trim()) return yield* badRequest("title is required");
        const row = yield* tickets.createTicketRow(sql, sc, p, body as any);
        const [h] = yield* shared.hydrateTickets(sql, p.prefix, [row]);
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
        const [h] = yield* shared.hydrateTickets(sql, t.board_prefix, [row]);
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
        const { sql, scope: sc, p } = yield* boardCtx(body.boardId);
        const rows = (yield* sql`select * from ticket where board_id = ${p.id} and id = any(${body.ticketIds}::text[])`) as any[];
        if (!rows.length) return yield* notFound("ticket");
        if (body.action === "delete") {
          yield* sql`delete from ticket where id = any(${rows.map((r: any) => r.id)}::text[])`;
          return { ok: true as const, count: rows.length };
        }
        for (const r of rows) {
          const full = { ...r, board_prefix: p.prefix } as any;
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
  "tickets.complete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CompleteTicketInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* discovery.completeTicket(sql, sc, body.ticketId, body.done);
      }),
    ),
  "smartTickets.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(SmartListInput, input);
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* discovery.smartTickets(sql, sc, body.smart, selectedSpaceIds(sc, body.spaceIds), body.today ? new Date(`${body.today}T12:00:00`) : new Date());
      }),
    ),
  "calendar.list": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CalendarInput, input);
        if (body.from > body.to) return yield* badRequest("from must be before to");
        const [sql, sc] = yield* Effect.all([db, scope]);
        return yield* discovery.calendarTickets(sql, sc, body.from, body.to, selectedSpaceIds(sc, body.spaceIds));
      }),
    ),
  "spaceDefaults.list": () =>
    safe(
      Effect.gen(function* () {
        return yield* habits.listSpaceDefaults(yield* db, yield* scope);
      }),
    ),
  "spaceDefaults.set": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(DefaultBoardInput, input);
        return yield* habits.setSpaceDefault(yield* db, yield* scope, body.spaceId, body.boardId);
      }),
    ),
  "habits.list": () =>
    safe(
      Effect.gen(function* () {
        return yield* habits.listHabits(yield* db, yield* scope);
      }),
    ),
  "habits.create": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(CreateHabitInput, input);
        const valid = yield* validateSpaces([body.spaceId]);
        const sc = yield* scope;
        if (!valid.length || !allowsSpace(sc, body.spaceId)) return yield* badRequest("space_forbidden");
        return yield* habits.createHabit(yield* db, sc, body);
      }),
    ),
  "habits.update": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const { id, ...patch } = yield* decode(UpdateHabitInput, input);
        return yield* habits.updateHabit(yield* db, yield* scope, id, patch);
      }),
    ),
  "habits.delete": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(HabitRef, input);
        yield* habits.deleteHabit(yield* db, yield* scope, body.id);
        return ok;
      }),
    ),
  "habits.log": (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = yield* decode(HabitLogInput, input);
        return yield* habits.logHabit(yield* db, yield* scope, body.id, body.date, body.delta);
      }),
    ),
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
};
