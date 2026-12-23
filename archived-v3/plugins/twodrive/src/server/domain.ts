import { Schema } from "effect";

// Wire types (plain TS — the RPC boundary serializes JSON) + Effect `Schema` inputs (decoded by every handler).

export type BackendType = "s3" | "local";
export type EntryType = "file" | "folder";
export type PreviewType = "image" | "video" | "audio" | "pdf" | "text" | "archive" | "other";

export interface Backend {
  id: string;
  name: string;
  type: BackendType;
  enabled: boolean;
  /** Non-secret config: {provider:"console"} for S3, {rootPath} for local, or legacy external-S3 metadata. */
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface StorageUsage {
  used: number;
  files: number;
  folders: number;
}

export interface VirtualStorage {
  id: string;
  backendId: string;
  name: string;
  prefix: string;
  isDefault: boolean;
  usage: StorageUsage;
  createdAt: string;
  updatedAt: string;
}

export interface Entry {
  id: string;
  path: string;
  name: string;
  type: EntryType;
  size: number;
  mimeType: string | null;
  previewType: PreviewType | null;
  /** Short content hash (backend etag or content sha256). */
  etag: string | null;
  deleted: boolean;
  originalPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Share {
  id: string;
  token: string;
  path: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface AppOverride {
  id: string;
  appId: string;
  virtualStorageId: string;
  createdAt: string;
}

export interface AccessKey {
  id: string;
  accessKeyId: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AppFile {
  path: string;
  type: EntryType;
  size: number;
  updatedAt: string;
}

// --- inputs -------------------------------------------------------------------------------------------------

const Id = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(128));
const Name = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200));
/** Relative path, "/"-separated; normalized + validated server-side (no "." / ".." / backslashes). */
const RelPath = Schema.String;
const ContentBase64 = Schema.String.pipe(Schema.maxLength(48 * 1024 * 1024));

export class CreateBackendInput extends Schema.Class<CreateBackendInput>("CreateBackendInput")({
  name: Name,
  type: Schema.Literal("s3", "local"),
  config: Schema.Record({ key: Schema.String, value: Schema.Unknown }),
  enabled: Schema.optionalWith(Schema.Boolean, { default: () => true }),
  /** Skip the reachability test (default: test before saving). */
  skipTest: Schema.optionalWith(Schema.Boolean, { default: () => false }),
}) {}

export class UpdateBackendInput extends Schema.Class<UpdateBackendInput>("UpdateBackendInput")({
  id: Id,
  name: Schema.optional(Name),
  enabled: Schema.optional(Schema.Boolean),
  /** Local config is merged; {provider:"console"} migrates legacy S3. An empty legacy secret keeps the stored one. */
  config: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.Unknown })),
}) {}

export class IdInput extends Schema.Class<IdInput>("IdInput")({ id: Id }) {}

export class CreateStorageInput extends Schema.Class<CreateStorageInput>("CreateStorageInput")({
  name: Name,
  /** Omit to use Console-managed storage; retained for API compatibility. */
  backendId: Schema.optional(Id),
  prefix: Schema.optional(Schema.String),
  setAsDefault: Schema.optionalWith(Schema.Boolean, { default: () => false }),
}) {}

export class UpdateStorageInput extends Schema.Class<UpdateStorageInput>("UpdateStorageInput")({
  id: Id,
  name: Schema.optional(Name),
  setAsDefault: Schema.optional(Schema.Boolean),
}) {}

export class DeleteStorageInput extends Schema.Class<DeleteStorageInput>("DeleteStorageInput")({
  id: Id,
  hardDelete: Schema.optionalWith(Schema.Boolean, { default: () => false }),
}) {}

export class SetDefaultStorageInput extends Schema.Class<SetDefaultStorageInput>("SetDefaultStorageInput")({
  id: Schema.NullOr(Id),
}) {}

export class StoragePathInput extends Schema.Class<StoragePathInput>("StoragePathInput")({
  storageId: Id,
  path: Schema.optionalWith(Schema.String, { default: () => "" }),
}) {}

