// Effect `Schema` definitions: decode the legacy REST request payloads (Zod) into the pure shared types.
// Defaults mirror apps/layer/src/shared/{model,dto}.ts exactly so agent payloads keep working.
import { Schema } from "effect";


// ---------------------------------------------------------------------------
// Item data payloads (validated on every write)
// ---------------------------------------------------------------------------
const color = Schema.String.pipe(Schema.maxLength(40));

export const Column = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
  pk: Schema.optional(Schema.Boolean),
  fk: Schema.optional(Schema.Struct({ entity: Schema.String, column: Schema.String })),
  nullable: Schema.optional(Schema.Boolean),
  unique: Schema.optional(Schema.Boolean),
});
export type ColumnInput = typeof Column.Type;

export const Cardinality = Schema.Literal("one", "zero_or_one", "many", "zero_or_many", "one_or_many");
export const EdgeKind = Schema.Literal("flow", "sync", "async", "data", "dep", "relation");

export const EdgeEnd = Schema.Struct({ itemId: Schema.String, handle: Schema.optional(Schema.String) });

const dataRecord = Schema.Record({ key: Schema.String, value: Schema.Unknown });

export const ShapeData = Schema.Struct({
  pack: Schema.String.pipe(Schema.optionalWith({ default: () => "basic" })),
  shape: Schema.String.pipe(Schema.optionalWith({ default: () => "rectangle" })),
  text: Schema.optional(Schema.String),
  sublabel: Schema.optional(Schema.String),
  icon: Schema.optional(Schema.String),
  fill: Schema.optional(color),
  stroke: Schema.optional(color),
  dashed: Schema.optional(Schema.Boolean),
  fontSize: Schema.optional(Schema.Number),
});

export const GroupData = Schema.Struct({
  pack: Schema.String.pipe(Schema.optionalWith({ default: () => "basic" })),
  kind: Schema.String.pipe(Schema.optionalWith({ default: () => "plain" })),
  title: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
  icon: Schema.optional(Schema.String),
  fill: Schema.optional(color),
  stroke: Schema.optional(color),
  dashed: Schema.optional(Schema.Boolean),
});

export const PoolData = Schema.Struct({ title: Schema.String.pipe(Schema.optionalWith({ default: () => "" })) });
export const LaneData = Schema.Struct({
  title: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
  fill: Schema.optional(color),
});

export const EntityData = Schema.Struct({
  name: Schema.String,
  columns: Schema.Array(Column).pipe(Schema.optionalWith({ default: () => [] })),
  color: Schema.optional(color),
});

export const EdgeData = Schema.Struct({
  from: EdgeEnd,
  to: EdgeEnd,
  label: Schema.optional(Schema.String),
  step: Schema.optional(Schema.Number.pipe(Schema.int())),
  kind: EdgeKind.pipe(Schema.optionalWith({ default: () => "flow" })),
  routing: Schema.Literal("orthogonal", "straight", "bezier").pipe(Schema.optionalWith({ default: () => "orthogonal" })),
  startCap: Schema.optional(Schema.Literal("none", "arrow", "dot")),
  endCap: Schema.optional(Schema.Literal("none", "arrow", "dot")),
  cardinality: Schema.optional(Schema.Struct({ from: Schema.optional(Cardinality), to: Schema.optional(Cardinality) })),
  stroke: Schema.optional(color),
  dashed: Schema.optional(Schema.Boolean),
});

export const StickyData = Schema.Struct({
  text: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
  color: color.pipe(Schema.optionalWith({ default: () => "#fde68a" })),
});
export const TextData = Schema.Struct({
  text: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
  fontSize: Schema.Number.pipe(Schema.optionalWith({ default: () => 16 })),
  color: Schema.optional(color),
  align: Schema.Literal("left", "center", "right").pipe(Schema.optionalWith({ default: () => "left" })),
});
export const ImageData = Schema.Struct({ assetId: Schema.String, alt: Schema.optional(Schema.String) });
export const DrawData = Schema.Struct({
  points: Schema.Array(Schema.Number).pipe(Schema.optionalWith({ default: () => [] })),
  color: color.pipe(Schema.optionalWith({ default: () => "#1e293b" })),
  width: Schema.Number.pipe(Schema.optionalWith({ default: () => 3 })),
  tool: Schema.Literal("pen", "highlighter").pipe(Schema.optionalWith({ default: () => "pen" })),
  nw: Schema.optional(Schema.Number),
  nh: Schema.optional(Schema.Number),
});

