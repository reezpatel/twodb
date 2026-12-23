import { Effect } from "effect";
import { PluginDatabase } from "@twodb/plugin-sdk/server";
import { decode, badRequest, fail, safe } from "./errors.js";
import { scope } from "./scope.js";
import { formatCode } from "./codes.js";
import { CSV_HEADERS, headerKey, parseCsv, toCsv } from "./csv.js";
import * as D from "./domain.js";
import * as repo from "./repository.js";

/** Every handler takes `input: unknown`, decodes it and derives the workspace from the invocation (never the payload). */
const handler =
  <A, I, R>(
    schema: import("effect").Schema.Schema<A, I> | null,
    run: (sql: import("@effect/sql/SqlClient").SqlClient, sc: import("./scope.js").Scope, input: A) => Effect.Effect<unknown, any, R>,
  ) =>
  (input: unknown) =>
    safe(
      Effect.gen(function* () {
        const body = schema ? yield* decode(schema, input ?? {}) : (undefined as A);
        return yield* run(yield* PluginDatabase, yield* scope, body);
      }),
    );

const withItem = (sql: import("@effect/sql/SqlClient").SqlClient, sc: import("./scope.js").Scope, id: string) =>
  Effect.gen(function* () {
    const row = yield* repo.getItemRow(sql, sc, id);
    return repo.itemDto(row, yield* repo.loadTree(sql, sc));
  });

