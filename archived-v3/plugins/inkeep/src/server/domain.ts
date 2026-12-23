import { Schema } from "effect";

// Wire types (mirror the legacy apps/twopin manifest payload shapes). Output DTOs are plain
// objects (the RPC boundary serializes JSON); input schemas below validate/decode RPC payloads.

export type PinStatus = "pending" | "ok" | "error";

export interface Board {
  id: string;
  spaceId: string | null;
  name: string;
  description: string | null;
  pinCount: number;
  createdBy: string | null;
  createdAt: string;
}

/** One uploaded asset of a pin — image (incl. GIF), video, or any other file — with its short-lived presigned GET. */
export interface PinAsset {
  id: string;
  contentType: string;
  /** `file` = not rendered inline; clients show a file tile (icon by type + fileName). */
  kind: "image" | "video" | "file";
  size: number;
  /** Name the sender gave the file; null for assets older than this field (clients fall back to the type). */
  fileName: string | null;
  /** Null when the asset has no object to sign or presigning failed — clients skip it. */
  url: string | null;
}

export interface Pin {
  id: string;
  boardId: string;
  url: string | null;
  finalUrl: string | null;
  title: string | null;
  description: string | null;
  note: string | null;
  siteName: string | null;
  status: PinStatus;
  fetchError: string | null;
  fetchedAt: string | null;
  hasImage: boolean;
  hasFavicon: boolean;
  hasMedia: boolean;
  mediaContentType: string | null;
  /**
   * Short-lived presigned GET URLs for the pin's attachments (null when the pin has no such asset). Clients render
   * these directly with <img>/<video> — the bytes come straight from object storage, never through the plugin.
   */
  mediaUrl: string | null;
  imageUrl: string | null;
  faviconUrl: string | null;
  /** Every uploaded asset in display order; `mediaUrl`/`mediaContentType` mirror `assets[0]`. */
  assets: PinAsset[];
  heroKind: "image" | "video" | null;
  heroContentType: string | null;
  tags: string[];
  createdBy: string | null;
  createdAt: string;
}