/** Per-type data schema; decodes/validates the payload and applies defaults. */
export const DATA_SCHEMAS = {
  shape: ShapeData,
  group: GroupData,
  pool: PoolData,
  lane: LaneData,
  entity: EntityData,
  edge: EdgeData,
  sticky: StickyData,
  text: TextData,
  image: ImageData,
  draw: DrawData,
} as const;

export type DataSchemaKey = keyof typeof DATA_SCHEMAS;

// ---------------------------------------------------------------------------
// Items / ops / batches
// ---------------------------------------------------------------------------
export const ItemTypeSchema = Schema.Literal("shape", "group", "pool", "lane", "entity", "edge", "sticky", "text", "image", "draw");
export const BoardKindSchema = Schema.Literal("diagram", "doc");

const NewItemBase = {
  id: Schema.optional(Schema.String),
  key: Schema.optional(Schema.NullOr(Schema.String)),
  type: ItemTypeSchema,
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  x: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  y: Schema.optionalWith(Schema.Number, { default: () => 0 }),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
  zIndex: Schema.optional(Schema.Number),
  locked: Schema.optional(Schema.Boolean),
  pinned: Schema.optional(Schema.Boolean),
  data: Schema.optionalWith(dataRecord, { default: () => ({}) as Record<string, unknown> }),
};

export const NewItem = Schema.Struct(NewItemBase);
export const ItemPatch = Schema.Struct({
  parentId: Schema.optional(Schema.NullOr(Schema.String)),
  x: Schema.optional(Schema.Number),
  y: Schema.optional(Schema.Number),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
  zIndex: Schema.optional(Schema.Number),
  locked: Schema.optional(Schema.Boolean),
  pinned: Schema.optional(Schema.Boolean),
  key: Schema.optional(Schema.NullOr(Schema.String)),
  data: Schema.optional(dataRecord),
});

export const OpSchema = Schema.Union(
  Schema.Struct({ op: Schema.Literal("create"), item: NewItem }),
  Schema.Struct({ op: Schema.Literal("update"), id: Schema.String, patch: ItemPatch, ifVersion: Schema.optional(Schema.Number.pipe(Schema.int())) }),
  Schema.Struct({ op: Schema.Literal("delete"), id: Schema.String }),
);

export const BatchRequest = Schema.Struct({
  ops: Schema.Array(OpSchema).pipe(Schema.minItems(1), Schema.maxItems(2000)),
  label: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
  clientId: Schema.optional(Schema.String.pipe(Schema.maxLength(100))),
});


// ---------------------------------------------------------------------------
// Boards
// ---------------------------------------------------------------------------
export const CreateBoard = Schema.Struct({
  name: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200)),
  kind: BoardKindSchema.pipe(Schema.optionalWith({ default: () => "diagram" })),
  description: Schema.optional(Schema.String.pipe(Schema.maxLength(2000))),
  groupId: Schema.optional(Schema.String),
  groupName: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100))),
  spaceId: Schema.optional(Schema.String),
  markdown: Schema.optional(Schema.String),
});

export const ListBoards = Schema.Struct({ spaceId: Schema.optional(Schema.String) });
/**
 * Route /boards/<id>: the gateway injects the board id as param (it takes precedence over
 * body/query fields, so a client cannot smuggle a different id). It wins over a body id.
 */
export const BoardIdInput: Schema.Schema<{ id: string }, { id?: string; param?: string }> = Schema.transform(
  Schema.Struct({ id: Schema.optional(Schema.String), param: Schema.optional(Schema.String) }),
  Schema.Struct({ id: Schema.String }),
  {
    strict: true,
    decode: (i) => ({ id: i.param ?? i.id ?? "" }),
    encode: (a) => ({ id: a.id }),
  },
);

