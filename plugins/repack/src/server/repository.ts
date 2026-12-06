import { Effect } from "effect";
import { ulid } from "ulid";
import { frag, inList, type Fragment, type SqlClient } from "./fragment.js";
import { badRequest, fail, notFound } from "./errors.js";
import { formatCode, normalizeCode, randomCode } from "./codes.js";
import { MAX_BATCH, type CreateItem, type CreatePlace, type ItemFilters, type UpdateItem, type UpdatePlace } from "./domain.js";
import type { Scope } from "./scope.js";
import { PlaceTree, type Crumb, type PlaceRow } from "./tree.js";

type Db = SqlClient;

/** A code generated within this window can't be generated again. */
export const REISSUE_WINDOW_DAYS = 7;

const iso = (d: Date | string) => new Date(d).toISOString();
const json = (v: unknown) => JSON.stringify(v);
const like = (term: string) => `%${term.replace(/[%_\\]/g, (m) => "\\" + m)}%`;

// ---------------------------------------------------------------------------------------------- rows + DTOs

export interface ItemRow {
  id: string;
  workspace_id: string;
  code: string | null;
  name: string;
  description: string;
  category: string;
  quantity: number;
  unit: string;
  min_quantity: number | null;
  location_id: string | null;
  tags: string[];
  barcodes: string[];
  specs: Record<string, string>;
  image_ids: string[];
  mpn: string;
  manufacturer: string;
  supplier: string;
  unit_cost: number | null;
  purchase_url: string;
  datasheet_url: string;
  notes: string;
  favorite: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface ItemDto {
  id: string;
  code: string | null;
  codeDisplay: string | null;
  name: string;
  description: string;
  category: string;
  quantity: number;
  unit: string;
  minQuantity: number | null;
  low: boolean;
  locationId: string | null;
  locationPath: Crumb[];
  tags: string[];
  barcodes: string[];
  specs: Record<string, string>;
  imageIds: string[];
  mpn: string;
  manufacturer: string;
  supplier: string;
  unitCost: number | null;
  purchaseUrl: string;
  datasheetUrl: string;
  notes: string;
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
}

export const itemDto = (r: ItemRow, tree: PlaceTree): ItemDto => ({
  id: r.id,
  code: r.code,
  codeDisplay: r.code ? formatCode(r.code) : null,
  name: r.name,
  description: r.description,
  category: r.category,
  quantity: Number(r.quantity),
  unit: r.unit,
  minQuantity: r.min_quantity === null ? null : Number(r.min_quantity),
  low: r.min_quantity !== null && Number(r.quantity) <= Number(r.min_quantity),
  locationId: r.location_id,
  locationPath: tree.path(r.location_id),
  tags: r.tags ?? [],
  barcodes: r.barcodes ?? [],
  specs: r.specs ?? {},
  imageIds: r.image_ids ?? [],
  mpn: r.mpn,
  manufacturer: r.manufacturer,
  supplier: r.supplier,
  unitCost: r.unit_cost === null ? null : Number(r.unit_cost),
  purchaseUrl: r.purchase_url,
  datasheetUrl: r.datasheet_url,
  notes: r.notes,
  favorite: r.favorite,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

// ---------------------------------------------------------------------------------------------- activity

export type ActivityAction = "created" | "updated" | "quantity" | "moved" | "labeled" | "deleted" | "imported";

interface ActivityRow {
  id: string;
  target_kind: string;
  target_id: string;
  target_name: string;
  action: string;
  detail: Record<string, unknown>;
  actor: string | null;
  at: Date;
}

export const logActivity = (
  sql: Db,
  scope: Scope,
  e: { targetKind: "item" | "location"; targetId: string; targetName: string; action: ActivityAction; detail?: Record<string, unknown> },
) =>
  sql`insert into activity (id, workspace_id, target_kind, target_id, target_name, action, detail, actor)
      values (${ulid()}, ${scope.workspaceId}, ${e.targetKind}, ${e.targetId}, ${e.targetName}, ${e.action}, ${json(e.detail ?? {})}::jsonb, ${scope.actor})`.pipe(
    Effect.asVoid,
  );

export const readActivity = (sql: Db, scope: Scope, opts: { target?: string; limit?: number; before?: string } = {}) =>
  Effect.gen(function* () {
    const where = [frag`workspace_id = ${scope.workspaceId}`];
    if (opts.target) where.push(frag`target_id = ${opts.target}`);
    if (opts.before) where.push(frag`id < ${opts.before}`);
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const rows = yield* sql<ActivityRow>`select * from activity where ${frag.join(" and ", false)(where)} order by id desc limit ${limit}`;
    return rows.map((r) => ({
      id: r.id,
      targetKind: r.target_kind,
      targetId: r.target_id,
      targetName: r.target_name,
      action: r.action,
      detail: r.detail ?? {},
      userId: r.actor,
      at: iso(r.at),
    }));
  });

// ---------------------------------------------------------------------------------------------- places

export const loadTree = (sql: Db, scope: Scope, withCounts = false) =>
  Effect.gen(function* () {
    const rows = yield* sql<PlaceRow>`select * from place where workspace_id = ${scope.workspaceId}`;
    const counts = withCounts
      ? yield* sql<{
          location_id: string | null;
          n: number;
        }>`select location_id, count(*)::int as n from item where workspace_id = ${scope.workspaceId} group by location_id`
      : [];
    return new PlaceTree(rows, counts);
  });

const requireLocation = (sql: Db, scope: Scope, id: string | null | undefined) =>
  Effect.gen(function* () {
    if (!id) return null;
    const rows = yield* sql`select 1 from place where workspace_id = ${scope.workspaceId} and id = ${id}`;
    if (!rows.length) return yield* badRequest("location_not_found");
    return id;
  });

export const listPlaces = (sql: Db, scope: Scope) =>
  Effect.gen(function* () {
    const tree = yield* loadTree(sql, scope, true);
    const [unplaced] = yield* sql<{ n: number }>`select count(*)::int as n from item where workspace_id = ${scope.workspaceId} and location_id is null`;
    return { locations: tree.ordered(), unplacedCount: unplaced?.n ?? 0 };
  });

export const getPlace = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const tree = yield* loadTree(sql, scope, true);
    const row = tree.byId.get(id);
    if (!row) return yield* notFound("location");
    const items = yield* sql<ItemRow>`select * from item where workspace_id = ${scope.workspaceId} and location_id = ${id} order by name`;
    return {
      location: tree.toDto(row),
      children: (tree.children.get(id) ?? []).map((c) => tree.toDto(c)),
      items: items.map((i) => itemDto(i, tree)),
      activity: yield* readActivity(sql, scope, { target: id, limit: 20 }),
    };
  });

export const createPlace = (sql: Db, scope: Scope, input: CreatePlace) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const tree = yield* loadTree(sql, scope);
      if (input.parentId && !tree.byId.has(input.parentId)) return yield* badRequest("parent_not_found");
      let code = yield* resolveLabel(sql, scope, input.code);
      if (!code && input.autoCode) code = (yield* generateCodes(sql, scope, 1, { batch: false })).codes[0]!;
      const id = ulid();
      const kind = input.kind || "box";
      yield* sql`insert into place (id, workspace_id, code, name, kind, parent_id, description, color, image_id)
        values (${id}, ${scope.workspaceId}, ${code ?? null}, ${input.name}, ${kind}, ${input.parentId ?? null}, ${input.description ?? ""}, ${input.color ?? null}, ${input.imageId ?? null})`;
      yield* logActivity(sql, scope, {
        targetKind: "location",
        targetId: id,
        targetName: input.name,
        action: "created",
        detail: { kind, parent: tree.pathText(input.parentId ?? null) || null },
      });
      const fresh = yield* loadTree(sql, scope, true);
      return fresh.toDto(fresh.byId.get(id)!);
    }),
  );

