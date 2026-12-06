import { Effect, Schema } from "effect";
import { CurrentInvocation, HostError, PluginClient, PluginDatabase } from "@twodb/plugin-sdk/server";
import { CreateNoteInput, ListNotesInput, Note } from "./domain.js";

const error = (code: string, message: string) => new HostError({ code, message, retryable: false });
const decode = <A, I = unknown>(schema: Schema.Schema<A, I>, value: unknown): Effect.Effect<A, HostError> =>
  (Schema.decodeUnknown(schema)(value) as Effect.Effect<A, any>).pipe(Effect.mapError(() => error("invalid_input", "Invalid plugin input")));
const noteFrom = (row: any) =>
  new Note({
    id: row.id,
    workspaceId: row.workspace_id,
    spaceId: row.space_id,
    title: row.title,
    body: row.body,
    attachmentKey: row.attachment_key,
    createdAt: new Date(row.created_at).toISOString(),
  });

export const listNotes = (input: unknown) =>
  Effect.gen(function* () {
    yield* decode(ListNotesInput, input);
    const invocation = yield* CurrentInvocation;
    const sql = yield* PluginDatabase;
    const filter = invocation.actor.spaceFilter;
    const rows =
      filter.kind === "all"
        ? yield* sql`select * from notes where workspace_id = ${invocation.actor.workspaceId} order by created_at desc`
        : filter.ids.length
          ? yield* sql`select * from notes where workspace_id = ${invocation.actor.workspaceId} and space_id = any(${filter.ids}) order by created_at desc`
          : [];
    return rows.map(noteFrom);
  }).pipe(Effect.mapError((e) => (e instanceof HostError ? e : error("notes_read_failed", "Unable to read notes"))));

export const createNote = (input: unknown) =>
  Effect.gen(function* () {
    const body = yield* decode(CreateNoteInput, input);
    const invocation = yield* CurrentInvocation;
    if (!invocation.actor.spaceFilter.allows(body.spaceId)) return yield* error("space_forbidden", "Selected Space is not active");
    const host = yield* PluginClient;
    if (!(yield* host.spaces.validate(body.spaceId))) return yield* error("space_forbidden", "Space is not a member of the active workspace");
    const sql = yield* PluginDatabase;
    const id = crypto.randomUUID();
    let attachmentKey: string | null = null;
    if (body.attachmentText) {
      attachmentKey = `notes/${id}/content.txt`;
      yield* host.storage
        .put(attachmentKey, new TextEncoder().encode(body.attachmentText), "text/plain")
        .pipe(Effect.mapError((e) => error("storage_capability_failed", `Storage: ${e.code}: ${e.message}`)));
    }
    yield* sql`insert into notes (id, workspace_id, space_id, title, body, attachment_key, created_at)
    values (${id}, ${invocation.actor.workspaceId}, ${body.spaceId}, ${body.title}, ${body.body}, ${attachmentKey}, now())`;
    yield* host.preferences.set("user", "demo.lastspace", body.spaceId);
    if (invocation.actor.userId)
      yield* host.notify({
        userId: invocation.actor.userId,
        title: "Demo note created",
        body: body.title,
        kind: "demo.note.created",
        deepLink: `/demo?note=${id}`,
      });
    const rows = yield* sql`select * from notes where id = ${id} and workspace_id = ${invocation.actor.workspaceId}`;
    const row = rows[0];
    if (!row) return yield* error("note_not_found", "Note was not persisted");
    return noteFrom(row);
  }).pipe(Effect.mapError((e) => (e instanceof HostError ? e : error("note_create_failed", "Unable to create note"))));

export const getPreference = (input: unknown) =>
  Effect.gen(function* () {
    const { key } = yield* decode(Schema.Struct({ key: Schema.String.pipe(Schema.minLength(1)) }), input);
    return yield* (yield* PluginClient).preferences.get("user", key);
  }).pipe(Effect.mapError((e) => (e instanceof HostError ? e : error("preference_read_failed", "Unable to read preference"))));

export const attachmentLink = (input: unknown) =>
  Effect.gen(function* () {
    const { key } = yield* decode(Schema.Struct({ key: Schema.String }), input);
    const invocation = yield* CurrentInvocation;
    const sql = yield* PluginDatabase;
    const rows = yield* sql`select id, space_id from notes where workspace_id = ${invocation.actor.workspaceId} and attachment_key = ${key}`;
    const note = rows[0];
    if (!note || typeof note.space_id !== "string" || !invocation.actor.spaceFilter.allows(note.space_id))
      return yield* error("attachment_not_found", "Attachment is not accessible");
    return yield* (yield* PluginClient).storage.presignGet(key);
  }).pipe(Effect.mapError((e) => (e instanceof HostError ? e : error("attachment_link_failed", "Unable to create attachment link"))));
