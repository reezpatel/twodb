import { Effect, Schema } from "effect";
import { CurrentInvocation, PluginClient, PluginDatabase, type HostError } from "@twodb/plugin-sdk/server";
import { ulid } from "ulid";
import * as D from "./domain.js";
import { badRequest, conflict, fail, notFound, safe, tooLarge } from "./errors.js";
import { blobKey } from "./blobs.js";
import { extractZip, type Entry } from "./engine/zip.js";
import { CONFIG_FILE, guessContentType, isTextType, normalizeFilePath } from "./engine/paths.js";
import { parseSiteConfig, SiteConfigSchema } from "./engine/siteconfig.js";
import type { BlobStore } from "./blobs.js";
import type { SiteResolver } from "./resolver.js";
import { loadSettings, saveSettings, type PublishSettings } from "./settings.js";
import * as repo from "./repo.js";

export interface HandlerDeps {
  blobs: BlobStore;
  resolver: SiteResolver;
  /** Install-wide facts from the bootstrap: where the console serves and the operator's pages domain. */
  siteUrl: string;
  seedSitesDomain?: string;
}

const decode = <A, I>(schema: Schema.Schema<A, I>, input: unknown): Effect.Effect<A, HostError> =>
  Schema.decodeUnknown(schema)(input ?? {}).pipe(Effect.mapError(() => fail("invalid_input", "Invalid input")));

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 38) || "site";

const settings = (deps: HandlerDeps) => loadSettings(deps.seedSitesDomain);

const limitsOf = (s: PublishSettings) => ({
  maxFiles: s.maxFiles,
  maxFileBytes: s.maxFileMb * 1048576,
  maxTotalBytes: s.maxVersionMb * 1048576,
  maxZipBytes: s.maxZipMb * 1048576,
});

// ── loaders ─────────────────────────────────────────────────────────────────

const loadSite = (siteId: string) =>
  Effect.gen(function* () {
    const invocation = yield* CurrentInvocation;
    const db = yield* PluginDatabase;
    const rows = yield* repo.findSite(db, invocation.actor.workspaceId, siteId);
    const row = rows[0];
    if (!row) return yield* notFound("site");
    if (!invocation.actor.spaceFilter.allows(row.space_id)) return yield* fail("space_forbidden", "Selected Space is not active");
    return row;
  });

const loadVersion = (siteId: string, versionId: string) =>
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    const rows = yield* repo.findVersion(db, siteId, versionId);
    const row = rows[0];
    if (!row) return yield* notFound("version");
    return row;
  });

const loadDraft = (siteId: string, versionId: string) =>
  Effect.gen(function* () {
    const version = yield* loadVersion(siteId, versionId);
    if (version.status !== "draft")
      return yield* conflict("version_finalized", "this version is finalized and immutable — create a new version (optionally from this one)");
    return version;
  });

const requireSpace = (spaceId: string) =>
  Effect.gen(function* () {
    const invocation = yield* CurrentInvocation;
    if (!invocation.actor.spaceFilter.allows(spaceId)) return yield* fail("space_forbidden", "Selected Space is not active");
    const host = yield* PluginClient;
    if (!(yield* host.spaces.validate(spaceId))) return yield* fail("space_forbidden", "Space is not a member of the active workspace");
    return spaceId;
  });

const siteViewOf = (deps: HandlerDeps, row: repo.SiteRow) =>
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    const s = yield* settings(deps);
    const domains = (yield* repo.listDomains(db, row.id)).map((d) => d.host);
    const activeNumber = row.active_version_id ? Number((yield* repo.versionNumber(db, row.active_version_id))[0]?.number ?? 0) : null;
    return repo.siteView(row, domains, activeNumber, s.sitesDomain || null);
  });

const hostAllowed = (host: string, s: PublishSettings) => {
  if (host === "localhost" || host.endsWith(".localhost")) throw badRequest("localhost cannot be used as a site domain");
  if (s.sitesDomain && (host === s.sitesDomain || host.endsWith(`.${s.sitesDomain}`)))
    throw badRequest(`${host} is reserved: hosts under ${s.sitesDomain} belong to the built-in site hostnames`);
};

// ── ingest ──────────────────────────────────────────────────────────────────

const storageClient = Effect.map(PluginClient, (client) => client.storage);