export const updatePlace = (sql: Db, scope: Scope, input: UpdatePlace) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const tree = yield* loadTree(sql, scope, true);
      const prev = tree.byId.get(input.id);
      if (!prev) return yield* notFound("location");
      const set: Record<string, unknown> = {};
      if (input.name !== undefined) set.name = input.name;
      if (input.kind !== undefined) set.kind = input.kind || "box";
      if (input.description !== undefined) set.description = input.description;
      if (input.color !== undefined) set.color = input.color;
      if (input.imageId !== undefined) set.image_id = input.imageId;
      if (input.parentId !== undefined && input.parentId !== prev.parent_id) {
        if (input.parentId) {
          if (!tree.byId.has(input.parentId)) return yield* badRequest("parent_not_found");
          if (tree.descendants(prev.id).includes(input.parentId)) return yield* badRequest("cycle", "Can't put a place inside itself.");
        }
        set.parent_id = input.parentId;
      }
      if (input.code !== undefined || input.autoCode) {
        let code = yield* resolveLabel(sql, scope, input.code, { kind: "location", id: prev.id });
        if (!code && input.autoCode) code = (yield* generateCodes(sql, scope, 1, { batch: false })).codes[0]!;
        if (code !== undefined && code !== prev.code) set.code = code;
      }
      const keys = Object.keys(set);
      if (keys.length) {
        yield* sql`update place set ${sql.update({ ...set, updated_at: new Date() })} where id = ${prev.id} and workspace_id = ${scope.workspaceId}`;
        const moved = "parent_id" in set;
        const labeled = !moved && "code" in set && keys.length === 1;
        yield* logActivity(sql, scope, {
          targetKind: "location",
          targetId: prev.id,
          targetName: (set.name as string) ?? prev.name,
          action: moved ? "moved" : labeled ? "labeled" : "updated",
          detail: moved ? { from: tree.pathText(prev.parent_id) || null, to: tree.pathText(set.parent_id as string | null) || null } : { fields: keys },
        });
      }
      const fresh = yield* loadTree(sql, scope, true);
      return fresh.toDto(fresh.byId.get(prev.id)!);
    }),
  );

