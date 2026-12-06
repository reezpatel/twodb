import { Schema } from "effect";

export class Note extends Schema.Class<Note>("Note")({
  id: Schema.String,
  workspaceId: Schema.String,
  spaceId: Schema.String,
  title: Schema.String,
  body: Schema.String,
  attachmentKey: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
}) {}

export class CreateNoteInput extends Schema.Class<CreateNoteInput>("CreateNoteInput")({
  title: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  body: Schema.String.pipe(Schema.maxLength(20000)),
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  attachmentText: Schema.optional(Schema.String),
}) {}

export class ListNotesInput extends Schema.Class<ListNotesInput>("ListNotesInput")({}) {}
export class NoteError extends Schema.TaggedError<NoteError>()("NoteError", { message: Schema.String }) {}