export interface BookmarkFolder {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
  bookmarkCount: number;
  systemKind: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface Bookmark {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  description: string | null;
  hasFavicon: boolean;
  /** Presigned GET for the favicon (null when absent / no public storage endpoint). */
  faviconUrl: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface BookmarkStateFolder extends BookmarkFolder {
  /** Bookmarks in this folder and every descendant folder. */
  folderCount: number;
  rev: number;
  deleted: boolean;
}

export interface BookmarkStateBookmark extends Bookmark {
  position: number;
  rev: number;
  deleted: boolean;
}

export interface BookmarkState {
  rev: number;
  deletedFolderId: string;
  folders: BookmarkStateFolder[];
  bookmarks: BookmarkStateBookmark[];
}

export interface MetadataPreviewOk {
  ok: true;
  finalUrl: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageDataUri: string | null;
  faviconDataUri: string | null;
}

export interface Settings {
  defaultBoardId: string | null;
}

export interface FolderChange {
  id: string;
  parentId: string | null;
  name: string;
  position: number;
  rev: number;
  deleted: boolean;
}

export interface BookmarkChange {
  id: string;
  folderId: string | null;
  url: string;
  title: string | null;
  position: number;
  rev: number;
  deleted: boolean;
}

export interface SyncChanges {
  deletedFolderId: string;
  rev: number;
  full: boolean;
  folders: FolderChange[];
  bookmarks: BookmarkChange[];
}

export type PushOp =
  | { op: "createFolder"; id: string; name: string; parentId: string | null; position?: number }
  | { op: "createBookmark"; id: string; url: string; title?: string | null; folderId: string | null; position?: number }
  | { op: "updateFolder"; id: string; name?: string; parentId?: string | null; position?: number }
  | { op: "updateBookmark"; id: string; url?: string; title?: string | null; folderId?: string | null; position?: number }
  | { op: "deleteFolder"; id: string }
  | { op: "deleteBookmark"; id: string };

// ---------------------------------------------------------------------------
// Input schemas.
// ---------------------------------------------------------------------------

const NullableString = Schema.NullOr(Schema.String);
const StringArray = Schema.Array(Schema.String);
const Id = Schema.String.pipe(Schema.minLength(1));

export class CreateBoardInput extends Schema.Class<CreateBoardInput>("CreateBoardInput")({
  name: Schema.String.pipe(Schema.minLength(1)),
  description: Schema.optional(Schema.String),
  spaceId: Schema.optional(Id),
}) {}

export class UpdateBoardInput extends Schema.Class<UpdateBoardInput>("UpdateBoardInput")({
  id: Id,
  name: Schema.optional(Schema.String),
  description: Schema.optional(NullableString),
  spaceId: Schema.optional(NullableString),
}) {}

export class DeleteBoardInput extends Schema.Class<DeleteBoardInput>("DeleteBoardInput")({ id: Id }) {}

export class ListPinsInput extends Schema.Class<ListPinsInput>("ListPinsInput")({
  boardId: Schema.optional(Id),
  tag: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
}) {}

export class CreatePinInput extends Schema.Class<CreatePinInput>("CreatePinInput")({
  boardId: Id,
  url: Schema.optional(NullableString),
  note: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  /** Finished direct-to-storage uploads (see `uploads.create`), in display order; each object is verified before attaching. */
  mediaUploadIds: Schema.optional(Schema.Array(Schema.String)),
  tags: Schema.optional(StringArray),
}) {}

/** Reserve an upload; the reply carries a presigned PUT so the client sends the bytes straight to object storage. */
export class CreateUploadInput extends Schema.Class<CreateUploadInput>("CreateUploadInput")({
  /** Kept on the asset so cards can show it (the storage key has no extension). */
  fileName: Schema.optional(Schema.String),
  /** Any type. `image/*` and `video/*` render inline; everything else is a file tile. */
  contentType: Schema.String,
  /** Exact byte size; the server rejects a mismatch so a truncated PUT never becomes a pin. */
  size: Schema.Number.pipe(Schema.int(), Schema.positive()),
}) {}

export class UploadDto extends Schema.Class<UploadDto>("UploadDto")({
  uploadId: Schema.String,
  /** The content type the pin will record. */
  contentType: Schema.String,
  /** Exact byte size the client declared; the upload must send exactly this many bytes. */
  size: Schema.Number,
  /** ISO timestamp after which the reservation is garbage-collected if still empty. */
  expiresAt: Schema.String,
  /** Presigned PUT for the raw bytes (valid 24 h). PUT the body here with `headers` — no API key on that request. */
  uploadUrl: Schema.String,
  /** Headers the client MUST send with the presigned PUT (content-type is part of the signature). */
  headers: Schema.Record({ key: Schema.String, value: Schema.String }),
}) {}

export class DiscardUploadInput extends Schema.Class<DiscardUploadInput>("DiscardUploadInput")({ id: Schema.String }) {}

export class GetPinInput extends Schema.Class<GetPinInput>("GetPinInput")({ id: Id }) {}

export class UpdatePinInput extends Schema.Class<UpdatePinInput>("UpdatePinInput")({
  id: Id,
  boardId: Schema.optional(Id),
  title: Schema.optional(NullableString),
  description: Schema.optional(NullableString),
  note: Schema.optional(NullableString),
  url: Schema.optional(Schema.String),
  tags: Schema.optional(StringArray),
}) {}

export class RefreshPinInput extends Schema.Class<RefreshPinInput>("RefreshPinInput")({ id: Id }) {}

export class DeletePinInput extends Schema.Class<DeletePinInput>("DeletePinInput")({ id: Id }) {}

export class ListTagsInput extends Schema.Class<ListTagsInput>("ListTagsInput")({}) {}

export class PreviewInput extends Schema.Class<PreviewInput>("PreviewInput")({ url: Schema.String.pipe(Schema.minLength(1)) }) {}

export class GetSettingsInput extends Schema.Class<GetSettingsInput>("GetSettingsInput")({}) {}

export class UpdateSettingsInput extends Schema.Class<UpdateSettingsInput>("UpdateSettingsInput")({
  defaultBoardId: Schema.optional(NullableString),
}) {}

export class ShareSaveInput extends Schema.Class<ShareSaveInput>("ShareSaveInput")({
  url: Schema.String.pipe(Schema.minLength(1)),
  note: Schema.optional(Schema.String),
}) {}

export class CreateFolderInput extends Schema.Class<CreateFolderInput>("CreateFolderInput")({
  name: Schema.String.pipe(Schema.minLength(1)),
  parentId: Schema.optional(NullableString),
}) {}

export class UpdateFolderInput extends Schema.Class<UpdateFolderInput>("UpdateFolderInput")({
  id: Id,
  name: Schema.optional(Schema.String),
  parentId: Schema.optional(NullableString),
}) {}

export class MoveFolderInput extends Schema.Class<MoveFolderInput>("MoveFolderInput")({
  id: Id,
  parentId: Schema.optional(NullableString),
  position: Schema.Number,
}) {}

export class DeleteFolderInput extends Schema.Class<DeleteFolderInput>("DeleteFolderInput")({ id: Id }) {}

export class ListBookmarksInput extends Schema.Class<ListBookmarksInput>("ListBookmarksInput")({
  folderId: Schema.optional(Schema.String.pipe(Schema.minLength(1))),
}) {}

export class CreateBookmarkInput extends Schema.Class<CreateBookmarkInput>("CreateBookmarkInput")({
  folderId: Schema.optional(NullableString),
  url: Schema.String.pipe(Schema.minLength(1)),
  title: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
}) {}

export class UpdateBookmarkInput extends Schema.Class<UpdateBookmarkInput>("UpdateBookmarkInput")({
  id: Id,
  folderId: Schema.optional(NullableString),
  url: Schema.optional(Schema.String),
  title: Schema.optional(NullableString),
  description: Schema.optional(NullableString),
}) {}

export class DeleteBookmarkInput extends Schema.Class<DeleteBookmarkInput>("DeleteBookmarkInput")({ id: Id }) {}

export class SyncChangesInput extends Schema.Class<SyncChangesInput>("SyncChangesInput")({
  // GET query conversion happens at the Console gateway (`?since=123` → 123). Keep the
  // existing numeric RPC schema so Effect's encode/decode boundary remains symmetric.
  since: Schema.optional(Schema.Number.pipe(Schema.nonNegative())),
}) {}

// Push ops are decoded per-op inside `applyPush` (a malformed op must surface as
// `{index, error}` in the batch result, not reject the whole request), so the wire schema is
// deliberately loose: an array of op objects whose `id` shape is checked at apply time.
const PushOpSchema = Schema.Array(
  Schema.Union(
    Schema.Struct({
      op: Schema.Literal("createFolder"),
      id: Schema.String,
      name: Schema.String,
      parentId: Schema.optional(NullableString),
      position: Schema.optional(Schema.Number),
    }),
    Schema.Struct({
      op: Schema.Literal("createBookmark"),
      id: Schema.String,
      url: Schema.String,
      title: Schema.optional(NullableString),
      folderId: Schema.optional(NullableString),
      position: Schema.optional(Schema.Number),
    }),
    Schema.Struct({
      op: Schema.Literal("updateFolder"),
      id: Schema.String,
      name: Schema.optional(Schema.String),
      parentId: Schema.optional(NullableString),
      position: Schema.optional(Schema.Number),
    }),
    Schema.Struct({
      op: Schema.Literal("updateBookmark"),
      id: Schema.String,
      url: Schema.optional(Schema.String),
      title: Schema.optional(NullableString),
      folderId: Schema.optional(NullableString),
      position: Schema.optional(Schema.Number),
    }),
    Schema.Struct({ op: Schema.Literal("deleteFolder"), id: Schema.String }),
    Schema.Struct({ op: Schema.Literal("deleteBookmark"), id: Schema.String }),
  ),
);

export class SyncPushInput extends Schema.Class<SyncPushInput>("SyncPushInput")({ ops: PushOpSchema }) {}

const IdList = Schema.Array(Id);

export class SyncRestoreInput extends Schema.Class<SyncRestoreInput>("SyncRestoreInput")({
  bookmarkIds: Schema.optional(IdList),
  folderIds: Schema.optional(IdList),
}) {}

export class SyncPurgeInput extends Schema.Class<SyncPurgeInput>("SyncPurgeInput")({
  bookmarkIds: Schema.optional(IdList),
  folderIds: Schema.optional(IdList),
}) {}

// ---------------------------------------------------------------------------
// HTTP path parameters.
// ---------------------------------------------------------------------------

/**
 * Route `/x/<id>`: the gateway injects the wildcard segment as `param` (it is applied last, so it
 * takes precedence over body/query fields and a client cannot smuggle a different id). RPC callers
 * (`plugin.invoke`, the console UI) pass `id` directly, so both shapes are accepted and the route
 * value wins. The mapped object is then validated by the wrapped input schema, so every constraint
 * of the original input (required fields, lengths, unions) still applies.
 * Usage: `decode(D.withParam(D.GetPinInput), input)`.
 */
export const withParam = <A extends { id: string }, I extends Record<string, unknown>>(
  schema: Schema.Schema<A, I, never> & { readonly fields: Schema.Struct.Fields },
): Schema.Schema<A, Record<string, unknown>, never> => {
  const from = Schema.Struct({ ...schema.fields, id: Schema.optional(Schema.String), param: Schema.optional(Schema.String) });
  const decodeInner = Schema.decodeUnknownSync(schema);
  return Schema.transform(from, Schema.Any as Schema.Schema<A>, {
    strict: false,
    decode: ({ param, id, ...rest }: Record<string, unknown>) => decodeInner({ ...rest, id: param ?? id } as unknown as I),
    encode: (a: A) => a as unknown as Record<string, unknown>,
  }) as unknown as Schema.Schema<A, Record<string, unknown>, never>;
};