/** Non-empty places need `contents: "parent"` (re-home children + items one level up). */
export const deletePlace = (sql: Db, scope: Scope, id: string, contents?: "parent") =>
  sql.withTransaction(
    Effect.gen(function* () {
      const tree = yield* loadTree(sql, scope, true);
      const row = tree.byId.get(id);
      if (!row) return yield* notFound("location");
      const dto = tree.toDto(row);
      if ((dto.childCount > 0 || dto.itemCount > 0) && contents !== "parent") return yield* fail("location_not_empty", "location_not_empty");
      yield* sql`update place set parent_id = ${row.parent_id} where workspace_id = ${scope.workspaceId} and parent_id = ${row.id}`;
      yield* sql`update item set location_id = ${row.parent_id} where workspace_id = ${scope.workspaceId} and location_id = ${row.id}`;
      yield* sql`delete from place where id = ${row.id} and workspace_id = ${scope.workspaceId}`;
      yield* logActivity(sql, scope, { targetKind: "location", targetId: row.id, targetName: row.name, action: "deleted", detail: { code: row.code } });
      return { ok: true as const };
    }),
  );

// ---------------------------------------------------------------------------------------------- code pool

/**
 * Bulk-allocates `count` fresh random codes. A candidate is rejected when it was generated (any batch) within
 * REISSUE_WINDOW_DAYS, or is currently on any item/place (used — forever off-limits). Runs in one transaction
 * under a per-workspace advisory lock so two concurrent print runs never hand out the same code.
 * `random` is a test hook for a deterministic candidate source.
 */
export const generateCodes = (sql: Db, scope: Scope, count: number, opts: { note?: string; batch?: boolean; random?: () => string } = {}) =>
  sql.withTransaction(
    Effect.gen(function* () {
      if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH) return yield* badRequest("invalid_count");
      const ws = scope.workspaceId;
      yield* sql`select pg_advisory_xact_lock(hashtext(${"repack:codes:" + ws}))`;
      const batchId = opts.batch === false ? null : ulid();
      if (batchId) yield* sql`insert into code_batch (id, workspace_id, count, note) values (${batchId}, ${ws}, ${count}, ${opts.note ?? ""})`;

      const accepted = new Set<string>();
      const next = opts.random ?? randomCode;
      for (let round = 0; accepted.size < count; round++) {
        if (round > 20) return yield* fail("code_space_exhausted", "code_space_exhausted", true);
        const want = count - accepted.size;
        const candidates = new Set<string>();
        for (let tries = 0; candidates.size < Math.ceil(want * 1.25) + 2 && tries < want * 50 + 100; tries++) {
          const c = next();
          if (!accepted.has(c)) candidates.add(c);
        }
        const list = [...candidates];
        if (!list.length) continue;
        const blocked = yield* sql<{ code: string }>`
          select code from code where workspace_id = ${ws} and code in ${inList(list)} and generated_at > now() - make_interval(days => ${REISSUE_WINDOW_DAYS})
          union select code from item where workspace_id = ${ws} and code in ${inList(list)}
          union select code from place where workspace_id = ${ws} and code in ${inList(list)}`;
        const bad = new Set(blocked.map((r) => r.code));
        for (const c of list) {
          if (accepted.size >= count) break;
          if (!bad.has(c)) accepted.add(c);
        }
      }
      const codes = [...accepted];
      yield* sql`insert into code (workspace_id, code, batch_id, generated_at)
        select ${ws}, c, ${batchId}, now() from unnest(${codes}::text[]) as c
        on conflict (workspace_id, code) do update set batch_id = excluded.batch_id, generated_at = excluded.generated_at`;
      return { batchId, codes };
    }),
  );