const putBlobs = (siteId: string, blobs: Map<string, { data: Buffer; contentType: string }>) =>
  Effect.gen(function* () {
    const storage = yield* storageClient;
    yield* Effect.forEach(
      [...blobs.entries()],
      ([sha, blob]) => storage.put(blobKey(siteId, sha), new Uint8Array(blob.data), blob.contentType).pipe(Effect.asVoid),
      { concurrency: 4 },
    );
  });

const gcBlobs = (deps: HandlerDeps, siteId: string, candidates: string[]) =>
  Effect.gen(function* () {
    if (!candidates.length) return;
    const db = yield* PluginDatabase;
    const storage = yield* storageClient;
    const unique = [...new Set(candidates)];
    for (let i = 0; i < unique.length; i += 500) {
      const chunk = unique.slice(i, i + 500);
      const still = new Set((yield* repo.stillReferenced(db, siteId, chunk)).map((r) => r.sha256));
      for (const sha of chunk) {
        if (still.has(sha)) continue;
        yield* storage.delete(blobKey(siteId, sha)).pipe(Effect.catchAll(() => Effect.void));
        yield* Effect.promise(() => deps.blobs.drop(sha));
      }
    }
  });

/**
 * Writes entries into a draft version: uploads new blobs, upserts file rows, and applies a `twopager.json` found at the
 * root as the version's serving config.
 */
const ingest = (deps: HandlerDeps, siteId: string, versionId: string, input: Entry[], opts: { replace?: boolean } = {}) =>
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    const limits = limitsOf(yield* settings(deps));
    let config: unknown | null = null;
    const entries: Entry[] = [];
    for (const entry of input) {
      const path = normalizeFilePath(entry.path);
      if (path === CONFIG_FILE) {
        let raw: unknown;
        try {
          raw = JSON.parse(entry.data.toString("utf8"));
        } catch {
          return yield* badRequest(`${CONFIG_FILE} is not valid JSON`, "invalid_config");
        }
        config = parseSiteConfig(raw);
        continue;
      }
      if (entry.data.length > limits.maxFileBytes) return yield* tooLarge(`"${path}" exceeds the ${Math.round(limits.maxFileBytes / 1048576)} MB file limit`);
      entries.push({ path, data: entry.data, contentType: entry.contentType });
    }
    const seen = new Set<string>();
    for (const entry of entries) {
      if (seen.has(entry.path)) return yield* badRequest(`duplicate path: ${entry.path}`, "duplicate_path");
      seen.add(entry.path);
    }

    const blobs = new Map<string, { data: Buffer; contentType: string }>();
    const rows = entries.map((entry) => {
      const sha = repo.sha256(entry.data);
      const contentType = entry.contentType ?? guessContentType(entry.path);
      if (!blobs.has(sha)) blobs.set(sha, { data: entry.data, contentType });
      return { versionId, siteId, path: entry.path, sha256: sha, size: entry.data.length, contentType };
    });
    yield* putBlobs(siteId, blobs);

    const replaced = opts.replace ? null : rows.map((r) => r.path);
    const previous = yield* repo.listFiles(db, versionId);
    const removed = opts.replace ? previous.map((f) => f.sha256) : previous.filter((f) => replaced!.includes(f.path)).map((f) => f.sha256);
    if (opts.replace) yield* repo.deleteFiles(db, versionId);
    for (const row of rows) yield* repo.upsertFile(db, row);
    if (config) yield* repo.setVersionConfig(db, versionId, config);
    yield* repo.recountVersion(db, versionId);

    const totals = (yield* repo.versionTotals(db, versionId))[0];
    if (Number(totals?.file_count ?? 0) > limits.maxFiles) return yield* tooLarge(`a version may hold at most ${limits.maxFiles} files`);
    if (Number(totals?.total_bytes ?? 0) > limits.maxTotalBytes)
      return yield* tooLarge(`a version may hold at most ${Math.round(limits.maxTotalBytes / 1048576)} MB`);

    yield* gcBlobs(deps, siteId, removed);
    deps.resolver.forgetVersion(versionId);
  });

const toEntries = (files: readonly D.FileInput[]): Entry[] =>
  files.map((file) => {
    if (file.contentBase64 !== undefined) return { path: file.path, data: Buffer.from(file.contentBase64, "base64"), contentType: file.contentType };
    if (file.content !== undefined) return { path: file.path, data: Buffer.from(file.content, "utf8"), contentType: file.contentType };
    throw badRequest(`"${file.path}" needs content or contentBase64`, "missing_content");
  });