/**
 * Route /boards/<id>/<rest>: the board-id path param composed with a request struct (body/query fields).
 * `id`/`param` are taken out of the struct, the rest is decoded by `fields` unchanged.
 */
export const withBoardId = <F extends Schema.Struct.Fields>(fields: F) =>
  Schema.transform(
    Schema.Struct({ ...fields, id: Schema.optional(Schema.String), param: Schema.optional(Schema.String) }),
    Schema.Struct({ id: Schema.String, ...fields }),
    {
      strict: false,
      decode: ({ id, param, ...rest }: any) => ({ id: param ?? id ?? "", ...rest }),
      encode: (a: any) => ({ ...a }),
    },
  );

/** Route /boards/<id>/items/<itemId>: the gateway injects board id as param, item id as param2. */
export const BoardItemIdInput: Schema.Schema<{ id: string; itemId: string }, { id?: string; itemId?: string; param?: string; param2?: string }> =
  Schema.transform(
    Schema.Struct({ id: Schema.optional(Schema.String), itemId: Schema.optional(Schema.String), param: Schema.optional(Schema.String), param2: Schema.optional(Schema.String) }),
    Schema.Struct({ id: Schema.String, itemId: Schema.String }),
    {
      strict: true,
      decode: (i) => ({ id: i.param ?? i.id ?? "", itemId: i.param2 ?? i.itemId ?? "" }),
      encode: (a) => ({ id: a.id, itemId: a.itemId }),
    },
  );

/** Route /boards/<id>/events/<seq>/undo: the gateway injects board id as param, seq as param2. */
export const BoardEventInput: Schema.Schema<{ id: string; seq: number }, { id?: string; seq?: number | string; param?: string; param2?: string }> =
  Schema.transform(
    Schema.Struct({ id: Schema.optional(Schema.String), seq: Schema.optional(Schema.Union(Schema.Number, Schema.String)), param: Schema.optional(Schema.String), param2: Schema.optional(Schema.String) }),
    Schema.Struct({ id: Schema.String, seq: Schema.Number }),
    {
      strict: true,
      decode: (i) => {
        const raw = i.param2 ?? i.seq;
        const seq = typeof raw === "number" ? raw : Number(raw ?? 0);
        if (!Number.isInteger(seq) || seq <= 0) throw new Error("seq must be a positive integer");
        return { id: i.param ?? i.id ?? "", seq };
      },
      encode: (a) => ({ id: a.id, seq: a.seq }),
    },
  );
export const UpdateBoard = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String.pipe(Schema.minLength(1), Schema.maxLength(200))),
  description: Schema.optional(Schema.String.pipe(Schema.maxLength(2000))),
});
export const IdInput = Schema.Struct({ id: Schema.String });
export const ListItemsInput = Schema.transform(
  Schema.Struct({ id: Schema.optional(Schema.String), type: Schema.optional(Schema.String), parentId: Schema.optional(Schema.String), param: Schema.optional(Schema.String) }),
  Schema.Struct({ id: Schema.String, type: Schema.optional(Schema.String), parentId: Schema.optional(Schema.String) }),
  { strict: true, decode: (i) => ({ id: i.param ?? i.id ?? "", type: i.type, parentId: i.parentId }), encode: (a) => ({ ...a }) },
);
export const CreateItems = Schema.transform(
  Schema.Struct({
    id: Schema.optional(Schema.String),
    param: Schema.optional(Schema.String),
    items: Schema.Array(NewItem).pipe(Schema.minItems(1), Schema.maxItems(2000)),
    label: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
  }),
  Schema.Struct({ id: Schema.String, items: Schema.Array(NewItem).pipe(Schema.minItems(1), Schema.maxItems(2000)), label: Schema.optional(Schema.String) }),
  { strict: true, decode: (i) => ({ id: i.param ?? i.id ?? "", items: i.items, label: i.label }), encode: (a: any) => ({ ...a }) },
);
export const PatchItemInput = Schema.transform(
  Schema.Struct({
    ...ItemPatch.fields,
    id: Schema.optional(Schema.String),
    param: Schema.optional(Schema.String),
    itemId: Schema.optional(Schema.String),
    param2: Schema.optional(Schema.String),
    ifVersion: Schema.optional(Schema.Number),
    label: Schema.optional(Schema.String),
  }),
  Schema.Struct({ ...ItemPatch.fields, id: Schema.String, itemId: Schema.String, ifVersion: Schema.optional(Schema.Number), label: Schema.optional(Schema.String) }),
  {
    strict: true,
    decode: (i) => ({ ...i, id: i.param ?? i.id ?? "", itemId: i.param2 ?? i.itemId ?? "" }),
    encode: (a) => ({ ...a }),
  },
);
export const DeleteItemInput = Schema.transform(
  Schema.Struct({ id: Schema.optional(Schema.String), param: Schema.optional(Schema.String), itemId: Schema.optional(Schema.String), param2: Schema.optional(Schema.String) }),
  Schema.Struct({ id: Schema.String, itemId: Schema.String }),
  { strict: true, decode: (i) => ({ id: i.param ?? i.id ?? "", itemId: i.param2 ?? i.itemId ?? "" }), encode: (a) => ({ ...a }) },
);
export const EventsInput = Schema.transform(
  Schema.Struct({ id: Schema.optional(Schema.String), param: Schema.optional(Schema.String), since: Schema.optional(Schema.Union(Schema.Number, Schema.String)) }),
  Schema.Struct({ id: Schema.String, since: Schema.Number }),
  {
    strict: true,
    decode: (i) => {
      const raw = i.since;
      const since = raw === undefined ? 0 : typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(since) || since < 0) throw new Error("since must be a non-negative number");
      return { id: i.param ?? i.id ?? "", since };
    },
    encode: (a) => ({ ...a }),
  },
);
export const UndoInput = Schema.Struct({ id: Schema.String, seq: Schema.Number });