export class ListEntriesInput extends Schema.Class<ListEntriesInput>("ListEntriesInput")({
  storageId: Id,
  path: Schema.optionalWith(Schema.String, { default: () => "" }),
  trash: Schema.optionalWith(Schema.Boolean, { default: () => false }),
}) {}

export class CreateFolderInput extends Schema.Class<CreateFolderInput>("CreateFolderInput")({
  storageId: Id,
  path: RelPath,
}) {}

export class UploadInput extends Schema.Class<UploadInput>("UploadInput")({
  storageId: Id,
  path: RelPath,
  contentBase64: ContentBase64,
  contentType: Schema.optional(Schema.String),
}) {}

export class DownloadInput extends Schema.Class<DownloadInput>("DownloadInput")({
  storageId: Id,
  path: RelPath,
}) {}

export class RenameInput extends Schema.Class<RenameInput>("RenameInput")({
  storageId: Id,
  path: RelPath,
  newName: Name,
}) {}

export class MoveInput extends Schema.Class<MoveInput>("MoveInput")({
  storageId: Id,
  from: RelPath,
  to: RelPath,
}) {}

export class PathsInput extends Schema.Class<PathsInput>("PathsInput")({
  storageId: Id,
  paths: Schema.Array(Schema.String).pipe(Schema.minItems(1), Schema.maxItems(1000)),
}) {}

export class IdsInput extends Schema.Class<IdsInput>("IdsInput")({
  storageId: Id,
  ids: Schema.Array(Schema.String).pipe(Schema.minItems(1), Schema.maxItems(1000)),
}) {}

export class SearchInput extends Schema.Class<SearchInput>("SearchInput")({
  storageId: Id,
  query: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  limit: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.positive(), Schema.lessThanOrEqualTo(500))),
}) {}

export class RecentInput extends Schema.Class<RecentInput>("RecentInput")({
  storageId: Id,
  limit: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.positive(), Schema.lessThanOrEqualTo(100)), { default: () => 8 }),
}) {}

export class CreateShareInput extends Schema.Class<CreateShareInput>("CreateShareInput")({
  storageId: Id,
  path: RelPath,
  expiresAt: Schema.optional(Schema.NullOr(Schema.String)),
}) {}

export class StorageIdInput extends Schema.Class<StorageIdInput>("StorageIdInput")({ storageId: Id }) {}

export class RevokeShareInput extends Schema.Class<RevokeShareInput>("RevokeShareInput")({
  storageId: Id,
  token: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
}) {}

export class SetOverrideInput extends Schema.Class<SetOverrideInput>("SetOverrideInput")({
  appId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  storageId: Schema.NullOr(Id),
}) {}

export class CreateAccessKeyInput extends Schema.Class<CreateAccessKeyInput>("CreateAccessKeyInput")({
  storageId: Id,
  label: Schema.optionalWith(Schema.String.pipe(Schema.maxLength(200)), { default: () => "" }),
}) {}

export class DeleteAccessKeyInput extends Schema.Class<DeleteAccessKeyInput>("DeleteAccessKeyInput")({
  storageId: Id,
  id: Id,
}) {}

export class AppIdInput extends Schema.Class<AppIdInput>("AppIdInput")({
  appId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
}) {}

export class AppFilePutInput extends Schema.Class<AppFilePutInput>("AppFilePutInput")({
  appId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  path: RelPath,
  contentBase64: ContentBase64,
  contentType: Schema.optional(Schema.String),
}) {}

export class AppFilePathInput extends Schema.Class<AppFilePathInput>("AppFilePathInput")({
  appId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  path: RelPath,
}) {}

export class AppFileListInput extends Schema.Class<AppFileListInput>("AppFileListInput")({
  appId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  path: Schema.optionalWith(Schema.String, { default: () => "" }),
  recursive: Schema.optionalWith(Schema.Boolean, { default: () => false }),
}) {}

export class AppFileMoveInput extends Schema.Class<AppFileMoveInput>("AppFileMoveInput")({
  appId: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100)),
  path: RelPath,
  to: RelPath,
}) {}

/** Download result of `entries.download` / `appFiles.get`. */
export interface FileContent {
  contentBase64: string;
  contentType: string;
  size: number;
  name: string;
  etag: string | null;
}

export const DEFAULT_APP_SENTINEL = "__default__";