const activate = (deps: HandlerDeps, siteId: string, versionId: string) =>
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    const version = yield* loadVersion(siteId, versionId);
    if (version.status !== "final") return yield* conflict("version_draft", "finalize the version before activating it");
    yield* repo.setActiveVersion(db, siteId, versionId);
    deps.resolver.invalidateSite(siteId);
  });

const finalize = (siteId: string, versionId: string) =>
  Effect.gen(function* () {
    const db = yield* PluginDatabase;
    const version = yield* loadDraft(siteId, versionId);
    if (Number(version.file_count) === 0) return yield* conflict("version_empty", "a version needs at least one file before it can be published");
    yield* repo.finalizeVersion(db, versionId);
  });

// ── handlers ────────────────────────────────────────────────────────────────

export const createHandlers = (deps: HandlerDeps) =>
  wrapHandlers({
    "sites.list": (input: unknown) =>
      Effect.gen(function* () {
        const { spaceId } = yield* decode(D.ListSitesInput, input);
        yield* requireSpace(spaceId);
        const invocation = yield* CurrentInvocation;
        const db = yield* PluginDatabase;
        const rows = yield* repo.listSiteRows(db, invocation.actor.workspaceId, spaceId);
        return yield* Effect.forEach(rows, (row) => siteViewOf(deps, row), { concurrency: 4 });
      }),

    "sites.get": (input: unknown) =>
      Effect.gen(function* () {
        const { siteId } = yield* decode(D.SiteIdInput, input);
        return yield* siteViewOf(deps, yield* loadSite(siteId));
      }),

    "sites.create": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.CreateSiteInput, input);
        yield* requireSpace(body.spaceId);
        const db = yield* PluginDatabase;
        const s = yield* settings(deps);
        let slug = body.slug ?? slugify(body.name);
        if (!body.slug && (yield* repo.findSiteBySlug(db, slug)).length) slug = `${slug.slice(0, 31)}-${ulid().slice(-6).toLowerCase()}`;
        const id = repo.newId();
        const invocation = yield* CurrentInvocation;
        const domains = body.domains ?? [];
        for (const host of domains) hostAllowed(host, s);
        yield* repo
          .insertSite(db, { id, workspaceId: invocation.actor.workspaceId, spaceId: body.spaceId, name: body.name, slug, createdBy: invocation.actor.userId })
          .pipe(Effect.mapError(() => conflict("conflict", "that slug or one of the domains is already taken")));
        yield* Effect.forEach(
          domains,
          (host) =>
            repo
              .insertDomain(db, host, id, invocation.actor.workspaceId)
              .pipe(Effect.mapError(() => conflict("domain_taken", `${host} is already attached to a site`))),
          { concurrency: 1 },
        );
        deps.resolver.invalidateSite(id);
        return yield* siteViewOf(deps, yield* loadSite(id));
      }),

    "sites.rename": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.RenameSiteInput, input);
        yield* loadSite(body.siteId);
        const db = yield* PluginDatabase;
        yield* repo.updateSiteName(db, body.siteId, body.name);
        return yield* siteViewOf(deps, yield* loadSite(body.siteId));
      }),

    "sites.delete": (input: unknown) =>
      Effect.gen(function* () {
        const { siteId } = yield* decode(D.SiteIdInput, input);
        yield* loadSite(siteId);
        const db = yield* PluginDatabase;
        const shas = (yield* repo.shasOfSite(db, siteId)).map((r) => r.sha256);
        yield* repo.deleteSite(db, siteId);
        deps.resolver.invalidateSite(siteId);
        const storage = yield* storageClient;
        for (const sha of shas) {
          yield* storage.delete(blobKey(siteId, sha)).pipe(Effect.catchAll(() => Effect.void));
          yield* Effect.promise(() => deps.blobs.drop(sha));
        }
        return { ok: true };
      }),

    "sites.addDomain": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.AddDomainInput, input);
        const site = yield* loadSite(body.siteId);
        const db = yield* PluginDatabase;
        const s = yield* settings(deps);
        hostAllowed(body.host, s);
        const count = (yield* repo.countDomains(db, body.siteId))[0]?.n ?? 0;
        if (count >= 20) return yield* badRequest("a site may have at most 20 domains");
        const invocation = yield* CurrentInvocation;
        yield* repo
          .insertDomain(db, body.host, body.siteId, invocation.actor.workspaceId)
          .pipe(Effect.mapError(() => conflict("domain_taken", "that domain is already attached to a site")));
        deps.resolver.invalidateSite(site.id);
        return yield* siteViewOf(deps, site);
      }),

    "sites.removeDomain": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.RemoveDomainInput, input);
        const site = yield* loadSite(body.siteId);
        const db = yield* PluginDatabase;
        const host = body.host.trim().toLowerCase().replace(/\.$/, "");
        const existing = yield* repo.listDomains(db, body.siteId);
        if (!existing.some((d) => d.host === host)) return yield* notFound("domain");
        yield* repo.deleteDomain(db, body.siteId, host);
        deps.resolver.invalidateSite(site.id);
        return yield* siteViewOf(deps, site);
      }),

    "versions.list": (input: unknown) =>
      Effect.gen(function* () {
        const { siteId } = yield* decode(D.SiteIdInput, input);
        const site = yield* loadSite(siteId);
        const db = yield* PluginDatabase;
        const rows = yield* repo.listVersions(db, siteId);
        return rows.map((row) => repo.versionView(row, site.active_version_id));
      }),

    "versions.create": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.CreateVersionInput, input);
        const site = yield* loadSite(body.siteId);
        const db = yield* PluginDatabase;
        const invocation = yield* CurrentInvocation;
        const from = body.fromVersionId ?? null;
        if (from) yield* loadVersion(body.siteId, from);
        const id = repo.newId();
        yield* repo.insertNextVersion(db, {
          id,
          siteId: body.siteId,
          workspaceId: site.workspace_id,
          message: body.message ?? null,
          createdBy: invocation.actor.userId,
        });
        if (from) {
          yield* repo.cloneVersionFiles(db, from, id);
          yield* repo.copyVersionConfig(db, from, id);
          yield* repo.recountVersion(db, id);
        }
        return repo.versionView(yield* loadVersion(body.siteId, id), site.active_version_id);
      }),

    "versions.get": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.VersionInput, input);
        const site = yield* loadSite(body.siteId);
        return repo.versionView(yield* loadVersion(body.siteId, body.versionId), site.active_version_id);
      }),

    "versions.putFiles": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.PutFilesInput, input);
        const site = yield* loadSite(body.siteId);
        yield* loadDraft(body.siteId, body.versionId);
        const entries = yield* Effect.try({ try: () => toEntries(body.files), catch: (error) => error as HostError });
        yield* ingest(deps, body.siteId, body.versionId, entries);
        return { ...repo.versionView(yield* loadVersion(body.siteId, body.versionId), site.active_version_id), written: body.files.length };
      }),

    "versions.deleteFile": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.DeleteFileInput, input);
        const site = yield* loadSite(body.siteId);
        yield* loadDraft(body.siteId, body.versionId);
        const db = yield* PluginDatabase;
        const path = normalizeFilePath(body.path);
        const rows = yield* repo.findFile(db, body.versionId, path);
        if (!rows[0]) return yield* notFound("file");
        yield* repo.deleteFileRow(db, body.versionId, path);
        yield* repo.recountVersion(db, body.versionId);
        yield* gcBlobs(deps, body.siteId, [rows[0].sha256]);
        deps.resolver.forgetVersion(body.versionId);
        return repo.versionView(yield* loadVersion(body.siteId, body.versionId), site.active_version_id);
      }),

    "versions.listFiles": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.VersionInput, input);
        yield* loadSite(body.siteId);
        yield* loadVersion(body.siteId, body.versionId);
        const db = yield* PluginDatabase;
        const rows = yield* repo.listFiles(db, body.versionId);
        return rows.map((row) => ({ path: row.path, size: Number(row.size), contentType: row.content_type, sha256: row.sha256 }));
      }),

    "versions.getFile": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.GetFileInput, input);
        yield* loadSite(body.siteId);
        yield* loadVersion(body.siteId, body.versionId);
        const db = yield* PluginDatabase;
        const path = normalizeFilePath(body.path);
        const rows = yield* repo.findFile(db, body.versionId, path);
        const row = rows[0];
        if (!row) return yield* notFound("file");
        if (Number(row.size) > 5 * 1048576) return yield* tooLarge("file is too large to read through the API");
        const storage = yield* storageClient;
        const content = yield* storage.get(blobKey(body.siteId, row.sha256)).pipe(Effect.map((r) => r.content));
        const text = isTextType(row.content_type);
        return {
          path,
          contentType: row.content_type,
          size: Number(row.size),
          sha256: row.sha256,
          encoding: text ? "utf8" : "base64",
          content: Buffer.from(content).toString(text ? "utf8" : "base64"),
        };
      }),

    "versions.setConfig": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(Schema.Struct({ siteId: Schema.String, versionId: Schema.String, config: SiteConfigSchema }), input);
        const site = yield* loadSite(body.siteId);
        yield* loadDraft(body.siteId, body.versionId);
        const db = yield* PluginDatabase;
        yield* repo.setVersionConfig(db, body.versionId, body.config);
        deps.resolver.forgetVersion(body.versionId);
        return repo.versionView(yield* loadVersion(body.siteId, body.versionId), site.active_version_id);
      }),

    "versions.finalize": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.FinalizeInput, input);
        yield* loadSite(body.siteId);
        yield* finalize(body.siteId, body.versionId);
        if (body.activate) yield* activate(deps, body.siteId, body.versionId);
        const site = yield* loadSite(body.siteId);
        return repo.versionView(yield* loadVersion(body.siteId, body.versionId), site.active_version_id);
      }),

    "versions.activate": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.ActivateInput, input);
        yield* loadSite(body.siteId);
        yield* activate(deps, body.siteId, body.versionId);
        return repo.versionView(yield* loadVersion(body.siteId, body.versionId), body.versionId);
      }),

    "versions.delete": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.VersionInput, input);
        const site = yield* loadSite(body.siteId);
        yield* loadVersion(body.siteId, body.versionId);
        if (site.active_version_id === body.versionId)
          return yield* conflict("version_active", "the active version cannot be deleted — activate another one first");
        const db = yield* PluginDatabase;
        const shas = (yield* repo.shasOfVersion(db, body.versionId)).map((r) => r.sha256);
        yield* repo.deleteVersion(db, body.versionId);
        deps.resolver.forgetVersion(body.versionId);
        yield* gcBlobs(deps, body.siteId, shas);
        return { ok: true };
      }),

    "versions.uploadZip": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.UploadZipInput, input);
        yield* loadSite(body.siteId);
        if (!body.zipBase64 && !body.zipKey) return yield* badRequest("provide zipBase64 or a staged zipKey");
        const limits = limitsOf(yield* settings(deps));
        let bytes: Buffer;
        if (body.zipBase64) {
          bytes = Buffer.from(body.zipBase64, "base64");
        } else {
          const storage = yield* storageClient;
          bytes = Buffer.from((yield* storage.get(body.zipKey!)).content);
        }
        if (bytes.length > limits.maxZipBytes) return yield* tooLarge(`the zip exceeds ${Math.round(limits.maxZipBytes / 1048576)} MB`);
        const entries = yield* Effect.try({ try: () => extractZip(bytes, limits), catch: (error) => error as HostError });
        const site = yield* loadSite(body.siteId);
        const db = yield* PluginDatabase;
        const invocation = yield* CurrentInvocation;
        const id = repo.newId();
        yield* repo.insertNextVersion(db, {
          id,
          siteId: body.siteId,
          workspaceId: site.workspace_id,
          message: body.message ?? null,
          createdBy: invocation.actor.userId,
        });
        yield* ingest(deps, body.siteId, id, entries, { replace: true });
        yield* finalize(body.siteId, id);
        if (body.activate !== false) yield* activate(deps, body.siteId, id);
        return repo.versionView(yield* loadVersion(body.siteId, id), (yield* loadSite(body.siteId)).active_version_id);
      }),

    "versions.zipUploadUrl": (input: unknown) =>
      Effect.gen(function* () {
        const { siteId } = yield* decode(D.SiteIdInput, input);
        yield* loadSite(siteId);
        const invocation = yield* CurrentInvocation;
        const storage = yield* storageClient;
        const key = `zip-uploads/${invocation.actor.workspaceId}/${siteId}/${ulid()}.zip`;
        const limits = limitsOf(yield* settings(deps));
        // The host presigns uploads up to 64 MiB; anything larger goes through the streaming route.
        const presigned = yield* storage.presignPut(key, Math.min(limits.maxZipBytes, 64 * 1048576), "application/zip");
        return { uploadUrl: presigned.url, zipKey: key, expiresAt: presigned.expiresAt, headers: presigned.headers };
      }),

    "pages.publish": (input: unknown) =>
      Effect.gen(function* () {
        const body = yield* decode(D.PublishPagesInput, input);
        const site = yield* loadSite(body.siteId);
        const db = yield* PluginDatabase;
        const invocation = yield* CurrentInvocation;
        const entries = yield* Effect.try({ try: () => toEntries(body.pages), catch: (error) => error as HostError });
        const id = repo.newId();
        yield* repo.insertNextVersion(db, {
          id,
          siteId: body.siteId,
          workspaceId: site.workspace_id,
          message: body.message ?? null,
          createdBy: invocation.actor.userId,
        });
        if (site.active_version_id) {
          yield* repo.cloneVersionFiles(db, site.active_version_id, id);
          yield* repo.copyVersionConfig(db, site.active_version_id, id);
          yield* repo.recountVersion(db, id);
        }
        yield* ingest(deps, body.siteId, id, entries);
        yield* finalize(body.siteId, id);
        yield* activate(deps, body.siteId, id);
        const fresh = yield* loadSite(body.siteId);
        return repo.versionView(yield* loadVersion(body.siteId, id), fresh.active_version_id);
      }),

    "settings.get": (_input: unknown) =>
      Effect.gen(function* () {
        const s = yield* settings(deps);
        return { ...s, siteUrl: deps.siteUrl, cache: deps.blobs.stats };
      }),

    "settings.update": (input: unknown) =>
      Effect.gen(function* () {
        const patch = yield* decode(D.UpdateSettingsInput, input);
        const next = yield* saveSettings(patch);
        deps.resolver.sitesDomain = next.sitesDomain || null;
        return { ...next, siteUrl: deps.siteUrl };
      }),
  });

