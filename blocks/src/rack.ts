/**
 * Pure data model, stable-ID mutation engine, and isometric projection geometry
 * for the RackBuilder compound component.
 *
 * ID format: `<type><prefix><own-id>` where `<type>` is:
 * - `C` column
 * - `R` row (shelf)
 * - `P` partition (open shelf slot)
 * - `D` drawer (row drawer or partition drawer)
 * Example with prefix `"LFRG"`: `CLFRG01`, `RLFRG01`, `PLFRG01`, `DLFRG04`.
 */

export const RACK_MIN_WIDTH = 40;
export const RACK_MAX_WIDTH = 300;
export const RACK_MIN_HEIGHT = 40;
export const RACK_MAX_HEIGHT = 280;
export const RACK_MIN_DEPTH = 20;
export const RACK_MAX_DEPTH = 100;
export const RACK_DIM_STEP = 10;
export const RACK_MIN_COLUMNS = 1;
export const RACK_MAX_COLUMNS = 6;
export const RACK_MIN_ROWS = 1;
export const RACK_MAX_ROWS = 8;
export const RACK_MIN_PARTITIONS = 1;
export const RACK_MAX_PARTITIONS = 6;

export type RackIdKind = "C" | "R" | "P" | "D";

export interface RackPartition {
  /** Persistent unique ID (e.g. "PLFRG01" or "DLFRG04"). Preserved across unrelated edits and resaves. */
  id: string;
  /** True when this individual partition is a pull-out drawer. */
  drawer?: boolean;
}

export interface RackRow {
  /** Persistent unique row ID (e.g. "RLFRG01"). */
  id: string;
  /** True when the entire row is a single full-width drawer. */
  drawer?: boolean;
  /** Left-to-right partitions within this row (at least 1). */
  partitions: RackPartition[];
}

export interface RackColumn {
  /** Persistent unique column ID (e.g. "CLFRG01"). */
  id: string;
  /** Top-to-bottom rows (shelves) inside this column (at least 1). */
  rows: RackRow[];
}

export interface RackCounters {
  column: number;
  row: number;
  partition: number;
}

export interface RackSpec {
  version: 1;
  /** Optional prefix inserted into every generated ID: `<type><idPrefix><own-id>` (e.g. `"LFRG"` → `"PLFRG01"`). */
  idPrefix?: string;
  /** Overall rack width in cm. */
  width: number;
  /** Overall rack height in cm. */
  height: number;
  /** Overall rack depth in cm. */
  depth: number;
  /** Monotonic counters preventing ID reuse after deletions. */
  nextId: RackCounters;
  columns: RackColumn[];
}

export interface RackPartitionEntry {
  /** Persistent stable ID from RackPartition.id (e.g. `"PLFRG01"` or `"DLFRG04"`). */
  id: string;
  /** Human-readable spatial coordinate (e.g. "C1-R2-P1" or "C1-R2-D"). */
  code: string;
  columnId: string;
  rowId: string;
  /** 1-based column index (left to right). */
  column: number;
  /** 1-based row index (top to bottom). */
  row: number;
  /** 1-based partition index (left to right). */
  partition: number;
  /** True if the row or this specific partition is a drawer. */
  isDrawer: boolean;
  /** True when the entire row is a full-width drawer. */
  rowDrawer: boolean;
  /** Computed physical slot width in cm. */
  widthCm: number;
  /** Computed physical slot height in cm. */
  heightCm: number;
  /** Computed physical slot depth in cm. */
  depthCm: number;
}