/** Is `code` free to put on a new item/place? Fails with `code_in_use` (409-style) carrying the holder. */
const assertCodeFree = (sql: Db, scope: Scope, code: string, self?: { kind: "item" | "location"; id: string }) =>
  Effect.gen(function* () {
    const ws = scope.workspaceId;
    const [item] = yield* sql<{ id: string; name: string }>`select id, name from item where workspace_id = ${ws} and code = ${code}`;
    const [loc] = yield* sql<{ id: string; name: string }>`select id, name from place where workspace_id = ${ws} and code = ${code}`;
    const holder =
      item && !(self?.kind === "item" && self.id === item.id)
        ? { kind: "item", ...item }
        : loc && !(self?.kind === "location" && self.id === loc.id)
          ? { kind: "location", ...loc }
          : null;
    if (holder) return yield* fail("code_in_use", JSON.stringify({ kind: holder.kind, id: holder.id, name: holder.name }));
  });

/** Normalise + validate a label code from the client; also tracks it in the pool. `undefined` = untouched. */
export const resolveLabel = (sql: Db, scope: Scope, raw: string | null | undefined, self?: { kind: "item" | "location"; id: string }) =>
  Effect.gen(function* () {
    if (raw === undefined) return undefined;
    if (raw === null || raw.trim() === "") return null;
    const code = normalizeCode(raw) ?? raw.trim().toUpperCase().slice(0, 64);
    yield* assertCodeFree(sql, scope, code, self);
    yield* sql`insert into code (workspace_id, code) values (${scope.workspaceId}, ${code}) on conflict do nothing`;
    return code;
  });

export const nextCode = (sql: Db, scope: Scope) =>
  Effect.gen(function* () {
    const { codes } = yield* generateCodes(sql, scope, 1, { batch: false });
    return { code: codes[0]!, display: formatCode(codes[0]!) };
  });

export const batchesOverview = (sql: Db, scope: Scope) =>
  Effect.gen(function* () {
    const ws = scope.workspaceId;
    const usedExists = frag`(exists (select 1 from item i where i.workspace_id = c.workspace_id and i.code = c.code) or exists (select 1 from place l where l.workspace_id = c.workspace_id and l.code = c.code))`;
    const rows = yield* sql<{ id: string; count: number; note: string; created_at: Date; live: number; used: number }>`
      select b.id, b.count, b.note, b.created_at,
        (select count(*)::int from code c where c.workspace_id = b.workspace_id and c.batch_id = b.id) as live,
        (select count(*)::int from code c where c.workspace_id = b.workspace_id and c.batch_id = b.id and ${usedExists}) as used
      from code_batch b where b.workspace_id = ${ws} order by b.created_at desc limit 200`;
    const [pool] = yield* sql<{ free: number; fresh: number }>`
      select count(*) filter (where not used)::int as free,
        count(*) filter (where not used and generated_at > now() - make_interval(days => ${REISSUE_WINDOW_DAYS}))::int as fresh
      from (select c.generated_at, ${usedExists} as used from code c where c.workspace_id = ${ws}) s`;
    return {
      batches: rows.map((r) => ({ id: r.id, count: r.count, note: r.note, createdAt: iso(r.created_at), live: r.live, used: r.used })),
      pool: pool ?? { free: 0, fresh: 0 },
      reissueWindowDays: REISSUE_WINDOW_DAYS,
    };
  });