/** Every handler funnels through `safe`: a SQL or storage failure becomes a typed, non-leaking HostError. */
/** Same signatures, but every failure is narrowed to `HostError`. */
function wrapHandlers<T extends Record<string, (input: unknown) => Effect.Effect<any, any, any>>>(handlers: T) {
  const wrapped: Record<string, (input: unknown) => Effect.Effect<unknown, HostError, any>> = {};
  for (const [method, handler] of Object.entries(handlers)) wrapped[method] = (input: unknown) => safe(handler(input));
  return wrapped as {
    [K in keyof T]: (input: unknown) => Effect.Effect<Awaited<ReturnType<T[K]>> extends Effect.Effect<infer A, any, any> ? A : never, HostError, any>;
  };
}

export type PublishHandlers = ReturnType<typeof createHandlers>;

/** Current zip cap, used by the raw upload route to bound the request body before reading it. */
export const maxZipBytes = (deps: HandlerDeps) => safe(Effect.map(settings(deps), (s) => limitsOf(s).maxZipBytes));

/** Publishes a whole site from a zip: new version → ingest → finalize → activate. Shared by the RPC and raw routes. */
export const publishZip = (deps: HandlerDeps, siteId: string, bytes: Buffer, options: { message?: string | null; activate?: boolean }) =>
  Effect.gen(function* () {
    const site = yield* loadSite(siteId);
    const limits = limitsOf(yield* settings(deps));
    if (bytes.length > limits.maxZipBytes) return yield* tooLarge(`the zip exceeds ${Math.round(limits.maxZipBytes / 1048576)} MB`);
    const entries = yield* Effect.try({ try: () => extractZip(bytes, limits), catch: (error) => error as HostError });
    const db = yield* PluginDatabase;
    const invocation = yield* CurrentInvocation;
    const id = repo.newId();
    yield* repo.insertNextVersion(db, {
      id,
      siteId,
      workspaceId: site.workspace_id,
      message: options.message ?? null,
      createdBy: invocation.actor.userId,
    });
    yield* ingest(deps, siteId, id, entries, { replace: true });
    yield* finalize(siteId, id);
    if (options.activate !== false) yield* activate(deps, siteId, id);
    const fresh = yield* loadSite(siteId);
    return repo.versionView(yield* loadVersion(siteId, id), fresh.active_version_id);
  }).pipe(safe);
