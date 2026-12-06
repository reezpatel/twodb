import { Schema } from "effect";

// Wire inputs (the UI re-declares the matching output types in src/ui/lib/types.ts).

const Id = Schema.String.pipe(Schema.minLength(1));
const Str = (max: number) => Schema.Trim.pipe(Schema.maxLength(max));
const Qty = Schema.Number.pipe(Schema.finite(), Schema.greaterThanOrEqualTo(0));
const NullStr = Schema.NullOr(Schema.String);

/** Wraps every field of a record in `Schema.optional` (patch semantics). */
const optional = <F extends Record<string, Schema.Schema.All>>(fields: F) =>
  Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, Schema.optional(v)])) as { [K in keyof F]: Schema.optional<F[K]> };

const itemFields = {
  name: Str(200).pipe(Schema.minLength(1)),
  description: Str(4000),
  category: Str(40),
  quantity: Qty,
  unit: Str(20),
  minQuantity: Schema.NullOr(Qty),
  locationId: NullStr,
  /** Our label code (scanned off a pre-printed sticker or typed). */
  code: NullStr,
  /** true → pull a fresh code from the pool when `code` is empty. */
  autoCode: Schema.Boolean,
  tags: Schema.Array(Str(40).pipe(Schema.minLength(1))).pipe(Schema.maxItems(50)),
  barcodes: Schema.Array(Str(512).pipe(Schema.minLength(1))).pipe(Schema.maxItems(20)),
  specs: Schema.Record({ key: Schema.String.pipe(Schema.maxLength(60)), value: Schema.String.pipe(Schema.maxLength(500)) }),
  imageIds: Schema.Array(Schema.String).pipe(Schema.maxItems(20)),
  mpn: Str(120),
  manufacturer: Str(120),
  supplier: Str(120),
  unitCost: Schema.NullOr(Qty),
  purchaseUrl: Str(2000),
  datasheetUrl: Str(2000),
  notes: Str(10000),
  favorite: Schema.Boolean,
};

/** Create: only `name` is required. */
export const CreateItemInput = Schema.Struct({ ...optional(itemFields), name: itemFields.name });
export const UpdateItemInput = Schema.Struct({ id: Id, ...optional(itemFields) });
export type CreateItem = typeof CreateItemInput.Type;
export type UpdateItem = typeof UpdateItemInput.Type;

export const ListItemsInput = Schema.Struct({
  q: Schema.optional(Schema.String),
  category: Schema.optional(Schema.String),
  locationId: Schema.optional(Schema.String),
  recursive: Schema.optional(Schema.Boolean),
  tag: Schema.optional(Schema.String),
  low: Schema.optional(Schema.Boolean),
  unplaced: Schema.optional(Schema.Boolean),
  favorite: Schema.optional(Schema.Boolean),
  sort: Schema.optional(Schema.Literal("name", "updated", "created", "quantity")),
  limit: Schema.optional(Schema.Number.pipe(Schema.int(), Schema.between(1, 5000))),
});
export type ItemFilters = typeof ListItemsInput.Type;

export const IdInput = Schema.Struct({ id: Id });
export const AdjustInput = Schema.Struct({
  id: Id,
  delta: Schema.optional(Schema.Number.pipe(Schema.finite())),
  set: Schema.optional(Qty),
  reason: Schema.optional(Schema.String.pipe(Schema.maxLength(500))),
});
export const MoveItemsInput = Schema.Struct({
  itemIds: Schema.Array(Schema.String).pipe(Schema.minItems(1), Schema.maxItems(1000)),
  locationId: NullStr,
});

const placeFields = {
  name: Str(200).pipe(Schema.minLength(1)),
  kind: Str(30),
  parentId: NullStr,
  description: Schema.String.pipe(Schema.maxLength(4000)),
  color: Schema.NullOr(Schema.String.pipe(Schema.maxLength(30))),
  imageId: NullStr,
  code: NullStr,
  autoCode: Schema.Boolean,
};
export const CreatePlaceInput = Schema.Struct({ ...optional(placeFields), name: placeFields.name });
export const UpdatePlaceInput = Schema.Struct({ id: Id, ...optional(placeFields) });
export const DeletePlaceInput = Schema.Struct({ id: Id, contents: Schema.optional(Schema.Literal("parent")) });
export type CreatePlace = typeof CreatePlaceInput.Type;
export type UpdatePlace = typeof UpdatePlaceInput.Type;

export const MAX_BATCH = 1000;
export const GenerateCodesInput = Schema.Struct({
  count: Schema.Number.pipe(Schema.int(), Schema.between(1, MAX_BATCH)),
  note: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
});
export const ResolveInput = Schema.Struct({ code: Schema.String.pipe(Schema.minLength(1)) });
export const ActivityInput = Schema.Struct({
  target: Schema.optional(Schema.String),
  before: Schema.optional(Schema.String),
  limit: Schema.optional(Schema.Number.pipe(Schema.int())),
});

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const UploadImageInput = Schema.Struct({
  mime: Schema.String.pipe(Schema.pattern(/^image\/[a-z0-9.+-]+$/i)),
  /** Base64 body (client re-encodes to ≤1600px WebP/JPEG first). */
  data: Schema.String.pipe(Schema.minLength(1)),
});
export const ImportCsvInput = Schema.Struct({ csv: Schema.String.pipe(Schema.maxLength(5_000_000)), dryRun: Schema.optional(Schema.Boolean) });
