import { Schema } from "effect";

export const SiteIdInput = Schema.Struct({ siteId: Schema.String.pipe(Schema.minLength(1)) });
export const VersionInput = Schema.Struct({ siteId: Schema.String.pipe(Schema.minLength(1)), versionId: Schema.String.pipe(Schema.minLength(1)) });

export const Slug = Schema.String.pipe(Schema.pattern(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/));
export const Hostname = Schema.String.pipe(
  Schema.minLength(3),
  Schema.maxLength(253),
  Schema.transform(Schema.String, {
    decode: (h) => h.trim().toLowerCase().replace(/\.$/, ""),
    encode: (h) => h,
  }),
  Schema.pattern(/^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/),
);

export const CreateSiteInput = Schema.Struct({
  spaceId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
  slug: Schema.optional(Slug),
  domains: Schema.optional(Schema.Array(Hostname).pipe(Schema.maxItems(20))),
});
export type CreateSiteInput = typeof CreateSiteInput.Type;

export const ListSitesInput = Schema.Struct({ spaceId: Schema.String.pipe(Schema.minLength(1)) });

export const RenameSiteInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(80)),
});

export const AddDomainInput = Schema.Struct({ siteId: Schema.String.pipe(Schema.minLength(1)), host: Hostname });
export const RemoveDomainInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  host: Schema.String.pipe(Schema.minLength(3), Schema.maxLength(253)),
});

export const CreateVersionInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  fromVersionId: Schema.optional(Schema.NullOr(Schema.String)),
  message: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(300)))),
});

export const FileInput = Schema.Struct({
  path: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(512)),
  /** UTF-8 text content. */
  content: Schema.optional(Schema.String),
  /** Binary content, base64. */
  contentBase64: Schema.optional(Schema.String),
  contentType: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
});
export type FileInput = typeof FileInput.Type;

export const PutFilesInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  versionId: Schema.String.pipe(Schema.minLength(1)),
  files: Schema.Array(FileInput).pipe(Schema.minItems(1), Schema.maxItems(500)),
});

export const DeleteFileInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  versionId: Schema.String.pipe(Schema.minLength(1)),
  path: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(512)),
});

export const GetFileInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  versionId: Schema.String.pipe(Schema.minLength(1)),
  path: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(512)),
});

export const FinalizeInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  versionId: Schema.String.pipe(Schema.minLength(1)),
  activate: Schema.optional(Schema.Boolean),
});

export const ActivateInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  versionId: Schema.String.pipe(Schema.minLength(1)),
});

export const UploadZipInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  /** Raw zip bytes, base64. Use the streaming route for anything large. */
  zipBase64: Schema.optional(Schema.String),
  /** A zip already staged in object storage by `versions.zipUploadUrl`. */
  zipKey: Schema.optional(Schema.String),
  message: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(300)))),
  activate: Schema.optional(Schema.Boolean),
});

export const PublishPagesInput = Schema.Struct({
  siteId: Schema.String.pipe(Schema.minLength(1)),
  pages: Schema.Array(FileInput).pipe(Schema.minItems(1), Schema.maxItems(500)),
  message: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(300)))),
});

export const UpdateSettingsInput = Schema.Struct({
  /** Wildcard base for built-in hosts (`<slug>.<sitesDomain>`). Empty disables built-in hosts. */
  sitesDomain: Schema.optional(Schema.NullOr(Schema.String.pipe(Schema.maxLength(253)))),
  maxFiles: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 50_000))),
  maxFileMb: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 100))),
  maxVersionMb: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 500))),
  maxZipMb: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 64))),
});

export interface SiteView {
  id: string;
  spaceId: string;
  name: string;
  slug: string;
  activeVersionId: string | null;
  activeVersionNumber: number | null;
  domains: string[];
  hosts: string[];
  createdAt: string;
  updatedAt: string;
}

export interface VersionView {
  id: string;
  siteId: string;
  number: number;
  status: "draft" | "final";
  message: string | null;
  config: unknown;
  fileCount: number;
  totalBytes: number;
  createdAt: string;
  finalizedAt: string | null;
  active?: boolean;
}