export const getBatch = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const ws = scope.workspaceId;
    const [batch] = yield* sql<{
      id: string;
      count: number;
      note: string;
      created_at: Date;
    }>`select * from code_batch where workspace_id = ${ws} and id = ${id}`;
    if (!batch) return yield* notFound("batch");
    const rows = yield* sql<{ code: string; item_id: string | null; item_name: string | null; loc_id: string | null; loc_name: string | null }>`
      select c.code, i.id as item_id, i.name as item_name, l.id as loc_id, l.name as loc_name
      from code c
      left join item i on i.workspace_id = c.workspace_id and i.code = c.code
      left join place l on l.workspace_id = c.workspace_id and l.code = c.code
      where c.workspace_id = ${ws} and c.batch_id = ${id} order by c.code`;
    return {
      batch: { id: batch.id, count: batch.count, note: batch.note, createdAt: iso(batch.created_at) },
      codes: rows.map((r) => ({
        code: r.code,
        display: formatCode(r.code),
        usedBy: r.item_id ? { kind: "item", id: r.item_id, name: r.item_name } : r.loc_id ? { kind: "location", id: r.loc_id, name: r.loc_name } : null,
      })),
    };
  });

/** What did I just scan? Our label → the item/place it's on (or a free label); a manufacturer barcode → items carrying it. */
export const resolveCode = (sql: Db, scope: Scope, raw: string) =>
  Effect.gen(function* () {
    const ws = scope.workspaceId;
    raw = raw.trim();
    if (!raw) return yield* badRequest("code_required");
    const code = normalizeCode(raw);
    const keys = [...new Set([code, raw.toUpperCase().slice(0, 64)].filter(Boolean) as string[])];
    const tree = yield* loadTree(sql, scope, true);
    const items = yield* sql<ItemRow>`select * from item where workspace_id = ${ws} and code in ${inList(keys)}`;
    const locs = yield* sql<PlaceRow>`select * from place where workspace_id = ${ws} and code in ${inList(keys)}`;
    const byBarcode = yield* sql<ItemRow>`select * from item where workspace_id = ${ws} and barcodes @> ${json([raw])}::jsonb limit 20`;
    const [pooled] = code ? yield* sql<{ generated_at: Date }>`select generated_at from code where workspace_id = ${ws} and code = ${code}` : [];

    const matches: unknown[] = locs.map((l) => ({ type: "location", location: tree.toDto(l) }));
    const seen = new Set<string>();
    for (const i of [...items, ...byBarcode]) {
      if (seen.has(i.id)) continue;
      seen.add(i.id);
      matches.push({ type: "item", via: items.some((x) => x.id === i.id) ? "label" : "barcode", item: itemDto(i, tree) });
    }
    if (!matches.length && code)
      matches.push({ type: "free_code", code, display: formatCode(code), inPool: !!pooled, generatedAt: pooled ? iso(pooled.generated_at) : null });
    return { raw, code, matches };
  });

// ---------------------------------------------------------------------------------------------- items

const cleanList = (xs: readonly string[] | undefined) => (xs ? [...new Set(xs.map((x) => x.trim()).filter(Boolean))] : undefined);
const cleanSpecs = (s: Readonly<Record<string, string>> | undefined) =>
  s
    ? Object.fromEntries(
        Object.entries(s)
          .filter(([k, v]) => k.trim() && v.trim())
          .map(([k, v]) => [k.trim(), v.trim()]),
      )
    : undefined;

export const listItems = (sql: Db, scope: Scope, f: ItemFilters, tree?: PlaceTree) =>
  Effect.gen(function* () {
    const t = tree ?? (yield* loadTree(sql, scope));
    const where: Fragment[] = [frag`workspace_id = ${scope.workspaceId}`];
    // Every whitespace-separated term must match somewhere (name, code, specs, tags…).
    for (const term of (f.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 8)) {
      const p = like(term);
      const asCode = normalizeCode(term);
      where.push(
        frag`(name ilike ${p} or description ilike ${p} or mpn ilike ${p} or manufacturer ilike ${p} or notes ilike ${p}
          or tags::text ilike ${p} or specs::text ilike ${p} or barcodes::text ilike ${p} or code ilike ${p}${asCode ? frag` or code = ${asCode}` : frag``})`,
      );
    }
    if (f.category) where.push(frag`category = ${f.category}`);
    if (f.tag) where.push(frag`tags @> ${json([f.tag])}::jsonb`);
    if (f.low) where.push(frag`(min_quantity is not null and quantity <= min_quantity)`);
    if (f.unplaced) where.push(frag`location_id is null`);
    if (f.favorite) where.push(frag`favorite = true`);
    if (f.locationId) where.push(frag`location_id in ${inList(f.recursive === false ? [f.locationId] : t.descendants(f.locationId))}`);
    const order =
      f.sort === "updated"
        ? frag`updated_at desc`
        : f.sort === "created"
          ? frag`created_at desc`
          : f.sort === "quantity"
            ? frag`quantity asc`
            : frag`lower(name) asc`;
    const rows = yield* sql<ItemRow>`select * from item where ${frag.join(" and ", false)(where)} order by ${order} limit ${Math.min(f.limit ?? 2000, 5000)}`;
    return rows.map((r) => itemDto(r, t));
  });