export interface RackBuilderResult {
  spec: RackSpec;
  partitions: RackPartitionEntry[];
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function snapDim(value: number, min: number, max: number, step = RACK_DIM_STEP): number {
  const clamped = clamp(value, min, max);
  return Math.round(clamped / step) * step;
}

function cleanPrefix(prefix?: string): string {
  return typeof prefix === "string" ? prefix.trim() : "";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Formats a rack element ID as `<kind><prefix><own-id>`, e.g. `formatRackId("P", "LFRG", 1)` → `"PLFRG01"`. */
export function formatRackId(kind: RackIdKind, idPrefix: string | undefined, ownId: number): string {
  return `${kind}${cleanPrefix(idPrefix)}${String(ownId).padStart(2, "0")}`;
}

/** Swaps a slot's leading type code (`P` ↔ `D`) while keeping its `<prefix><own-id>` identical. */
function setSlotIdKind(id: string, idPrefix: string | undefined, drawer: boolean): string {
  const target: "P" | "D" = drawer ? "D" : "P";
  const prefix = cleanPrefix(idPrefix);
  const pattern = new RegExp(`^[PDpd]${escapeRegExp(prefix)}(\\d+)$`);
  const match = pattern.exec(id);
  if (match) return `${target}${prefix}${match[1]}`;
  // Preserve any custom/legacy ID format verbatim if it does not match `<P|D><prefix><digits>`.
  return id;
}

function extractOwnNumber(id: string, kinds: RackIdKind[], idPrefix?: string): number {
  const prefix = cleanPrefix(idPrefix);
  const kindGroup = kinds.join("");
  const exact = new RegExp(`^[${kindGroup}]${escapeRegExp(prefix)}(\\d+)$`, "i").exec(id);
  if (exact) return Number(exact[1]);
  // Also scan trailing digits on legacy/custom IDs so new IDs never collide numerically.
  const trailing = /(\d+)$/.exec(id);
  return trailing ? Number(trailing[1]) : 0;
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function createPartition(counters: RackCounters, idPrefix: string | undefined, drawer?: boolean): RackPartition {
  const id = formatRackId(drawer ? "D" : "P", idPrefix, counters.partition++);
  return drawer ? { id, drawer: true } : { id };
}

function createRow(counters: RackCounters, idPrefix: string | undefined, partitionCount = 1, drawer = false): RackRow {
  const id = formatRackId("R", idPrefix, counters.row++);
  const count = drawer ? 1 : clamp(Math.round(partitionCount), RACK_MIN_PARTITIONS, RACK_MAX_PARTITIONS);
  const partitions: RackPartition[] = [];
  for (let i = 0; i < count; i++) {
    partitions.push(createPartition(counters, idPrefix, drawer));
  }
  return drawer ? { id, drawer: true, partitions } : { id, partitions };
}

function createColumn(counters: RackCounters, idPrefix: string | undefined, rowCount = 3): RackColumn {
  const id = formatRackId("C", idPrefix, counters.column++);
  const count = clamp(Math.round(rowCount), RACK_MIN_ROWS, RACK_MAX_ROWS);
  const rows: RackRow[] = [];
  for (let i = 0; i < count; i++) {
    rows.push(createRow(counters, idPrefix, 1, false));
  }
  return { id, rows };
}

/** Creates a fresh, valid RackSpec with deterministic `<type><prefix><own-id>` identifiers. */
export function createRackSpec(options?: {
  idPrefix?: string;
  width?: number;
  height?: number;
  depth?: number;
  columns?: number;
  rowsPerColumn?: number;
}): RackSpec {
  const idPrefix = cleanPrefix(options?.idPrefix);
  const width = snapDim(options?.width ?? 140, RACK_MIN_WIDTH, RACK_MAX_WIDTH);
  const height = snapDim(options?.height ?? 180, RACK_MIN_HEIGHT, RACK_MAX_HEIGHT);
  const depth = snapDim(options?.depth ?? 40, RACK_MIN_DEPTH, RACK_MAX_DEPTH, 5);
  const colCount = clamp(Math.round(options?.columns ?? 3), RACK_MIN_COLUMNS, RACK_MAX_COLUMNS);
  const rowCount = clamp(Math.round(options?.rowsPerColumn ?? 4), RACK_MIN_ROWS, RACK_MAX_ROWS);
  const counters: RackCounters = { column: 1, row: 1, partition: 1 };
  const columns: RackColumn[] = [];
  for (let i = 0; i < colCount; i++) {
    columns.push(createColumn(counters, idPrefix, rowCount));
  }
  return {
    version: 1,
    ...(idPrefix ? { idPrefix } : {}),
    width,
    height,
    depth,
    nextId: counters,
    columns,
  };
}

/**
 * Validates and normalizes an external or reloaded RackSpec JSON while preserving
 * every existing column, row, and partition ID verbatim.
 */
export function normalizeRackSpec(
  input: Partial<RackSpec> | null | undefined,
  fallbackPrefix?: string,
): RackSpec {
  const idPrefix = cleanPrefix(input?.idPrefix ?? fallbackPrefix);
  if (!input || !Array.isArray(input.columns) || !input.columns.length) {
    return createRackSpec(idPrefix ? { idPrefix } : undefined);
  }

  let maxCol = Math.max(0, (input.nextId?.column ?? 1) - 1);
  let maxRow = Math.max(0, (input.nextId?.row ?? 1) - 1);
  let maxPart = Math.max(0, (input.nextId?.partition ?? 1) - 1);

  for (const col of input.columns) {
    if (typeof col?.id === "string") maxCol = Math.max(maxCol, extractOwnNumber(col.id, ["C"], idPrefix));
    for (const row of col?.rows ?? []) {
      if (typeof row?.id === "string") maxRow = Math.max(maxRow, extractOwnNumber(row.id, ["R"], idPrefix));
      for (const part of row?.partitions ?? []) {
        if (typeof part?.id === "string") maxPart = Math.max(maxPart, extractOwnNumber(part.id, ["P", "D"], idPrefix));
      }
    }
  }

  const counters: RackCounters = {
    column: maxCol + 1,
    row: maxRow + 1,
    partition: maxPart + 1,
  };

  const seenCols = new Set<string>();
  const seenRows = new Set<string>();
  const seenParts = new Set<string>();

  const columns: RackColumn[] = input.columns.slice(0, RACK_MAX_COLUMNS).map((rawCol) => {
    const colId = typeof rawCol?.id === "string" && rawCol.id.trim() && !seenCols.has(rawCol.id)
      ? rawCol.id
      : formatRackId("C", idPrefix, counters.column++);
    seenCols.add(colId);

    const rawRows = Array.isArray(rawCol?.rows) && rawCol.rows.length
      ? rawCol.rows.slice(0, RACK_MAX_ROWS)
      : [createRow(counters, idPrefix)];
    const rows: RackRow[] = rawRows.map((rawRow) => {
      const rowId = typeof rawRow?.id === "string" && rawRow.id.trim() && !seenRows.has(rawRow.id)
        ? rawRow.id
        : formatRackId("R", idPrefix, counters.row++);
      seenRows.add(rowId);

      const rowDrawer = Boolean(rawRow?.drawer);
      const rawParts = Array.isArray(rawRow?.partitions) && rawRow.partitions.length
        ? (rowDrawer ? rawRow.partitions.slice(0, 1) : rawRow.partitions.slice(0, RACK_MAX_PARTITIONS))
        : [createPartition(counters, idPrefix, rowDrawer)];

      const partitions: RackPartition[] = rawParts.map((rawPart) => {
        const drawer = rowDrawer || Boolean(rawPart?.drawer);
        const partId = typeof rawPart?.id === "string" && rawPart.id.trim() && !seenParts.has(rawPart.id)
          ? rawPart.id
          : formatRackId(drawer ? "D" : "P", idPrefix, counters.partition++);
        seenParts.add(partId);
        return drawer ? { id: partId, drawer: true } : { id: partId };
      });

      return rowDrawer ? { id: rowId, drawer: true, partitions } : { id: rowId, partitions };
    });

    return { id: colId, rows };
  });

  return {
    version: 1,
    ...(idPrefix ? { idPrefix } : {}),
    width: snapDim(input.width ?? 140, RACK_MIN_WIDTH, RACK_MAX_WIDTH),
    height: snapDim(input.height ?? 180, RACK_MIN_HEIGHT, RACK_MAX_HEIGHT),
    depth: snapDim(input.depth ?? 40, RACK_MIN_DEPTH, RACK_MAX_DEPTH, 5),
    nextId: counters,
    columns,
  };
}

/** Clones a RackSpec's full geometry (dimensions, columns, rows, partitions, drawers) with fresh IDs under `idPrefix`. */
export function duplicateRackSpec(spec: RackSpec, idPrefix?: string): RackSpec {
  const normalized = normalizeRackSpec(spec);
  const prefix = cleanPrefix(idPrefix ?? normalized.idPrefix);
  const counters: RackCounters = { column: 1, row: 1, partition: 1 };
  const columns: RackColumn[] = normalized.columns.map((col) => ({
    id: formatRackId("C", prefix, counters.column++),
    rows: col.rows.map((row) => ({
      id: formatRackId("R", prefix, counters.row++),
      ...(row.drawer ? { drawer: true } : {}),
      partitions: row.partitions.map((part) => {
        const isDrawer = Boolean(row.drawer || part.drawer);
        const id = formatRackId(isDrawer ? "D" : "P", prefix, counters.partition++);
        return part.drawer ? { id, drawer: true } : { id };
      }),
    })),
  }));
  return {
    version: 1,
    ...(prefix ? { idPrefix: prefix } : {}),
    width: normalized.width,
    height: normalized.height,
    depth: normalized.depth,
    nextId: counters,
    columns,
  };
}

/** Updates rack width/height/depth without touching any column, row, or partition ID. */
export function setRackDimensions(
  spec: RackSpec,
  patch: { width?: number; height?: number; depth?: number },
): RackSpec {
  const width = patch.width !== undefined ? snapDim(patch.width, RACK_MIN_WIDTH, RACK_MAX_WIDTH) : spec.width;
  const height = patch.height !== undefined ? snapDim(patch.height, RACK_MIN_HEIGHT, RACK_MAX_HEIGHT) : spec.height;
  const depth = patch.depth !== undefined ? snapDim(patch.depth, RACK_MIN_DEPTH, RACK_MAX_DEPTH, 5) : spec.depth;
  if (width === spec.width && height === spec.height && depth === spec.depth) return spec;
  return { ...spec, width, height, depth };
}

/**
 * Adjusts column count. Existing columns keep their exact objects & IDs.
 * Optional `stash` lets an interactive slider session restore columns if the user
 * drags down and immediately back up before saving.
 */
export function setRackColumnCount(
  spec: RackSpec,
  nextCount: number,
  stash?: Map<number, RackColumn>,
): RackSpec {
  const count = clamp(Math.round(nextCount), RACK_MIN_COLUMNS, RACK_MAX_COLUMNS);
  if (count === spec.columns.length) return spec;

  const counters: RackCounters = { ...spec.nextId };
  if (count < spec.columns.length) {
    if (stash) {
      for (let i = count; i < spec.columns.length; i++) {
        stash.set(i, spec.columns[i]!);
      }
    }
    return { ...spec, columns: spec.columns.slice(0, count) };
  }

  const columns = [...spec.columns];
  const defaultRows = spec.columns[spec.columns.length - 1]?.rows.length ?? 4;
  while (columns.length < count) {
    const idx = columns.length;
    const restored = stash?.get(idx);
    if (restored) {
      stash?.delete(idx);
      columns.push(restored);
    } else {
      columns.push(createColumn(counters, spec.idPrefix, defaultRows));
    }
  }
  return { ...spec, nextId: counters, columns };
}

/** Adjusts the number of rows (shelves) in a single column without affecting other columns or existing rows. */
export function setRackRowCount(
  spec: RackSpec,
  columnId: string,
  nextCount: number,
  stash?: Map<string, RackRow>,
): RackSpec {
  const count = clamp(Math.round(nextCount), RACK_MIN_ROWS, RACK_MAX_ROWS);
  const colIndex = spec.columns.findIndex((c) => c.id === columnId);
  if (colIndex < 0) return spec;
  const col = spec.columns[colIndex]!;
  if (count === col.rows.length) return spec;

  const counters: RackCounters = { ...spec.nextId };
  let rows: RackRow[];

  if (count < col.rows.length) {
    if (stash) {
      for (let i = count; i < col.rows.length; i++) {
        stash.set(`${columnId}:${i}`, col.rows[i]!);
      }
    }
    rows = col.rows.slice(0, count);
  } else {
    rows = [...col.rows];
    while (rows.length < count) {
      const idx = rows.length;
      const key = `${columnId}:${idx}`;
      const restored = stash?.get(key);
      if (restored) {
        stash?.delete(key);
        rows.push(restored);
      } else {
        rows.push(createRow(counters, spec.idPrefix, 1, false));
      }
    }
  }

  const columns = spec.columns.map((c, i) => (i === colIndex ? { ...c, rows } : c));
  return { ...spec, nextId: counters, columns };
}

/** Adjusts the number of partitions in a row, preserving IDs of surviving partitions. */
export function setRackPartitionCount(
  spec: RackSpec,
  columnId: string,
  rowId: string,
  nextCount: number,
): RackSpec {
  const count = clamp(Math.round(nextCount), RACK_MIN_PARTITIONS, RACK_MAX_PARTITIONS);
  const colIndex = spec.columns.findIndex((c) => c.id === columnId);
  if (colIndex < 0) return spec;
  const col = spec.columns[colIndex]!;
  const rowIndex = col.rows.findIndex((r) => r.id === rowId);
  if (rowIndex < 0) return spec;
  const row = col.rows[rowIndex]!;
  if (count === row.partitions.length && (!row.drawer || count === 1)) return spec;

  const counters: RackCounters = { ...spec.nextId };
  let partitions: RackPartition[];
  if (count < row.partitions.length) {
    partitions = row.partitions.slice(0, count);
  } else {
    partitions = [...row.partitions];
    while (partitions.length < count) {
      partitions.push(createPartition(counters, spec.idPrefix, false));
    }
  }

  // Splitting a row into multiple partitions exits whole-row drawer mode while preserving partition[0]'s own-id.
  const nextRow: RackRow = count > 1
    ? {
        id: row.id,
        partitions: partitions.map((p, idx) =>
          idx === 0 && row.drawer ? { id: setSlotIdKind(p.id, spec.idPrefix, false) } : p,
        ),
      }
    : row.drawer
      ? { id: row.id, drawer: true, partitions }
      : { id: row.id, partitions };

  const rows = col.rows.map((r, i) => (i === rowIndex ? nextRow : r));
  const columns = spec.columns.map((c, i) => (i === colIndex ? { ...c, rows } : c));
  return { ...spec, nextId: counters, columns };
}

/**
 * Marks or unmarks an entire row as a full-width drawer.
 * - On a 1-partition row, toggling drawer keeps its `<prefix><own-id>` and updates only the type code (`p` ↔ `d`).
 * - On a multi-partition row, collapsing into a single drawer mints a fresh `d<prefix><own-id>`.
 */
export function setRackRowDrawer(
  spec: RackSpec,
  columnId: string,
  rowId: string,
  drawer: boolean,
): RackSpec {
  const colIndex = spec.columns.findIndex((c) => c.id === columnId);
  if (colIndex < 0) return spec;
  const col = spec.columns[colIndex]!;
  const rowIndex = col.rows.findIndex((r) => r.id === rowId);
  if (rowIndex < 0) return spec;
  const row = col.rows[rowIndex]!;
  if (Boolean(row.drawer) === drawer) return spec;

  const counters: RackCounters = { ...spec.nextId };
  let nextRow: RackRow;

  if (drawer) {
    if (row.partitions.length === 1) {
      const only = row.partitions[0]!;
      nextRow = {
        id: row.id,
        drawer: true,
        partitions: [{ ...only, id: setSlotIdKind(only.id, spec.idPrefix, true), drawer: true }],
      };
    } else {
      nextRow = { id: row.id, drawer: true, partitions: [createPartition(counters, spec.idPrefix, true)] };
    }
  } else {
    nextRow = {
      id: row.id,
      partitions: row.partitions.map((p) => ({ id: setSlotIdKind(p.id, spec.idPrefix, false) })),
    };
  }

  const rows = col.rows.map((r, i) => (i === rowIndex ? nextRow : r));
  const columns = spec.columns.map((c, i) => (i === colIndex ? { ...c, rows } : c));
  return { ...spec, nextId: counters, columns };
}

/** Toggles drawer state on a single partition, updating only its type code (`p` ↔ `d`) while keeping `<prefix><own-id>`. */
export function setRackPartitionDrawer(
  spec: RackSpec,
  columnId: string,
  rowId: string,
  partitionId: string,
  drawer: boolean,
): RackSpec {
  const colIndex = spec.columns.findIndex((c) => c.id === columnId);
  if (colIndex < 0) return spec;
  const col = spec.columns[colIndex]!;
  const rowIndex = col.rows.findIndex((r) => r.id === rowId);
  if (rowIndex < 0) return spec;
  const row = col.rows[rowIndex]!;

  if (row.partitions.length === 1 && row.partitions[0]?.id === partitionId) {
    return setRackRowDrawer(spec, columnId, rowId, drawer);
  }

  const partIndex = row.partitions.findIndex((p) => p.id === partitionId);
  if (partIndex < 0) return spec;
  const part = row.partitions[partIndex]!;
  if (Boolean(part.drawer) === drawer) return spec;

  const nextPart: RackPartition = drawer
    ? { id: setSlotIdKind(part.id, spec.idPrefix, true), drawer: true }
    : { id: setSlotIdKind(part.id, spec.idPrefix, false) };

  const partitions = row.partitions.map((p, i) => (i === partIndex ? nextPart : p));
  const nextRow: RackRow = { id: row.id, partitions };
  const rows = col.rows.map((r, i) => (i === rowIndex ? nextRow : r));
  const columns = spec.columns.map((c, i) => (i === colIndex ? { ...c, rows } : c));
  return { ...spec, columns };
}

/** Flattens a RackSpec into its addressable list of partitions & drawers with stable IDs and computed dimensions. */
export function extractRackPartitions(spec: RackSpec): RackPartitionEntry[] {
  const colWidth = spec.width / Math.max(1, spec.columns.length);
  const result: RackPartitionEntry[] = [];

  spec.columns.forEach((col, cIdx) => {
    const rowHeight = spec.height / Math.max(1, col.rows.length);
    col.rows.forEach((row, rIdx) => {
      const partWidth = colWidth / Math.max(1, row.partitions.length);
      row.partitions.forEach((part, pIdx) => {
        const rowDrawer = Boolean(row.drawer);
        const isDrawer = rowDrawer || Boolean(part.drawer);
        const code = rowDrawer
          ? `C${cIdx + 1}-R${rIdx + 1}-D`
          : `C${cIdx + 1}-R${rIdx + 1}-P${pIdx + 1}`;
        result.push({
          id: part.id,
          code,
          columnId: col.id,
          rowId: row.id,
          column: cIdx + 1,
          row: rIdx + 1,
          partition: pIdx + 1,
          isDrawer,
          rowDrawer,
          widthCm: roundTenth(partWidth),
          heightCm: roundTenth(rowHeight),
          depthCm: spec.depth,
        });
      });
    });
  });

  return result;
}

/* -------------------------------------------------------------------------- */
/* Isometric Projection Engine                                                */
/* -------------------------------------------------------------------------- */

export interface IsoPoint {
  x: number;
  y: number;
}

export interface IsoProjector {
  /** Projects a 3D rack coordinate (x: 0..width, y: 0..height bottom-up, z: 0..depth front-to-back) to 2D SVG space. */
  project: (x: number, y: number, z: number) => IsoPoint;
  scale: number;
  /** Front-axis unit vector in 2D SVG space (used for width slider projection). */
  frontAxis: IsoPoint;
  /** Depth-axis unit vector in 2D SVG space. */
  depthAxis: IsoPoint;
}

const FRONT_ANGLE = (16 * Math.PI) / 180;
const DEPTH_ANGLE = (34 * Math.PI) / 180;
const COS_F = Math.cos(FRONT_ANGLE);
const SIN_F = Math.sin(FRONT_ANGLE);
const COS_D = Math.cos(DEPTH_ANGLE);
const SIN_D = Math.sin(DEPTH_ANGLE);

/**
 * Computes an auto-fitting isometric projector for the rack inside a target SVG viewBox,
 * leaving safe padding on all edges for on-canvas dimension sliders.
 */
export function createIsoProjector(
  spec: Pick<RackSpec, "width" | "height" | "depth">,
  viewWidth: number,
  viewHeight: number,
  padding = { top: 56, right: 34, bottom: 62, left: 68 },
): IsoProjector {
  const raw = (x: number, y: number, z: number): IsoPoint => ({
    x: x * COS_F + z * COS_D,
    y: x * SIN_F - z * SIN_D - y,
  });

  const corners: IsoPoint[] = [];
  for (const x of [0, spec.width]) {
    for (const y of [0, spec.height]) {
      for (const z of [0, spec.depth]) {
        corners.push(raw(x, y, z));
      }
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of corners) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const rawW = Math.max(1, maxX - minX);
  const rawH = Math.max(1, maxY - minY);
  const availW = Math.max(40, viewWidth - padding.left - padding.right);
  const availH = Math.max(40, viewHeight - padding.top - padding.bottom);
  const scale = Math.min(availW / rawW, availH / rawH);

  const offsetX = padding.left + (availW - rawW * scale) / 2 - minX * scale;
  const offsetY = padding.top + (availH - rawH * scale) / 2 - minY * scale;

  return {
    scale,
    frontAxis: { x: COS_F, y: SIN_F },
    depthAxis: { x: COS_D, y: -SIN_D },
    project: (x, y, z) => {
      const p = raw(x, y, z);
      return {
        x: Math.round((p.x * scale + offsetX) * 100) / 100,
        y: Math.round((p.y * scale + offsetY) * 100) / 100,
      };
    },
  };
}

/** Converts projected IsoPoints to an SVG polygon `points` string. */
export function isoPoly(points: IsoPoint[]): string {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}