// ---------------------------------------------------------------------------
// Doc boards
// ---------------------------------------------------------------------------
export const PutDoc = Schema.transform(
  Schema.Struct({
    id: Schema.optional(Schema.String),
    param: Schema.optional(Schema.String),
    markdown: Schema.String.pipe(Schema.maxLength(2_000_000)),
  ifVersion: Schema.optional(Schema.Number),
  label: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
  }),
  Schema.Struct({ id: Schema.String, markdown: Schema.String, ifVersion: Schema.optional(Schema.Number), label: Schema.optional(Schema.String) }),
  { strict: true, decode: (i) => ({ id: i.param ?? i.id ?? "", markdown: i.markdown, ifVersion: i.ifVersion, label: i.label }), encode: (a) => ({ ...a }) },
);

export const DocOp = Schema.Union(
  Schema.Struct({ op: Schema.Literal("append"), markdown: Schema.String }),
  Schema.Struct({ op: Schema.Literal("prepend"), markdown: Schema.String }),
  Schema.Struct({ op: Schema.Literal("replace_section"), heading: Schema.String, markdown: Schema.String }),
  Schema.Struct({ op: Schema.Literal("replace"), find: Schema.String, with: Schema.String, all: Schema.optional(Schema.Boolean) }),
);

export const PatchDoc = Schema.transform(
  Schema.Struct({
    id: Schema.optional(Schema.String),
    param: Schema.optional(Schema.String),
    ops: Schema.Array(DocOp).pipe(Schema.minItems(1)),
    ifVersion: Schema.optional(Schema.Number),
    label: Schema.optional(Schema.String.pipe(Schema.maxLength(200))),
  }),
  Schema.Struct({ id: Schema.String, ops: Schema.Array(DocOp), ifVersion: Schema.optional(Schema.Number), label: Schema.optional(Schema.String) }),
  { strict: true, decode: (i) => ({ id: i.param ?? i.id ?? "", ops: i.ops, ifVersion: i.ifVersion, label: i.label }), encode: (a) => ({ ...a }) },
);

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------
const key = Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100));
const direction = Schema.Literal("LR", "TB", "RL", "BT").pipe(Schema.optionalWith({ default: () => "LR" }));
const mode = Schema.Literal("merge", "replace").pipe(Schema.optionalWith({ default: () => "merge" }));
const label = Schema.optional(Schema.String.pipe(Schema.maxLength(200)));
const origin = Schema.optional(Schema.Struct({ x: Schema.Number, y: Schema.Number }));
const relayout = Schema.optional(Schema.Boolean);