export const getItemRow = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const [row] = yield* sql<ItemRow>`select * from item where workspace_id = ${scope.workspaceId} and id = ${id}`;
    return row ?? (yield* notFound("item"));
  });

export const getItem = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const row = yield* getItemRow(sql, scope, id);
    const tree = yield* loadTree(sql, scope);
    return { item: itemDto(row, tree), activity: yield* readActivity(sql, scope, { target: id, limit: 30 }) };
  });

export const createItem = (sql: Db, scope: Scope, input: CreateItem) =>
  sql.withTransaction(
    Effect.gen(function* () {
      let code = yield* resolveLabel(sql, scope, input.code);
      if (!code && input.autoCode) code = (yield* generateCodes(sql, scope, 1, { batch: false })).codes[0]!;
      const locationId = yield* requireLocation(sql, scope, input.locationId);
      const id = ulid();
      const quantity = input.quantity ?? 1;
      const unit = input.unit || "pcs";
      yield* sql`insert into item (id, workspace_id, code, name, description, category, quantity, unit, min_quantity, location_id,
          tags, barcodes, specs, image_ids, mpn, manufacturer, supplier, unit_cost, purchase_url, datasheet_url, notes, favorite)
        values (${id}, ${scope.workspaceId}, ${code ?? null}, ${input.name}, ${input.description ?? ""}, ${input.category || "other"}, ${quantity}, ${unit},
          ${input.minQuantity ?? null}, ${locationId}, ${json(cleanList(input.tags) ?? [])}::jsonb, ${json(cleanList(input.barcodes) ?? [])}::jsonb,
          ${json(cleanSpecs(input.specs) ?? {})}::jsonb, ${json(input.imageIds ?? [])}::jsonb, ${input.mpn ?? ""}, ${input.manufacturer ?? ""},
          ${input.supplier ?? ""}, ${input.unitCost ?? null}, ${input.purchaseUrl ?? ""}, ${input.datasheetUrl ?? ""}, ${input.notes ?? ""}, ${input.favorite ?? false})`;
      yield* logActivity(sql, scope, { targetKind: "item", targetId: id, targetName: input.name, action: "created", detail: { quantity, unit } });
      return id;
    }),
  );

const FIELD_MAP = {
  name: "name",
  description: "description",
  category: "category",
  unit: "unit",
  minQuantity: "min_quantity",
  tags: "tags",
  barcodes: "barcodes",
  specs: "specs",
  imageIds: "image_ids",
  mpn: "mpn",
  manufacturer: "manufacturer",
  supplier: "supplier",
  unitCost: "unit_cost",
  purchaseUrl: "purchase_url",
  datasheetUrl: "datasheet_url",
  notes: "notes",
  favorite: "favorite",
} as const;
const JSON_COLS = new Set(["tags", "barcodes", "specs", "image_ids"]);