export const handlers = {
  "stats.get": handler(null, (sql, sc) => repo.stats(sql, sc)),

  // --- items ---
  "items.list": handler(D.ListItemsInput, (sql, sc, f) => repo.listItems(sql, sc, f).pipe(Effect.map((items) => ({ items })))),
  "items.get": handler(D.IdInput, (sql, sc, b) => repo.getItem(sql, sc, b.id)),
  "items.create": handler(D.CreateItemInput, (sql, sc, b) => Effect.flatMap(repo.createItem(sql, sc, b), (id) => withItem(sql, sc, id))),
  "items.update": handler(D.UpdateItemInput, (sql, sc, b) => Effect.flatMap(repo.updateItem(sql, sc, b), (id) => withItem(sql, sc, id))),
  "items.delete": handler(D.IdInput, (sql, sc, b) => repo.deleteItem(sql, sc, b.id)),
  "items.adjust": handler(D.AdjustInput, (sql, sc, b) => Effect.flatMap(repo.adjustQuantity(sql, sc, b.id, b), (id) => withItem(sql, sc, id))),
  "items.move": handler(D.MoveItemsInput, (sql, sc, b) => repo.moveItems(sql, sc, b.itemIds, b.locationId).pipe(Effect.map((moved) => ({ moved })))),
  "tags.list": handler(null, (sql, sc) => repo.listTags(sql, sc)),

  // --- places ---
  "places.list": handler(null, (sql, sc) => repo.listPlaces(sql, sc)),
  "places.get": handler(D.IdInput, (sql, sc, b) => repo.getPlace(sql, sc, b.id)),
  "places.create": handler(D.CreatePlaceInput, (sql, sc, b) => repo.createPlace(sql, sc, b)),
  "places.update": handler(D.UpdatePlaceInput, (sql, sc, b) => repo.updatePlace(sql, sc, b)),
  "places.delete": handler(D.DeletePlaceInput, (sql, sc, b) => repo.deletePlace(sql, sc, b.id, b.contents)),

  // --- label codes ---
  "codes.generate": handler(D.GenerateCodesInput, (sql, sc, b) =>
    repo
      .generateCodes(sql, sc, b.count, { note: b.note })
      .pipe(
        Effect.map(({ batchId, codes }) => ({
          batchId,
          codes: codes.map((code) => ({ code, display: formatCode(code) })),
          reissueWindowDays: repo.REISSUE_WINDOW_DAYS,
        })),
      ),
  ),
  "codes.next": handler(null, (sql, sc) => repo.nextCode(sql, sc)),
  "codes.batches": handler(null, (sql, sc) => repo.batchesOverview(sql, sc)),
  "codes.batch": handler(D.IdInput, (sql, sc, b) => repo.getBatch(sql, sc, b.id)),
  "resolve.code": handler(D.ResolveInput, (sql, sc, b) => repo.resolveCode(sql, sc, b.code)),

  // --- activity + images ---
  "activity.list": handler(D.ActivityInput, (sql, sc, b) =>
    repo.readActivity(sql, sc, { target: b.target, before: b.before, limit: b.limit ?? 50 }).pipe(Effect.map((entries) => ({ entries }))),
  ),
  "images.upload": handler(D.UploadImageInput, (sql, sc, b) =>
    Effect.gen(function* () {
      const data = Buffer.from(b.data, "base64");
      if (!data.length) return yield* badRequest("empty_body");
      if (data.length > D.MAX_IMAGE_BYTES) return yield* fail("image_too_large", "image_too_large");
      return yield* repo.saveImage(sql, sc, b.mime, data);
    }),
  ),
  "images.get": handler(D.IdInput, (sql, sc, b) => repo.getImage(sql, sc, b.id)),

  // --- csv ---
  "csv.export": handler(null, (sql, sc) =>
    Effect.gen(function* () {
      const items = yield* repo.listItems(sql, sc, {});
      const rows = [
        CSV_HEADERS,
        ...items.map((i) => [
          i.name,
          i.code ? formatCode(i.code) : "",
          i.category,
          i.quantity,
          i.unit,
          i.minQuantity,
          i.locationPath.map((c) => c.name).join(" > "),
          i.tags.join("; "),
          i.barcodes.join("; "),
          i.mpn,
          i.manufacturer,
          i.supplier,
          i.unitCost,
          i.purchaseUrl,
          i.datasheetUrl,
          i.description,
          i.notes,
          Object.entries(i.specs)
            .map(([k, v]) => `${k}=${v}`)
            .join("; "),
        ]),
      ];
      return { filename: `repack-${new Date().toISOString().slice(0, 10)}.csv`, csv: toCsv(rows) };
    }),
  ),
  "csv.import": handler(D.ImportCsvInput, (sql, sc, body) =>
    Effect.gen(function* () {
      const table = parseCsv(body.csv);
      if (table.length < 2) return yield* badRequest("empty_csv");
      const header = table[0]!.map(headerKey);
      if (!header.includes("name")) return yield* badRequest("name_column_required");
      const dryRun = !!body.dryRun;
      const index = repo.pathIndex(yield* repo.loadTree(sql, sc));
      const errors: { row: number; error: string }[] = [];
      let created = 0;
      const num = (v?: string) => (v ? Number(v.replace(/[^0-9.\-]/g, "")) : undefined);
      const list = (v?: string) =>
        v
          ? v
              .split(/[;,|]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
      for (let r = 1; r < table.length; r++) {
        const rec: Record<string, string> = {};
        header.forEach((k, i) => k && (rec[k] = (table[r]![i] ?? "").trim()));
        if (!rec.name) {
          errors.push({ row: r + 1, error: "missing name" });
          continue;
        }
        const row = Effect.gen(function* () {
          const input = {
            name: rec.name!,
            code: rec.code || undefined,
            category: rec.category?.toLowerCase().replace(/[^a-z_]/g, "_") || undefined,
            quantity: num(rec.quantity),
            unit: rec.unit || undefined,
            minQuantity: num(rec.minQuantity) ?? null,
            locationId: rec.location ? yield* repo.ensurePlacePath(sql, sc, index, rec.location, dryRun) : null,
            tags: list(rec.tags),
            barcodes: list(rec.barcodes),
            mpn: rec.mpn,
            manufacturer: rec.manufacturer,
            supplier: rec.supplier,
            unitCost: num(rec.unitCost) ?? null,
            purchaseUrl: rec.purchaseUrl,
            datasheetUrl: rec.datasheetUrl,
            description: rec.description,
            notes: rec.notes,
            specs: rec.specs
              ? Object.fromEntries(
                  rec.specs
                    .split(";")
                    .map((kv) => kv.split("=").map((s) => s.trim()))
                    .filter((kv) => kv.length === 2 && kv[0]),
                )
              : undefined,
          };
          for (const k of ["quantity", "unitCost", "minQuantity"] as const)
            if (Number.isNaN(input[k] as number)) return yield* badRequest("bad_number", `bad number in ${k}`);
          if (!dryRun) yield* repo.createItem(sql, sc, input as D.CreateItem);
        });
        const result = yield* Effect.either(row);
        if (result._tag === "Right") created++;
        else errors.push({ row: r + 1, error: (result.left as { code?: string; message?: string }).code ?? "failed" });
      }
      if (!dryRun && created)
        yield* repo.logActivity(sql, sc, {
          targetKind: "item",
          targetId: "import",
          targetName: `CSV import (${created} items)`,
          action: "imported",
          detail: { created, errors: errors.length },
        });
      return { created, errors, dryRun, columns: header };
    }),
  ),
};