export const DiagramRequest = Schema.Struct({
  mode,
  direction,
  label,
  relayout,
  origin,
  groups: Schema.Array(
    Schema.Struct({
      key,
      title: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
      style: Schema.optional(Schema.String),
      parent: Schema.optional(key),
      icon: Schema.optional(Schema.String),
    }),
  ).pipe(Schema.optionalWith({ default: () => [] })),
  nodes: Schema.Array(
    Schema.Struct({
      key,
      label: Schema.String,
      sublabel: Schema.optional(Schema.String),
      shape: Schema.optional(Schema.String),
      pack: Schema.optional(Schema.String),
      icon: Schema.optional(Schema.String),
      parent: Schema.optional(key),
      fill: Schema.optional(Schema.String),
      stroke: Schema.optional(Schema.String),
    }),
  ).pipe(Schema.optionalWith({ default: () => [] })),
  edges: Schema.Array(
    Schema.Struct({
      key: Schema.optional(key),
      from: key,
      to: key,
      label: Schema.optional(Schema.String),
      step: Schema.optional(Schema.Number.pipe(Schema.int())),
      kind: Schema.optional(EdgeKind),
      routing: Schema.optional(Schema.Literal("orthogonal", "straight", "bezier")),
      dashed: Schema.optional(Schema.Boolean),
      bidirectional: Schema.optional(Schema.Boolean),
    }),
  ).pipe(Schema.optionalWith({ default: () => [] })),
});

export const ErdRequest = Schema.Struct({
  mode,
  direction,
  label,
  relayout,
  origin,
  entities: Schema.Array(
    Schema.Struct({
      key,
      name: Schema.optional(Schema.String),
      color: Schema.optional(Schema.String),
      columns: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          type: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
          pk: Schema.optional(Schema.Boolean),
          fk: Schema.optional(Schema.String),
          nullable: Schema.optional(Schema.Boolean),
          unique: Schema.optional(Schema.Boolean),
        }),
      ).pipe(Schema.optionalWith({ default: () => [] })),
    }),
  ).pipe(Schema.minItems(1)),
  relations: Schema.Array(
    Schema.Struct({
      from: Schema.String,
      to: Schema.String,
      label: Schema.optional(Schema.String),
      cardinality: Schema.optional(
        Schema.Struct({ from: Schema.optional(Cardinality), to: Schema.optional(Cardinality) }),
      ),
    }),
  ).pipe(Schema.optionalWith({ default: () => [] })),
});

export const ProcessRequest = Schema.Struct({
  mode,
  label,
  origin,
  title: Schema.String.pipe(Schema.optionalWith({ default: () => "" })),
  lanes: Schema.Array(Schema.Struct({ key, title: Schema.String.pipe(Schema.optionalWith({ default: () => "" })) })).pipe(Schema.minItems(1)),
  steps: Schema.Array(
    Schema.Struct({
      key,
      lane: key,
      label: Schema.String,
      shape: Schema.optional(Schema.String),
      pack: Schema.optional(Schema.String),
    }),
  ).pipe(Schema.minItems(1)),
  flows: Schema.Array(Schema.Struct({ from: key, to: key, label: Schema.optional(Schema.String) })).pipe(
    Schema.optionalWith({ default: () => [] }),
  ),
});

export const MermaidRequest = Schema.Struct({
  source: Schema.String.pipe(Schema.minLength(1), Schema.maxLength(100_000)),
  mode,
  direction: Schema.optional(Schema.Literal("LR", "TB", "RL", "BT")),
  label,
  origin,
});

export const LayoutRequest = Schema.Struct({
  direction,
  groupId: Schema.optional(Schema.String),
  includePinned: Schema.optionalWith(Schema.Boolean, { default: () => false }),
  label,
});

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------
export const SearchIcons = Schema.Struct({
  q: Schema.String,
  set: Schema.optional(Schema.Literal("logos", "gcp", "carbon", "mdi")),
  limit: Schema.optionalWith(Schema.Number.pipe(Schema.int(), Schema.clamp(1, 100)), { default: () => 20 }),
});