export const updateItem = (sql: Db, scope: Scope, patch: UpdateItem) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const id = patch.id;
      const prev = yield* getItemRow(sql, scope, id);
      const tree = yield* loadTree(sql, scope);
      const set: Record<string, unknown> = {};
      const changed: string[] = [];
      const p: Record<string, unknown> = { ...patch, tags: cleanList(patch.tags), barcodes: cleanList(patch.barcodes), specs: cleanSpecs(patch.specs) };
      for (const [key, col] of Object.entries(FIELD_MAP)) {
        const v = p[key];
        if (v === undefined) continue;
        if (json(v) === json((prev as unknown as Record<string, unknown>)[col])) continue;
        set[col] = JSON_COLS.has(col) ? json(v) : v;
        changed.push(key);
      }
      let codeChanged = false;
      if (patch.code !== undefined || patch.autoCode) {
        let code = yield* resolveLabel(sql, scope, patch.code, { kind: "item", id });
        if (!code && patch.autoCode) code = (yield* generateCodes(sql, scope, 1, { batch: false })).codes[0]!;
        if (code !== undefined && code !== prev.code) {
          set.code = code;
          codeChanged = true;
        }
      }
      let moved = false;
      if (patch.locationId !== undefined && patch.locationId !== prev.location_id) {
        set.location_id = yield* requireLocation(sql, scope, patch.locationId);
        moved = true;
      }
      const qtyChanged = patch.quantity !== undefined && patch.quantity !== Number(prev.quantity);
      if (qtyChanged) set.quantity = patch.quantity;
      if (!Object.keys(set).length) return prev.id;

      // jsonb columns are bound as text; cast them back in the SET list.
      const sets = Object.entries({ ...set, updated_at: new Date() }).map(([col, v]) =>
        JSON_COLS.has(col) ? frag`${frag.literal(col)} = ${v as unknown as string}::jsonb` : frag`${frag.literal(col)} = ${v as unknown as string}`,
      );
      yield* sql`update item set ${frag.join(", ", false)(sets)} where id = ${id} and workspace_id = ${scope.workspaceId}`;

      const name = (set.name as string) ?? prev.name;
      const base = { targetKind: "item", targetId: id, targetName: name } as const;
      if (changed.length) yield* logActivity(sql, scope, { ...base, action: "updated", detail: { fields: changed } });
      if (qtyChanged)
        yield* logActivity(sql, scope, {
          ...base,
          action: "quantity",
          detail: { from: Number(prev.quantity), to: patch.quantity, delta: patch.quantity! - Number(prev.quantity) },
        });
      if (moved)
        yield* logActivity(sql, scope, {
          ...base,
          action: "moved",
          detail: { from: tree.pathText(prev.location_id) || null, to: tree.pathText(set.location_id as string | null) || null, toId: set.location_id ?? null },
        });
      if (codeChanged) yield* logActivity(sql, scope, { ...base, action: "labeled", detail: { from: prev.code, to: set.code ?? null } });
      return id;
    }),
  );

export const adjustQuantity = (sql: Db, scope: Scope, id: string, body: { delta?: number; set?: number; reason?: string }) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const prev = yield* getItemRow(sql, scope, id);
      const from = Number(prev.quantity);
      const to = body.set !== undefined ? body.set : from + (body.delta ?? 0);
      const next = Math.max(0, Math.round(to * 1000) / 1000);
      if (next === from) return id;
      yield* sql`update item set quantity = ${next}, updated_at = now() where id = ${id} and workspace_id = ${scope.workspaceId}`;
      yield* logActivity(sql, scope, {
        targetKind: "item",
        targetId: id,
        targetName: prev.name,
        action: "quantity",
        detail: { from, to: next, delta: Math.round((next - from) * 1000) / 1000, ...(body.reason ? { reason: body.reason } : {}) },
      });
      return id;
    }),
  );

export const moveItems = (sql: Db, scope: Scope, ids: readonly string[], locationId: string | null) =>
  sql.withTransaction(
    Effect.gen(function* () {
      yield* requireLocation(sql, scope, locationId);
      const tree = yield* loadTree(sql, scope);
      const rows = yield* sql<ItemRow>`select * from item where workspace_id = ${scope.workspaceId} and id in ${inList(ids)}`;
      const moving = rows.filter((r) => r.location_id !== locationId);
      if (!moving.length) return 0;
      yield* sql`update item set location_id = ${locationId}, updated_at = now() where workspace_id = ${scope.workspaceId} and id in ${inList(moving.map((r) => r.id))}`;
      for (const r of moving)
        yield* logActivity(sql, scope, {
          targetKind: "item",
          targetId: r.id,
          targetName: r.name,
          action: "moved",
          detail: { from: tree.pathText(r.location_id) || null, to: tree.pathText(locationId) || null, toId: locationId },
        });
      return moving.length;
    }),
  );

export const deleteItem = (sql: Db, scope: Scope, id: string) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const prev = yield* getItemRow(sql, scope, id);
      yield* sql`delete from item where id = ${id} and workspace_id = ${scope.workspaceId}`;
      if (prev.image_ids?.length) yield* sql`delete from image where workspace_id = ${scope.workspaceId} and id in ${inList(prev.image_ids)}`;
      yield* logActivity(sql, scope, {
        targetKind: "item",
        targetId: id,
        targetName: prev.name,
        action: "deleted",
        detail: { code: prev.code, quantity: Number(prev.quantity) },
      });
      return { ok: true as const };
    }),
  );

export const listTags = (sql: Db, scope: Scope) =>
  Effect.gen(function* () {
    const rows = yield* sql<{ tag: string; n: number }>`
      select t.tag, count(*)::int as n from item, jsonb_array_elements_text(tags) as t(tag)
      where workspace_id = ${scope.workspaceId} group by t.tag order by n desc, t.tag asc limit 500`;
    return { tags: rows };
  });

// ---------------------------------------------------------------------------------------------- stats + images

export const stats = (sql: Db, scope: Scope) =>
  Effect.gen(function* () {
    const ws = scope.workspaceId;
    const tree = yield* loadTree(sql, scope, true);
    const [totals] = yield* sql<{ items: number; units: number; value: number; low: number; unplaced: number; unlabeled: number }>`
      select count(*)::int as items, coalesce(sum(quantity), 0)::float as units, coalesce(sum(quantity * unit_cost), 0)::float as value,
        count(*) filter (where min_quantity is not null and quantity <= min_quantity)::int as low,
        count(*) filter (where location_id is null)::int as unplaced, count(*) filter (where code is null)::int as unlabeled
      from item where workspace_id = ${ws}`;
    const categories = yield* sql<{ category: string; n: number; value: number }>`
      select category, count(*)::int as n, coalesce(sum(quantity * unit_cost), 0)::float as value from item where workspace_id = ${ws} group by category order by n desc`;
    const low =
      yield* sql<ItemRow>`select * from item where workspace_id = ${ws} and min_quantity is not null and quantity <= min_quantity order by quantity / nullif(min_quantity, 0) asc limit 8`;
    const recent = yield* sql<ItemRow>`select * from item where workspace_id = ${ws} order by created_at desc limit 8`;
    const favorites = yield* sql<ItemRow>`select * from item where workspace_id = ${ws} and favorite = true order by name limit 12`;
    return {
      totals: { ...totals, locations: tree.byId.size },
      categories,
      lowStock: low.map((r) => itemDto(r, tree)),
      recent: recent.map((r) => itemDto(r, tree)),
      favorites: favorites.map((r) => itemDto(r, tree)),
      activity: yield* readActivity(sql, scope, { limit: 12 }),
    };
  });

export const saveImage = (sql: Db, scope: Scope, mime: string, data: Buffer) =>
  Effect.gen(function* () {
    const id = ulid();
    yield* sql`insert into image (id, workspace_id, mime, data) values (${id}, ${scope.workspaceId}, ${mime}, ${data})`;
    return { id };
  });

export const getImage = (sql: Db, scope: Scope, id: string) =>
  Effect.gen(function* () {
    const [row] = yield* sql<{ mime: string; data: Buffer }>`select mime, data from image where workspace_id = ${scope.workspaceId} and id = ${id}`;
    if (!row) return yield* notFound("image");
    return { mime: row.mime, data: Buffer.from(row.data).toString("base64") };
  });

// ---------------------------------------------------------------------------------------------- csv (see csv.ts)

/** Creates missing places for "A > B > C" and returns the leaf id. `index` maps normalised path → id and is mutated. */
export const ensurePlacePath = (sql: Db, scope: Scope, index: Map<string, string>, text: string, dryRun: boolean) =>
  Effect.gen(function* () {
    const parts = text
      .split(/\s*[›>/]\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) return null;
    let parent: string | null = null;
    for (let i = 0; i < parts.length; i++) {
      const key = parts
        .slice(0, i + 1)
        .join(">")
        .toLowerCase();
      let id = index.get(key);
      if (!id) {
        id = ulid();
        if (!dryRun)
          yield* sql`insert into place (id, workspace_id, name, kind, parent_id) values (${id}, ${scope.workspaceId}, ${parts[i]!}, ${i === parts.length - 1 ? "box" : "shelf"}, ${parent})`;
        index.set(key, id);
      }
      parent = id;
    }
    return parent;
  });

export const pathIndex = (tree: PlaceTree) => {
  const index = new Map<string, string>();
  for (const id of tree.byId.keys())
    index.set(
      tree
        .pathText(id)
        .toLowerCase()
        .replace(/\s*[›>/]\s*/g, ">"),
      id,
    );
  return index;
};
