import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Layers,
  PanelBottomClose,
  Pencil,
  RotateCcw,
  Save,
} from "lucide-react";
import { Badge } from "../src/badge";
import { IconButton } from "../src/icon-button";
import { cn } from "../src/utils";
import {
  createIsoProjector,
  createRackSpec,
  extractRackPartitions,
  isoPoly,
  normalizeRackSpec,
  RACK_DIM_STEP,
  RACK_MAX_COLUMNS,
  RACK_MAX_DEPTH,
  RACK_MAX_HEIGHT,
  RACK_MAX_PARTITIONS,
  RACK_MAX_ROWS,
  RACK_MAX_WIDTH,
  RACK_MIN_COLUMNS,
  RACK_MIN_DEPTH,
  RACK_MIN_HEIGHT,
  RACK_MIN_PARTITIONS,
  RACK_MIN_ROWS,
  RACK_MIN_WIDTH,
  setRackColumnCount,
  setRackDimensions,
  setRackPartitionCount,
  setRackPartitionDrawer,
  setRackRowCount,
  setRackRowDrawer,
  type IsoPoint,
  type RackBuilderResult,
  type RackColumn,
  type RackPartitionEntry,
  type RackRow,
  type RackSpec,
} from "../src/rack";

export type {
  RackBuilderResult,
  RackColumn,
  RackCounters,
  RackIdKind,
  RackPartition,
  RackPartitionEntry,
  RackRow,
  RackSpec,
} from "../src/rack";
export {
  createRackSpec,
  duplicateRackSpec,
  extractRackPartitions,
  formatRackId,
  normalizeRackSpec,
} from "../src/rack";

export type RackBuilderStep = "frame" | "columns" | "review";
type ColumnDrillLevel = "overview" | "column" | "row";

export interface RackBuilderProps extends Omit<React.ComponentProps<"section">, "defaultValue" | "onChange" | "title"> {
  /** Heading / accessible landmark name. */
  title?: string;
  /** Optional prefix for all generated IDs: `<C|R|P|D><idPrefix><own-id>` (e.g. `"LFRG"` → `"PLFRG01"`). */
  idPrefix?: string;
  /** Controlled rack specification JSON. */
  value?: RackSpec;
  /** Initial rack specification JSON when uncontrolled (e.g. reloading a previously saved rack). */
  defaultValue?: RackSpec;
  /** Initial wizard step. Defaults to `"frame"`. */
  defaultStep?: RackBuilderStep;
  /** Called whenever the rack specification or partition list changes. */
  onChange?: (result: RackBuilderResult) => void;
  /** Called when the user clicks Save on the output step. */
  onSave?: (result: RackBuilderResult) => void;
  /** Label for the save button when `onSave` is supplied. */
  saveLabel?: string;
}

const VIEW_W = 440;
const VIEW_H = 360;

// Fixed architectural slider rails inside the SVG viewBox so dragging never fights auto-scaling.
const HEIGHT_RAIL = { x: 30, top: 64, bottom: 286 };
const WIDTH_RAIL = { x1: 76, y1: 314, x2: 278, y2: 342 };
const DEPTH_RAIL = { x1: 358, y1: 286, x2: 414, y2: 248 };
const COL_RAIL = { x1: 92, x2: 312, y: 24 };
const ROWS_RAIL = { x: 34, top: 64, bottom: 296 };
const PARTS_RAIL = { x1: 78, x2: 308, y: 28 };

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(t: number): number {
  return Math.min(1, Math.max(0, t));
}

function clientToSvg(svg: SVGSVGElement, clientX: number, clientY: number): IsoPoint {
  const rect = svg.getBoundingClientRect();
  if (!rect.width || !rect.height) return { x: 0, y: 0 };
  const scale = Math.min(rect.width / VIEW_W, rect.height / VIEW_H);
  const renderedW = VIEW_W * scale;
  const renderedH = VIEW_H * scale;
  const padX = (rect.width - renderedW) / 2;
  const padY = (rect.height - renderedH) / 2;
  return {
    x: (clientX - rect.left - padX) / scale,
    y: (clientY - rect.top - padY) / scale,
  };
}

/**
 * Window-backed pointer + touch drag session for SVG on-canvas sliders.
 * Tracks smoothly even when a finger leaves the slider rail or SVG bounds,
 * avoids React state lag on initial moves, and prevents scroll hijacking on touch devices.
 */
function useRackSliderDrag<Axis extends string>(
  onMove: (axis: Axis, clientX: number, clientY: number) => void,
) {
  const [dragging, setDragging] = React.useState<Axis | null>(null);
  const activeRef = React.useRef<{ axis: Axis; pointerId: number } | null>(null);
  const onMoveRef = React.useRef(onMove);
  onMoveRef.current = onMove;
  const cleanupRef = React.useRef<(() => void) | null>(null);

  const stop = React.useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    activeRef.current = null;
    setDragging(null);
  }, []);

  React.useEffect(() => () => { cleanupRef.current?.(); }, []);

  const start = React.useCallback(
    (axis: Axis) => (event: React.PointerEvent<SVGGElement>) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      cleanupRef.current?.();

      const pointerId = event.pointerId;
      const target = event.currentTarget;
      activeRef.current = { axis, pointerId };
      setDragging(axis);
      onMoveRef.current(axis, event.clientX, event.clientY);

      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Window listeners below handle tracking across the whole viewport.
      }

      const handlePointerMove = (e: PointerEvent) => {
        const cur = activeRef.current;
        if (!cur || e.pointerId !== cur.pointerId) return;
        e.preventDefault();
        onMoveRef.current(cur.axis, e.clientX, e.clientY);
      };

      const handleTouchMove = (e: TouchEvent) => {
        const cur = activeRef.current;
        if (!cur) return;
        e.preventDefault();
        const touch = e.touches[0];
        if (touch) onMoveRef.current(cur.axis, touch.clientX, touch.clientY);
      };

      const handlePointerEnd = (e: PointerEvent) => {
        const cur = activeRef.current;
        if (!cur || e.pointerId !== cur.pointerId) return;
        try {
          if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
        } catch {
          // Ignore if target lost capture or unmounted.
        }
        stop();
      };

      const handleTouchEnd = () => {
        if (!activeRef.current) return;
        stop();
      };

      window.addEventListener("pointermove", handlePointerMove, { passive: false });
      window.addEventListener("pointerup", handlePointerEnd);
      window.addEventListener("pointercancel", handlePointerEnd);
      window.addEventListener("touchmove", handleTouchMove, { passive: false });
      window.addEventListener("touchend", handleTouchEnd);
      window.addEventListener("touchcancel", handleTouchEnd);

      cleanupRef.current = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerEnd);
        window.removeEventListener("pointercancel", handlePointerEnd);
        window.removeEventListener("touchmove", handleTouchMove);
        window.removeEventListener("touchend", handleTouchEnd);
        window.removeEventListener("touchcancel", handleTouchEnd);
      };
    },
    [stop],
  );

  return { dragging, start };
}

/**
 * Interactive mobile-first isometric rack builder.
 * Step 1 (Frame): drag Height, Width, Depth, and Columns directly on the isometric rack.
 * Step 2 (Columns): pick a column → Edit into zoomed Column Editor (on-canvas Rows slider) →
 *   pick a row → Edit into zoomed Row Editor (on-canvas Partitions slider + drawer toggles).
 * Step 3 (Output): inspect persistent-ID partitions and copy/reload RackSpec JSON.
 */
export function RackBuilder({
  title = "Rack builder",
  idPrefix,
  value: controlledValue,
  defaultValue,
  defaultStep = "frame",
  onChange,
  onSave,
  saveLabel = "Save rack",
  className,
  ...props
}: RackBuilderProps) {
  const isControlled = controlledValue !== undefined;
  const [internalSpec, setInternalSpec] = React.useState<RackSpec>(() =>
    defaultValue ? normalizeRackSpec(defaultValue, idPrefix) : createRackSpec({ idPrefix }),
  );
  const spec = React.useMemo(
    () => (isControlled ? normalizeRackSpec(controlledValue, idPrefix) : internalSpec),
    [isControlled, controlledValue, internalSpec, idPrefix],
  );

  // Non-persisted session stashes so dragging a slider down and immediately back up restores IDs.
  const columnStash = React.useRef<Map<number, RackColumn>>(new Map());
  const rowStash = React.useRef<Map<string, RackRow>>(new Map());
  // Snapshot taken when entering Column Editor so "Revert" restores the column cleanly.
  const columnSnapshot = React.useRef<RackSpec | null>(null);

  const [step, setStep] = React.useState<RackBuilderStep>(defaultStep);
  const [drill, setDrill] = React.useState<ColumnDrillLevel>("overview");
  const [selectedColId, setSelectedColId] = React.useState<string>(() => spec.columns[0]?.id ?? "");
  const [selectedRowId, setSelectedRowId] = React.useState<string | null>(null);
  const [selectedPartId, setSelectedPartId] = React.useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = React.useState<"all" | "partitions" | "drawers">("all");
  const [savedNotice, setSavedNotice] = React.useState(false);

  const partitions = React.useMemo(() => extractRackPartitions(spec), [spec]);
  const drawerCount = React.useMemo(() => partitions.filter((p) => p.isDrawer).length, [partitions]);
  const openPartitionCount = partitions.length - drawerCount;

  const commit = React.useCallback(
    (next: RackSpec) => {
      if (next === spec) return;
      if (!isControlled) setInternalSpec(next);
      onChange?.({ spec: next, partitions: extractRackPartitions(next) });
    },
    [spec, isControlled, onChange],
  );

  // Keep active references valid as structure changes.
  const activeCol = spec.columns.find((c) => c.id === selectedColId) ?? spec.columns[0]!;
  const activeColIndex = Math.max(0, spec.columns.findIndex((c) => c.id === activeCol.id));
  const activeRow =
    (selectedRowId ? activeCol.rows.find((r) => r.id === selectedRowId) : null) ?? activeCol.rows[0] ?? null;
  const activeRowIndex = activeRow ? activeCol.rows.findIndex((r) => r.id === activeRow.id) : 0;
  const activePart =
    activeRow ? activeRow.partitions.find((p) => p.id === selectedPartId) ?? activeRow.partitions[0] ?? null : null;

  const goToStep = (next: RackBuilderStep) => {
    setStep(next);
    if (next === "columns") setDrill("overview");
  };

  const openColumnEditor = (colId: string) => {
    const col = spec.columns.find((c) => c.id === colId) ?? activeCol;
    columnSnapshot.current = structuredClone(spec);
    setSelectedColId(col.id);
    setSelectedRowId(col.rows[0]?.id ?? null);
    setSelectedPartId(col.rows[0]?.partitions[0]?.id ?? null);
    setStep("columns");
    setDrill("column");
  };

  const revertColumnEditor = () => {
    if (columnSnapshot.current) {
      rowStash.current.clear();
      commit(columnSnapshot.current);
      columnSnapshot.current = null;
    }
    setDrill("overview");
  };

  const applyColumnEditor = () => {
    columnSnapshot.current = null;
    setDrill("overview");
  };

  const openRowEditor = (rowId: string) => {
    const row = activeCol.rows.find((r) => r.id === rowId) ?? activeRow;
    if (!row) return;
    setSelectedRowId(row.id);
    setSelectedPartId(row.partitions[0]?.id ?? null);
    setDrill("row");
  };

  const stepColumn = (delta: -1 | 1) => {
    const nextIdx = (activeColIndex + delta + spec.columns.length) % spec.columns.length;
    const nextCol = spec.columns[nextIdx];
    if (!nextCol) return;
    columnSnapshot.current = structuredClone(spec);
    setSelectedColId(nextCol.id);
    setSelectedRowId(nextCol.rows[0]?.id ?? null);
    setSelectedPartId(nextCol.rows[0]?.partitions[0]?.id ?? null);
    if (drill === "row") setDrill("column");
  };

  const stepRow = (delta: -1 | 1) => {
    const rows = activeCol.rows;
    if (!rows.length) return;
    const nextIdx = (activeRowIndex + delta + rows.length) % rows.length;
    const nextRow = rows[nextIdx];
    if (!nextRow) return;
    setSelectedRowId(nextRow.id);
    setSelectedPartId(nextRow.partitions[0]?.id ?? null);
  };

  const handleSave = () => {
    columnStash.current.clear();
    rowStash.current.clear();
    onSave?.({ spec, partitions });
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleReset = () => {
    columnStash.current.clear();
    rowStash.current.clear();
    const fresh = defaultValue ? normalizeRackSpec(defaultValue, idPrefix) : createRackSpec({ idPrefix });
    commit(fresh);
    setSelectedColId(fresh.columns[0]?.id ?? "");
    setSelectedRowId(fresh.columns[0]?.rows[0]?.id ?? null);
    setSelectedPartId(fresh.columns[0]?.rows[0]?.partitions[0]?.id ?? null);
    setDrill("overview");
    setStep("frame");
  };

  return (
    <section
      data-slot="rack-builder"
      aria-label={title}
      className={cn("@container w-full overflow-hidden rounded-[10px] border border-outline bg-paper", className)}
      {...props}
    >
      {/* STEP 1: Pure full-bleed canvas with 4 on-image sliders + floating bottom pill */}
      {step === "frame" ? (
        <div className="flex flex-col bg-paper pb-3">
          <RackFullCanvas
            spec={spec}
            mode="frame"
            selectedColId={activeCol.id}
            selectedPartId={null}
            onDimensionsChange={(patch) => commit(setRackDimensions(spec, patch))}
            onColumnCountChange={(count) => commit(setRackColumnCount(spec, count, columnStash.current))}
            onSelectColumn={(colId) => setSelectedColId(colId)}
            onEditColumn={openColumnEditor}
            onSelectCell={() => undefined}
          />
          <div className="flex items-center justify-between gap-2 px-3 pt-1 sm:px-4">
            <button
              type="button"
              aria-label="Reset rack"
              title="Reset rack"
              onClick={handleReset}
              className="typ-hint hover:typ-body inline-flex size-10 touch-manipulation items-center justify-center rounded-full border border-outline bg-elevation-3 shadow-sm transition-colors outline-none hover:bg-elevation-4 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
            >
              <RotateCcw />
            </button>
            <button
              type="button"
              onClick={() => goToStep("columns")}
              className="typ-body-bold-inverse inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full bg-ink px-5 shadow-sm transition-colors outline-none hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
            >
              <span>Next</span>
              <ArrowRight />
            </button>
          </div>
        </div>
      ) : step === "columns" ? (
        /* STEP 2: Pure canvas drill-down (Rack → Column Editor → Row Editor) + bottom pill */
        <div className="flex flex-col bg-paper pb-3">
          {/* Minimal floating spatial breadcrumb inside canvas top */}
          <div className="flex items-center justify-between gap-2 px-3 pt-2.5 sm:px-4">
            <div className="inline-flex min-w-0 items-center gap-0.5 rounded-full border border-outline bg-elevation-3 px-1.5 py-0.5">
              <button
                type="button"
                onClick={() => setDrill("overview")}
                className={cn(
                  "inline-flex h-6 touch-manipulation items-center rounded-full px-2 transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep",
                  drill === "overview" ? "bg-elevation-5 typ-body-bold shadow-2xs" : "typ-caption hover:typ-body",
                )}
              >
                Columns
              </button>
              {drill !== "overview" ? (
                <>
                  <ChevronRight aria-hidden className="size-3 shrink-0 opacity-45" />
                  <button
                    type="button"
                    onClick={() => setDrill("column")}
                    className={cn(
                      "inline-flex h-6 touch-manipulation items-center rounded-full px-2 transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep",
                      drill === "column" ? "bg-elevation-5 typ-body-bold shadow-2xs" : "typ-caption hover:typ-body",
                    )}
                  >
                    Col {activeColIndex + 1}
                  </button>
                </>
              ) : null}
              {drill === "row" && activeRow ? (
                <>
                  <ChevronRight aria-hidden className="size-3 shrink-0 opacity-45" />
                  <span className="typ-body-bold inline-flex h-6 items-center rounded-full bg-elevation-5 px-2 shadow-2xs">
                    Row {activeRowIndex + 1}
                  </span>
                </>
              ) : null}
            </div>

            {drill === "column" && spec.columns.length > 1 ? (
              <div className="inline-flex items-center gap-0.5 rounded-full border border-outline bg-elevation-3 px-1 py-0.5">
                <IconButton label="Previous column" size="sm" shape="circle" variant="ghost" onClick={() => stepColumn(-1)}>
                  <ChevronLeft />
                </IconButton>
                <span className="typ-micro px-1 tabular-nums">
                  {activeColIndex + 1}/{spec.columns.length}
                </span>
                <IconButton label="Next column" size="sm" shape="circle" variant="ghost" onClick={() => stepColumn(1)}>
                  <ChevronRight />
                </IconButton>
              </div>
            ) : drill === "row" && activeCol.rows.length > 1 ? (
              <div className="inline-flex items-center gap-0.5 rounded-full border border-outline bg-elevation-3 px-1 py-0.5">
                <IconButton label="Previous row" size="sm" shape="circle" variant="ghost" onClick={() => stepRow(-1)}>
                  <ChevronLeft />
                </IconButton>
                <span className="typ-micro px-1 tabular-nums">
                  {activeRowIndex + 1}/{activeCol.rows.length}
                </span>
                <IconButton label="Next row" size="sm" shape="circle" variant="ghost" onClick={() => stepRow(1)}>
                  <ChevronRight />
                </IconButton>
              </div>
            ) : null}
          </div>

          {/* Canvas stage swaps smoothly between Overview, Zoomed Column, and Zoomed Row */}
          {drill === "overview" ? (
            <RackFullCanvas
              spec={spec}
              mode="pick-column"
              selectedColId={activeCol.id}
              selectedPartId={null}
              onDimensionsChange={() => undefined}
              onColumnCountChange={() => undefined}
              onSelectColumn={(colId) => setSelectedColId(colId)}
              onEditColumn={openColumnEditor}
              onSelectCell={(colId) => setSelectedColId(colId)}
            />
          ) : drill === "column" ? (
            <ColumnEditorCanvas
              spec={spec}
              column={activeCol}
              columnIndex={activeColIndex}
              selectedRowId={activeRow?.id ?? null}
              onRowCountChange={(count) => {
                const next = setRackRowCount(spec, activeCol.id, count, rowStash.current);
                commit(next);
                const nextCol = next.columns.find((c) => c.id === activeCol.id);
                if (selectedRowId && !nextCol?.rows.some((r) => r.id === selectedRowId)) {
                  setSelectedRowId(nextCol?.rows[nextCol.rows.length - 1]?.id ?? null);
                }
              }}
              onSelectRow={(rowId) => setSelectedRowId(rowId)}
              onEditRow={openRowEditor}
            />
          ) : activeRow ? (
            <RowEditorCanvas
              spec={spec}
              column={activeCol}
              columnIndex={activeColIndex}
              row={activeRow}
              rowIndex={activeRowIndex}
              selectedPartId={activePart?.id ?? null}
              onPartitionCountChange={(count) => {
                const next = setRackPartitionCount(spec, activeCol.id, activeRow.id, count);
                commit(next);
                const nextRow = next.columns.find((c) => c.id === activeCol.id)?.rows.find((r) => r.id === activeRow.id);
                if (selectedPartId && !nextRow?.partitions.some((p) => p.id === selectedPartId)) {
                  setSelectedPartId(nextRow?.partitions[0]?.id ?? null);
                }
              }}
              onSelectPart={(partId) => setSelectedPartId(partId)}
              onToggleRowDrawer={() => {
                const next = setRackRowDrawer(spec, activeCol.id, activeRow.id, !activeRow.drawer);
                commit(next);
                const nextRow = next.columns.find((c) => c.id === activeCol.id)?.rows.find((r) => r.id === activeRow.id);
                setSelectedPartId(nextRow?.partitions[0]?.id ?? null);
              }}
              onTogglePartDrawer={(partId, isDrawer) => {
                const idx = activeRow.partitions.findIndex((p) => p.id === partId);
                const next = setRackPartitionDrawer(spec, activeCol.id, activeRow.id, partId, !isDrawer);
                commit(next);
                const nextPart = next.columns.find((c) => c.id === activeCol.id)?.rows.find((r) => r.id === activeRow.id)?.partitions[idx];
                if (nextPart) setSelectedPartId(nextPart.id);
              }}
            />
          ) : null}

          {/* Bottom edge pills for Back / Next / Done, with ghost center Edit action */}
          <div className="flex items-center justify-between gap-2 px-3 pt-1 sm:px-4">
            {drill === "overview" ? (
              <>
                <button
                  type="button"
                  aria-label="Back to frame"
                  title="Back to frame"
                  onClick={() => goToStep("frame")}
                  className="typ-body inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full border border-outline bg-elevation-3 px-3.5 shadow-sm transition-colors outline-none hover:bg-elevation-4 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
                >
                  <ArrowLeft />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => openColumnEditor(activeCol.id)}
                  className="typ-body-bold inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full px-3.5 transition-colors outline-none hover:bg-ink/[0.06] focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-3.5"
                >
                  <Pencil />
                  <span>Edit Col {activeColIndex + 1}</span>
                </button>
                <button
                  type="button"
                  onClick={() => goToStep("review")}
                  className="typ-body-bold-inverse inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full bg-ink px-4 shadow-sm transition-colors outline-none hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
                >
                  <span>Done</span>
                  <ArrowRight />
                </button>
              </>
            ) : drill === "column" ? (
              <>
                <button
                  type="button"
                  aria-label={`Revert changes to column ${activeColIndex + 1}`}
                  onClick={revertColumnEditor}
                  className="typ-body inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full border border-outline bg-elevation-3 px-3.5 shadow-sm transition-colors outline-none hover:bg-elevation-4 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-3.5"
                >
                  <RotateCcw />
                  <span>Revert</span>
                </button>
                {activeRow ? (
                  <button
                    type="button"
                    onClick={() => openRowEditor(activeRow.id)}
                    className="typ-body-bold inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full px-3.5 transition-colors outline-none hover:bg-ink/[0.06] focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-3.5"
                  >
                    <Pencil />
                    <span>Edit Row {activeRowIndex + 1}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={applyColumnEditor}
                  className="typ-body-bold-inverse inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full bg-ink px-4 shadow-sm transition-colors outline-none hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
                >
                  <Check />
                  <span>Apply</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={`Back to column ${activeColIndex + 1}`}
                  onClick={() => setDrill("column")}
                  className="typ-body inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full border border-outline bg-elevation-3 px-3.5 shadow-sm transition-colors outline-none hover:bg-elevation-4 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
                >
                  <ArrowLeft />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrill("column")}
                  className="typ-body-bold-inverse inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full bg-ink px-4 shadow-sm transition-colors outline-none hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
                >
                  <Check />
                  <span>Done</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        /* STEP 3: Final review — Interactive isometric preview + Partitions & Drawers list */
        <div className="flex flex-col bg-card">
          <div className="grid @[740px]:grid-cols-[minmax(0,1.1fr)_minmax(320px,1fr)]">
            <div className="relative flex flex-col border-b border-outline bg-paper @[740px]:border-r @[740px]:border-b-0">
              <RackFullCanvas
                spec={spec}
                mode="review"
                selectedColId={activeCol.id}
                selectedPartId={selectedPartId}
                onDimensionsChange={() => undefined}
                onColumnCountChange={() => undefined}
                onSelectColumn={(colId) => setSelectedColId(colId)}
                onEditColumn={openColumnEditor}
                onSelectCell={(colId, rowId, partId) => {
                  setSelectedColId(colId);
                  setSelectedRowId(rowId);
                  setSelectedPartId(partId);
                }}
              />
            </div>

            <div className="min-w-0 p-3 sm:p-4">
              <ReviewStepPanel
                partitions={partitions}
                openPartitionCount={openPartitionCount}
                drawerCount={drawerCount}
                filter={reviewFilter}
                selectedPartId={selectedPartId}
                onFilterChange={setReviewFilter}
                onSelectEntry={(entry) => {
                  setSelectedColId(entry.columnId);
                  setSelectedRowId(entry.rowId);
                  setSelectedPartId(entry.id);
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-outline bg-paper px-3 py-3 sm:px-4">
            <button
              type="button"
              onClick={() => goToStep("columns")}
              className="typ-body inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full border border-outline bg-elevation-3 px-3.5 shadow-sm transition-colors outline-none hover:bg-elevation-4 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
            >
              <ArrowLeft />
              <span>Back</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="typ-body-bold-inverse inline-flex h-10 touch-manipulation items-center gap-1.5 rounded-full bg-ink px-5 shadow-sm transition-colors outline-none hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-3.5"
            >
              {savedNotice ? <Check /> : <Save />}
              <span>{savedNotice ? "Saved" : saveLabel}</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export interface RackPreviewProps {
  spec: RackSpec;
  selectedPartId?: string | null;
  onSelectPartition?: (partitionId: string, columnId: string, rowId: string) => void;
  /** Render a tight, borderless thumbnail suitable for compact list rows. */
  compact?: boolean;
  className?: string;
}

/** Interactive isometric preview of a saved RackSpec, without wizard chrome or sliders. */
export function RackPreview({ spec, selectedPartId = null, onSelectPartition, compact = false, className }: RackPreviewProps) {
  const normalized = React.useMemo(() => normalizeRackSpec(spec), [spec]);
  return (
    <div data-slot="rack-preview" className={cn("w-full", className)}>
      <RackFullCanvas
        spec={normalized}
        mode="review"
        compact={compact}
        selectedColId={normalized.columns[0]?.id ?? ""}
        selectedPartId={selectedPartId}
        onDimensionsChange={() => undefined}
        onColumnCountChange={() => undefined}
        onSelectColumn={() => undefined}
        onEditColumn={() => undefined}
        onSelectCell={(colId, rowId, partId) => onSelectPartition?.(partId, colId, rowId)}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Canvas 1: Full Rack (Frame sliders / Column picker / Output review)        */
/* -------------------------------------------------------------------------- */

function RackFullCanvas({
  spec,
  mode,
  compact = false,
  selectedColId,
  selectedPartId,
  onDimensionsChange,
  onColumnCountChange,
  onSelectColumn,
  onEditColumn,
  onSelectCell,
}: {
  spec: RackSpec;
  mode: "frame" | "pick-column" | "review";
  compact?: boolean;
  selectedColId: string;
  selectedPartId: string | null;
  onDimensionsChange: (patch: { width?: number; height?: number; depth?: number }) => void;
  onColumnCountChange: (count: number) => void;
  onSelectColumn: (colId: string) => void;
  onEditColumn: (colId: string) => void;
  onSelectCell: (colId: string, rowId: string, partId: string) => void;
}) {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const gridPatternId = React.useId();

  const projector = React.useMemo(
    () =>
      createIsoProjector(
        spec,
        VIEW_W,
        VIEW_H,
        compact
          ? { top: 18, right: 16, bottom: 18, left: 16 }
          : mode === "frame"
            ? { top: 58, right: 86, bottom: 68, left: 72 }
            : { top: 48, right: 28, bottom: 32, left: 28 },
      ),
    [spec.width, spec.height, spec.depth, mode, compact],
  );
  const { project } = projector;

  const colCount = Math.max(1, spec.columns.length);
  const colW = spec.width / colCount;
  const W = spec.width;
  const H = spec.height;
  const D = spec.depth;

  const heightT = clamp01((spec.height - RACK_MIN_HEIGHT) / (RACK_MAX_HEIGHT - RACK_MIN_HEIGHT));
  const heightThumbY = lerp(HEIGHT_RAIL.bottom, HEIGHT_RAIL.top, heightT);

  const widthT = clamp01((spec.width - RACK_MIN_WIDTH) / (RACK_MAX_WIDTH - RACK_MIN_WIDTH));
  const widthThumbX = lerp(WIDTH_RAIL.x1, WIDTH_RAIL.x2, widthT);
  const widthThumbY = lerp(WIDTH_RAIL.y1, WIDTH_RAIL.y2, widthT);

  const depthT = clamp01((spec.depth - RACK_MIN_DEPTH) / (RACK_MAX_DEPTH - RACK_MIN_DEPTH));
  const depthThumbX = lerp(DEPTH_RAIL.x1, DEPTH_RAIL.x2, depthT);
  const depthThumbY = lerp(DEPTH_RAIL.y1, DEPTH_RAIL.y2, depthT);

  const colT = clamp01((spec.columns.length - RACK_MIN_COLUMNS) / (RACK_MAX_COLUMNS - RACK_MIN_COLUMNS));
  const colThumbX = lerp(COL_RAIL.x1, COL_RAIL.x2, colT);

  const updateFromPointer = React.useCallback(
    (axis: "height" | "width" | "depth" | "columns", clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const pt = clientToSvg(svg, clientX, clientY);
      if (axis === "height") {
        const t = clamp01((HEIGHT_RAIL.bottom - pt.y) / (HEIGHT_RAIL.bottom - HEIGHT_RAIL.top));
        onDimensionsChange({ height: RACK_MIN_HEIGHT + t * (RACK_MAX_HEIGHT - RACK_MIN_HEIGHT) });
      } else if (axis === "width") {
        const dx = WIDTH_RAIL.x2 - WIDTH_RAIL.x1;
        const dy = WIDTH_RAIL.y2 - WIDTH_RAIL.y1;
        const t = clamp01(((pt.x - WIDTH_RAIL.x1) * dx + (pt.y - WIDTH_RAIL.y1) * dy) / (dx * dx + dy * dy));
        onDimensionsChange({ width: RACK_MIN_WIDTH + t * (RACK_MAX_WIDTH - RACK_MIN_WIDTH) });
      } else if (axis === "depth") {
        const dx = DEPTH_RAIL.x2 - DEPTH_RAIL.x1;
        const dy = DEPTH_RAIL.y2 - DEPTH_RAIL.y1;
        const t = clamp01(((pt.x - DEPTH_RAIL.x1) * dx + (pt.y - DEPTH_RAIL.y1) * dy) / (dx * dx + dy * dy));
        onDimensionsChange({ depth: RACK_MIN_DEPTH + t * (RACK_MAX_DEPTH - RACK_MIN_DEPTH) });
      } else {
        const t = clamp01((pt.x - COL_RAIL.x1) / (COL_RAIL.x2 - COL_RAIL.x1));
        onColumnCountChange(Math.round(RACK_MIN_COLUMNS + t * (RACK_MAX_COLUMNS - RACK_MIN_COLUMNS)));
      }
    },
    [onDimensionsChange, onColumnCountChange],
  );

  const { dragging, start: startDrag } = useRackSliderDrag<"height" | "width" | "depth" | "columns">(updateFromPointer);

  const flb = project(0, 0, 0);
  const frb = project(W, 0, 0);
  const flt = project(0, H, 0);
  const frt = project(W, H, 0);
  const blt = project(0, H, D);
  const brt = project(W, H, D);
  const brb = project(W, 0, D);
  const blb = project(0, 0, D);

  return (
    <div className={cn("relative flex w-full items-center justify-center", compact ? "p-0" : "px-1 py-2 sm:p-3")}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label={`Isometric rack: ${spec.width} cm wide, ${spec.height} cm tall, ${spec.depth} cm deep, ${spec.columns.length} columns`}
        className={cn(
          "block aspect-[440/360] w-full select-none",
          mode === "frame" ? "touch-none" : "touch-manipulation",
          !compact && (mode === "review" ? "max-w-[520px]" : "max-w-[580px]"),
        )}
      >
        {!compact ? (
          <>
            <defs>
              <pattern id={gridPatternId} width="16" height="16" patternUnits="userSpaceOnUse">
                <path d="M 16 0 L 0 0 0 16" fill="none" stroke="var(--paper-grid)" strokeWidth={0.6} opacity={0.75} />
              </pattern>
            </defs>

            <rect x={0} y={0} width={VIEW_W} height={VIEW_H} rx={6} fill={`url(#${gridPatternId})`} />
          </>
        ) : null}

        {/* Ground footprint shadow */}
        <polygon
          points={isoPoly([
            { x: flb.x, y: flb.y + 4 },
            { x: frb.x, y: frb.y + 4 },
            { x: brb.x, y: brb.y + 4 },
            { x: blb.x, y: blb.y + 4 },
          ])}
          fill="var(--elevation-3)"
          opacity={0.7}
        />

        {/* Back & left interior cabinet walls */}
        <polygon points={isoPoly([blb, brb, brt, blt])} fill="var(--elevation-2)" stroke="var(--outline)" strokeWidth={0.75} />
        <polygon points={isoPoly([flb, blb, blt, flt])} fill="var(--elevation-3)" stroke="var(--outline)" strokeWidth={0.85} />

        {/* Columns & compartments */}
        {spec.columns.map((col, cIdx) => {
          const xCol0 = cIdx * colW;
          const xCol1 = (cIdx + 1) * colW;
          const rowCount = Math.max(1, col.rows.length);
          const rowH = H / rowCount;
          const isSelectedCol = mode === "pick-column" && col.id === selectedColId;
          const colOpacity = mode === "pick-column" && !isSelectedCol ? 0.42 : 1;

          return (
            <g
              key={col.id}
              opacity={colOpacity}
              onClick={
                mode === "pick-column"
                  ? () => {
                      if (isSelectedCol) onEditColumn(col.id);
                      else onSelectColumn(col.id);
                    }
                  : undefined
              }
              style={{ cursor: mode === "pick-column" ? "pointer" : "default" }}
            >
              {[...col.rows].reverse().map((row, revIdx) => {
                const rIdx = rowCount - 1 - revIdx;
                const yBot = (rowCount - 1 - rIdx) * rowH;
                const yTop = yBot + rowH;
                const partCount = Math.max(1, row.partitions.length);
                const partW = colW / partCount;

                return (
                  <g key={row.id}>
                    {row.partitions.map((part, pIdx) => {
                      const x0 = xCol0 + pIdx * partW;
                      const x1 = x0 + partW;
                      const isDrawer = Boolean(row.drawer || part.drawer);
                      const isPartSelected = mode === "review" && part.id === selectedPartId;

                      return (
                        <IsoCell
                          key={part.id}
                          project={project}
                          x0={x0}
                          x1={x1}
                          yBot={yBot}
                          yTop={yTop}
                          depth={D}
                          isDrawer={isDrawer}
                          highlighted={isPartSelected}
                          tinted={isSelectedCol}
                          badgeText={isPartSelected ? part.id : undefined}
                          interactive={mode === "review"}
                          onClick={
                            mode === "review"
                              ? () => onSelectCell(col.id, row.id, part.id)
                              : undefined
                          }
                        />
                      );
                    })}
                  </g>
                );
              })}

              {/* Vertical column mullion */}
              {cIdx > 0 ? (
                <line
                  x1={project(xCol0, 0, 0).x}
                  y1={project(xCol0, 0, 0).y}
                  x2={project(xCol0, H, 0).x}
                  y2={project(xCol0, H, 0).y}
                  stroke="var(--ink)"
                  strokeOpacity={0.8}
                  strokeWidth={1.1}
                />
              ) : null}

              {/* Highlighted column frame in pick-column mode */}
              {isSelectedCol ? (
                <polygon
                  points={isoPoly([
                    project(xCol0, 0, 0),
                    project(xCol1, 0, 0),
                    project(xCol1, H, 0),
                    project(xCol0, H, 0),
                  ])}
                  fill="none"
                  stroke="var(--ion-deep)"
                  strokeWidth={1.8}
                  pointerEvents="none"
                />
              ) : null}
            </g>
          );
        })}

        {/* Outer shell: top roof + right exterior wall + front perimeter */}
        <polygon
          points={isoPoly([flt, frt, brt, blt])}
          fill="var(--elevation-5)"
          stroke="var(--ink)"
          strokeOpacity={0.88}
          strokeWidth={1.25}
          strokeLinejoin="round"
        />
        {spec.columns.slice(1).map((col, idx) => {
          const xLine = (idx + 1) * colW;
          const f = project(xLine, H, 0);
          const b = project(xLine, H, D);
          return (
            <line
              key={`roof-${col.id}`}
              x1={f.x}
              y1={f.y}
              x2={b.x}
              y2={b.y}
              stroke="var(--ink)"
              strokeOpacity={0.28}
              strokeWidth={0.8}
              strokeDasharray="2 2.5"
            />
          );
        })}
        <polygon
          points={isoPoly([frb, brb, brt, frt])}
          fill="var(--elevation-3)"
          stroke="var(--ink)"
          strokeOpacity={0.88}
          strokeWidth={1.25}
          strokeLinejoin="round"
        />
        <polygon
          points={isoPoly([flb, frb, frt, flt])}
          fill="none"
          stroke="var(--ink)"
          strokeOpacity={0.9}
          strokeWidth={1.35}
          strokeLinejoin="round"
          pointerEvents="none"
        />

        {/* Pick-column floating pills above each column */}
        {mode === "pick-column"
          ? spec.columns.map((col, cIdx) => {
              const mid = project((cIdx + 0.5) * colW, H, D * 0.5);
              const isSelected = col.id === selectedColId;
              return (
                <g
                  key={`col-pill-${col.id}`}
                  onClick={() => {
                    if (isSelected) onEditColumn(col.id);
                    else onSelectColumn(col.id);
                  }}
                  style={{ cursor: "pointer" }}
                  role="button"
                  tabIndex={0}
                  aria-label={`Column ${cIdx + 1}, ${col.rows.length} rows${isSelected ? ", selected. Activate to edit." : ""}`}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      if (isSelected) onEditColumn(col.id);
                      else onSelectColumn(col.id);
                    }
                  }}
                >
                  <line
                    x1={mid.x}
                    y1={mid.y}
                    x2={mid.x}
                    y2={mid.y - 12}
                    stroke={isSelected ? "var(--ion-deep)" : "var(--outline-strong)"}
                    strokeWidth={0.9}
                    strokeDasharray="2 2"
                  />
                  <rect
                    x={mid.x - 22}
                    y={mid.y - 30}
                    width={44}
                    height={19}
                    rx={9.5}
                    fill={isSelected ? "var(--ink)" : "var(--elevation-6)"}
                    stroke={isSelected ? "var(--ink)" : "var(--outline-strong)"}
                    strokeWidth={1}
                  />
                  <text
                    x={mid.x}
                    y={mid.y - 17.5}
                    textAnchor="middle"
                    fontSize={8.5}
                    fontWeight={600}
                    fontFamily="var(--font-mono)"
                    fill={isSelected ? "var(--paper)" : "var(--ink)"}
                  >
                    C{cIdx + 1}·{col.rows.length}R
                  </text>
                </g>
              );
            })
          : null}

        {/* Frame step: 4 on-image sliders (Height, Width, Depth, Columns) */}
        {mode === "frame" ? (
          <g>
            {/* 1. HEIGHT SLIDER */}
            <g
              role="slider"
              tabIndex={0}
              aria-label="Rack height in centimeters"
              aria-valuemin={RACK_MIN_HEIGHT}
              aria-valuemax={RACK_MAX_HEIGHT}
              aria-valuenow={spec.height}
              onPointerDown={startDrag("height")}
              onKeyDown={(e) => {
                if (e.key === "ArrowUp" || e.key === "ArrowRight") {
                  e.preventDefault();
                  onDimensionsChange({ height: spec.height + RACK_DIM_STEP });
                } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
                  e.preventDefault();
                  onDimensionsChange({ height: spec.height - RACK_DIM_STEP });
                }
              }}
              style={{ cursor: "ns-resize", touchAction: "none" }}
            >
              <line x1={flt.x - 4} y1={flt.y} x2={HEIGHT_RAIL.x + 6} y2={flt.y} stroke="var(--outline-strong)" strokeWidth={0.8} strokeDasharray="2.5 2.5" />
              <line x1={flb.x - 4} y1={flb.y} x2={HEIGHT_RAIL.x + 6} y2={flb.y} stroke="var(--outline-strong)" strokeWidth={0.8} strokeDasharray="2.5 2.5" />
              <line x1={HEIGHT_RAIL.x} y1={HEIGHT_RAIL.top} x2={HEIGHT_RAIL.x} y2={HEIGHT_RAIL.bottom} stroke="transparent" strokeWidth={52} strokeLinecap="round" />
              <line x1={HEIGHT_RAIL.x} y1={HEIGHT_RAIL.top} x2={HEIGHT_RAIL.x} y2={HEIGHT_RAIL.bottom} stroke="var(--outline-strong)" strokeWidth={1.6} strokeLinecap="round" />
              <line x1={HEIGHT_RAIL.x} y1={HEIGHT_RAIL.bottom} x2={HEIGHT_RAIL.x} y2={heightThumbY} stroke="var(--ion-deep)" strokeWidth={2.4} strokeLinecap="round" />
              <line x1={HEIGHT_RAIL.x - 4} y1={HEIGHT_RAIL.top} x2={HEIGHT_RAIL.x + 4} y2={HEIGHT_RAIL.top} stroke="var(--outline-strong)" strokeWidth={1} />
              <line x1={HEIGHT_RAIL.x - 4} y1={HEIGHT_RAIL.bottom} x2={HEIGHT_RAIL.x + 4} y2={HEIGHT_RAIL.bottom} stroke="var(--outline-strong)" strokeWidth={1} />
              <circle cx={HEIGHT_RAIL.x} cy={heightThumbY} r={24} fill="transparent" />
              <circle cx={HEIGHT_RAIL.x} cy={heightThumbY} r={dragging === "height" ? 10 : 8.5} fill="var(--elevation-6)" stroke="var(--ion-deep)" strokeWidth={2} />
              <circle cx={HEIGHT_RAIL.x} cy={heightThumbY} r={2.5} fill="var(--ion-deep)" />
              <g transform={`translate(${HEIGHT_RAIL.x}, ${HEIGHT_RAIL.top - 16})`}>
                <rect x={-24} y={-9} width={48} height={17} rx={8.5} fill="var(--elevation-6)" stroke="var(--outline-strong)" strokeWidth={0.9} />
                <text x={0} y={2.5} textAnchor="middle" fontSize={8.5} fontWeight={600} fontFamily="var(--font-mono)" fill="var(--ink)">
                  H {spec.height}
                </text>
              </g>
            </g>

            {/* 2. WIDTH SLIDER */}
            <g
              role="slider"
              tabIndex={0}
              aria-label="Rack width in centimeters"
              aria-valuemin={RACK_MIN_WIDTH}
              aria-valuemax={RACK_MAX_WIDTH}
              aria-valuenow={spec.width}
              onPointerDown={startDrag("width")}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                  e.preventDefault();
                  onDimensionsChange({ width: spec.width + RACK_DIM_STEP });
                } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                  e.preventDefault();
                  onDimensionsChange({ width: spec.width - RACK_DIM_STEP });
                }
              }}
              style={{ cursor: "ew-resize", touchAction: "none" }}
            >
              <line
                x1={flb.x}
                y1={flb.y + 6}
                x2={flb.x}
                y2={lerp(WIDTH_RAIL.y1, WIDTH_RAIL.y2, clamp01((flb.x - WIDTH_RAIL.x1) / (WIDTH_RAIL.x2 - WIDTH_RAIL.x1))) - 6}
                stroke="var(--outline-strong)"
                strokeWidth={0.8}
                strokeDasharray="2.5 2.5"
              />
              <line
                x1={frb.x}
                y1={frb.y + 6}
                x2={frb.x}
                y2={lerp(WIDTH_RAIL.y1, WIDTH_RAIL.y2, clamp01((frb.x - WIDTH_RAIL.x1) / (WIDTH_RAIL.x2 - WIDTH_RAIL.x1))) - 6}
                stroke="var(--outline-strong)"
                strokeWidth={0.8}
                strokeDasharray="2.5 2.5"
              />
              <line x1={WIDTH_RAIL.x1} y1={WIDTH_RAIL.y1} x2={WIDTH_RAIL.x2} y2={WIDTH_RAIL.y2} stroke="transparent" strokeWidth={52} strokeLinecap="round" />
              <line x1={WIDTH_RAIL.x1} y1={WIDTH_RAIL.y1} x2={WIDTH_RAIL.x2} y2={WIDTH_RAIL.y2} stroke="var(--outline-strong)" strokeWidth={1.6} strokeLinecap="round" />
              <line x1={WIDTH_RAIL.x1} y1={WIDTH_RAIL.y1} x2={widthThumbX} y2={widthThumbY} stroke="var(--ion-deep)" strokeWidth={2.4} strokeLinecap="round" />
              <circle cx={widthThumbX} cy={widthThumbY} r={24} fill="transparent" />
              <circle cx={widthThumbX} cy={widthThumbY} r={dragging === "width" ? 10 : 8.5} fill="var(--elevation-6)" stroke="var(--ion-deep)" strokeWidth={2} />
              <circle cx={widthThumbX} cy={widthThumbY} r={2.5} fill="var(--ion-deep)" />
              <g transform={`translate(${WIDTH_RAIL.x2 + 34}, ${WIDTH_RAIL.y2})`}>
                <rect x={-26} y={-9} width={52} height={17} rx={8.5} fill="var(--elevation-6)" stroke="var(--outline-strong)" strokeWidth={0.9} />
                <text x={0} y={2.5} textAnchor="middle" fontSize={8.5} fontWeight={600} fontFamily="var(--font-mono)" fill="var(--ink)">
                  W {spec.width}
                </text>
              </g>
            </g>

            {/* 3. DEPTH SLIDER */}
            <g
              role="slider"
              tabIndex={0}
              aria-label="Rack depth in centimeters"
              aria-valuemin={RACK_MIN_DEPTH}
              aria-valuemax={RACK_MAX_DEPTH}
              aria-valuenow={spec.depth}
              onPointerDown={startDrag("depth")}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                  e.preventDefault();
                  onDimensionsChange({ depth: spec.depth + 5 });
                } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                  e.preventDefault();
                  onDimensionsChange({ depth: spec.depth - 5 });
                }
              }}
              style={{ cursor: "nesw-resize", touchAction: "none" }}
            >
              <line x1={frb.x + 5} y1={frb.y + 1} x2={DEPTH_RAIL.x1 - 4} y2={DEPTH_RAIL.y1} stroke="var(--outline-strong)" strokeWidth={0.8} strokeDasharray="2.5 2.5" />
              <line x1={brb.x + 5} y1={brb.y + 1} x2={DEPTH_RAIL.x2 - 4} y2={DEPTH_RAIL.y2} stroke="var(--outline-strong)" strokeWidth={0.8} strokeDasharray="2.5 2.5" />
              <line x1={DEPTH_RAIL.x1} y1={DEPTH_RAIL.y1} x2={DEPTH_RAIL.x2} y2={DEPTH_RAIL.y2} stroke="transparent" strokeWidth={52} strokeLinecap="round" />
              <line x1={DEPTH_RAIL.x1} y1={DEPTH_RAIL.y1} x2={DEPTH_RAIL.x2} y2={DEPTH_RAIL.y2} stroke="var(--outline-strong)" strokeWidth={1.6} strokeLinecap="round" />
              <line x1={DEPTH_RAIL.x1} y1={DEPTH_RAIL.y1} x2={depthThumbX} y2={depthThumbY} stroke="var(--ion-deep)" strokeWidth={2.4} strokeLinecap="round" />
              <circle cx={depthThumbX} cy={depthThumbY} r={24} fill="transparent" />
              <circle cx={depthThumbX} cy={depthThumbY} r={dragging === "depth" ? 10 : 8.5} fill="var(--elevation-6)" stroke="var(--ion-deep)" strokeWidth={2} />
              <circle cx={depthThumbX} cy={depthThumbY} r={2.5} fill="var(--ion-deep)" />
              <g transform={`translate(${DEPTH_RAIL.x2 - 14}, ${DEPTH_RAIL.y2 - 22})`}>
                <rect x={-24} y={-9} width={48} height={17} rx={8.5} fill="var(--elevation-6)" stroke="var(--outline-strong)" strokeWidth={0.9} />
                <text x={0} y={2.5} textAnchor="middle" fontSize={8.5} fontWeight={600} fontFamily="var(--font-mono)" fill="var(--ink)">
                  D {spec.depth}
                </text>
              </g>
            </g>

            {/* 4. COLUMNS SLIDER */}
            <g
              role="slider"
              tabIndex={0}
              aria-label="Number of columns"
              aria-valuemin={RACK_MIN_COLUMNS}
              aria-valuemax={RACK_MAX_COLUMNS}
              aria-valuenow={spec.columns.length}
              onPointerDown={startDrag("columns")}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                  e.preventDefault();
                  onColumnCountChange(spec.columns.length + 1);
                } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                  e.preventDefault();
                  onColumnCountChange(spec.columns.length - 1);
                }
              }}
              style={{ cursor: "ew-resize", touchAction: "none" }}
            >
              <line x1={COL_RAIL.x1} y1={COL_RAIL.y} x2={COL_RAIL.x2} y2={COL_RAIL.y} stroke="transparent" strokeWidth={52} strokeLinecap="round" />
              <line x1={COL_RAIL.x1} y1={COL_RAIL.y} x2={COL_RAIL.x2} y2={COL_RAIL.y} stroke="var(--outline-strong)" strokeWidth={1.6} strokeLinecap="round" />
              <line x1={COL_RAIL.x1} y1={COL_RAIL.y} x2={colThumbX} y2={COL_RAIL.y} stroke="var(--ion-deep)" strokeWidth={2.4} strokeLinecap="round" />
              {Array.from({ length: RACK_MAX_COLUMNS - RACK_MIN_COLUMNS + 1 }, (_, i) => {
                const n = RACK_MIN_COLUMNS + i;
                const t = i / (RACK_MAX_COLUMNS - RACK_MIN_COLUMNS);
                return (
                  <circle
                    key={n}
                    cx={lerp(COL_RAIL.x1, COL_RAIL.x2, t)}
                    cy={COL_RAIL.y}
                    r={2.4}
                    fill={n <= spec.columns.length ? "var(--ion-deep)" : "var(--outline-strong)"}
                  />
                );
              })}
              <circle cx={colThumbX} cy={COL_RAIL.y} r={24} fill="transparent" />
              <circle cx={colThumbX} cy={COL_RAIL.y} r={dragging === "columns" ? 10 : 8.5} fill="var(--elevation-6)" stroke="var(--ion-deep)" strokeWidth={2} />
              <circle cx={colThumbX} cy={COL_RAIL.y} r={2.5} fill="var(--ion-deep)" />
              <g transform={`translate(${COL_RAIL.x2 + 38}, ${COL_RAIL.y})`}>
                <rect x={-29} y={-9} width={58} height={17} rx={8.5} fill="var(--elevation-6)" stroke="var(--outline-strong)" strokeWidth={0.9} />
                <text x={0} y={2.5} textAnchor="middle" fontSize={8.5} fontWeight={600} fontFamily="var(--font-mono)" fill="var(--ink)">
                  {spec.columns.length} {spec.columns.length === 1 ? "COL" : "COLS"}
                </text>
              </g>
            </g>
          </g>
        ) : null}
      </svg>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Canvas 2: Zoomed Column Editor (On-Canvas Rows Slider + Tap Row to Edit)   */
/* -------------------------------------------------------------------------- */

function ColumnEditorCanvas({
  spec,
  column,
  columnIndex,
  selectedRowId,
  onRowCountChange,
  onSelectRow,
  onEditRow,
}: {
  spec: RackSpec;
  column: RackColumn;
  columnIndex: number;
  selectedRowId: string | null;
  onRowCountChange: (count: number) => void;
  onSelectRow: (rowId: string) => void;
  onEditRow: (rowId: string) => void;
}) {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const gridPatternId = React.useId();

  const colW = spec.width / Math.max(1, spec.columns.length);
  // Keep narrow tall columns comfortable to tap while preserving recognizable proportion.
  const visualW = Math.max(colW, spec.height * 0.42);
  const H = spec.height;
  const D = Math.min(spec.depth, visualW * 0.65);

  const projector = React.useMemo(
    () => createIsoProjector({ width: visualW, height: H, depth: D }, VIEW_W, VIEW_H, { top: 44, right: 76, bottom: 38, left: 82 }),
    [visualW, H, D],
  );
  const { project } = projector;

  const rowCount = Math.max(1, column.rows.length);
  const rowH = H / rowCount;
  const rowT = clamp01((rowCount - RACK_MIN_ROWS) / (RACK_MAX_ROWS - RACK_MIN_ROWS));
  const rowThumbY = lerp(ROWS_RAIL.bottom, ROWS_RAIL.top, rowT);

  const updateRowsFromPointer = React.useCallback(
    (_axis: "rows", clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const pt = clientToSvg(svg, clientX, clientY);
      const t = clamp01((ROWS_RAIL.bottom - pt.y) / (ROWS_RAIL.bottom - ROWS_RAIL.top));
      onRowCountChange(Math.round(RACK_MIN_ROWS + t * (RACK_MAX_ROWS - RACK_MIN_ROWS)));
    },
    [onRowCountChange],
  );
  const { dragging, start: startRowsDrag } = useRackSliderDrag<"rows">(updateRowsFromPointer);

  const flb = project(0, 0, 0);
  const frb = project(visualW, 0, 0);
  const flt = project(0, H, 0);
  const frt = project(visualW, H, 0);
  const blt = project(0, H, D);
  const brt = project(visualW, H, D);
  const brb = project(visualW, 0, D);
  const blb = project(0, 0, D);

  return (
    <div className="relative flex w-full flex-col items-center justify-center px-1 py-2 sm:p-3">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label={`Column ${columnIndex + 1} editor with ${rowCount} rows`}
        className="block aspect-[440/360] w-full max-w-[560px] touch-none select-none"
      >
        <defs>
          <pattern id={gridPatternId} width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M 16 0 L 0 0 0 16" fill="none" stroke="var(--paper-grid)" strokeWidth={0.6} opacity={0.75} />
          </pattern>
        </defs>

        <rect x={0} y={0} width={VIEW_W} height={VIEW_H} rx={6} fill={`url(#${gridPatternId})`} />

        {/* Ground footprint */}
        <polygon
          points={isoPoly([
            { x: flb.x, y: flb.y + 4 },
            { x: frb.x, y: frb.y + 4 },
            { x: brb.x, y: brb.y + 4 },
            { x: blb.x, y: blb.y + 4 },
          ])}
          fill="var(--elevation-3)"
          opacity={0.7}
        />

        {/* Interior walls */}
        <polygon points={isoPoly([blb, brb, brt, blt])} fill="var(--elevation-2)" stroke="var(--outline)" strokeWidth={0.75} />
        <polygon points={isoPoly([flb, blb, blt, flt])} fill="var(--elevation-3)" stroke="var(--outline)" strokeWidth={0.85} />

        {/* Rows drawn bottom-to-top */}
        {[...column.rows].reverse().map((row, revIdx) => {
          const rIdx = rowCount - 1 - revIdx;
          const yBot = (rowCount - 1 - rIdx) * rowH;
          const yTop = yBot + rowH;
          const partCount = Math.max(1, row.partitions.length);
          const partW = visualW / partCount;
          const isSelected = row.id === selectedRowId;

          const rowRightMid = project(visualW, (yBot + yTop) / 2, D);

          return (
            <g
              key={row.id}
              onClick={() => {
                if (isSelected) onEditRow(row.id);
                else onSelectRow(row.id);
              }}
              style={{ cursor: "pointer" }}
            >
              {row.partitions.map((part, pIdx) => (
                <IsoCell
                  key={part.id}
                  project={project}
                  x0={pIdx * partW}
                  x1={(pIdx + 1) * partW}
                  yBot={yBot}
                  yTop={yTop}
                  depth={D}
                  isDrawer={Boolean(row.drawer || part.drawer)}
                  highlighted={isSelected}
                  tinted={false}
                  interactive
                />
              ))}

              {/* Row label pill on the right edge */}
              <g>
                <line
                  x1={rowRightMid.x + 3}
                  y1={rowRightMid.y}
                  x2={rowRightMid.x + 15}
                  y2={rowRightMid.y}
                  stroke={isSelected ? "var(--ion-deep)" : "var(--outline-strong)"}
                  strokeWidth={0.85}
                  strokeDasharray="2 2"
                />
                <rect
                  x={rowRightMid.x + 15}
                  y={rowRightMid.y - 8.5}
                  width={46}
                  height={17}
                  rx={8.5}
                  fill={isSelected ? "var(--ink)" : "var(--elevation-6)"}
                  stroke={isSelected ? "var(--ink)" : "var(--outline-strong)"}
                  strokeWidth={0.9}
                />
                <text
                  x={rowRightMid.x + 38}
                  y={rowRightMid.y + 3}
                  textAnchor="middle"
                  fontSize={8}
                  fontWeight={600}
                  fontFamily="var(--font-mono)"
                  fill={isSelected ? "var(--paper)" : "var(--ink)"}
                >
                  R{rIdx + 1}·{row.drawer ? "D" : `${partCount}P`}
                </text>
              </g>
            </g>
          );
        })}

        {/* Outer shell */}
        <polygon points={isoPoly([flt, frt, brt, blt])} fill="var(--elevation-5)" stroke="var(--ink)" strokeOpacity={0.88} strokeWidth={1.25} strokeLinejoin="round" />
        <polygon points={isoPoly([frb, brb, brt, frt])} fill="var(--elevation-3)" stroke="var(--ink)" strokeOpacity={0.88} strokeWidth={1.25} strokeLinejoin="round" />
        <polygon points={isoPoly([flb, frb, frt, flt])} fill="none" stroke="var(--ink)" strokeOpacity={0.9} strokeWidth={1.35} strokeLinejoin="round" pointerEvents="none" />

        {/* ON-CANVAS ROWS SLIDER (left vertical rail with discrete shelf detents) */}
        <g
          role="slider"
          tabIndex={0}
          aria-label={`Number of rows in column ${columnIndex + 1}`}
          aria-valuemin={RACK_MIN_ROWS}
          aria-valuemax={RACK_MAX_ROWS}
          aria-valuenow={rowCount}
          onPointerDown={startRowsDrag("rows")}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowRight") {
              e.preventDefault();
              onRowCountChange(rowCount + 1);
            } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
              e.preventDefault();
              onRowCountChange(rowCount - 1);
            }
          }}
          style={{ cursor: "ns-resize", touchAction: "none" }}
        >
          <line x1={ROWS_RAIL.x} y1={ROWS_RAIL.top} x2={ROWS_RAIL.x} y2={ROWS_RAIL.bottom} stroke="transparent" strokeWidth={52} strokeLinecap="round" />
          <line x1={ROWS_RAIL.x} y1={ROWS_RAIL.top} x2={ROWS_RAIL.x} y2={ROWS_RAIL.bottom} stroke="var(--outline-strong)" strokeWidth={1.6} strokeLinecap="round" />
          <line x1={ROWS_RAIL.x} y1={ROWS_RAIL.bottom} x2={ROWS_RAIL.x} y2={rowThumbY} stroke="var(--ion-deep)" strokeWidth={2.4} strokeLinecap="round" />
          {Array.from({ length: RACK_MAX_ROWS - RACK_MIN_ROWS + 1 }, (_, i) => {
            const n = RACK_MIN_ROWS + i;
            const t = i / (RACK_MAX_ROWS - RACK_MIN_ROWS);
            const cy = lerp(ROWS_RAIL.bottom, ROWS_RAIL.top, t);
            return (
              <circle
                key={n}
                cx={ROWS_RAIL.x}
                cy={cy}
                r={2.4}
                fill={n <= rowCount ? "var(--ion-deep)" : "var(--outline-strong)"}
              />
            );
          })}
          <circle cx={ROWS_RAIL.x} cy={rowThumbY} r={24} fill="transparent" />
          <circle cx={ROWS_RAIL.x} cy={rowThumbY} r={dragging ? 10 : 8.5} fill="var(--elevation-6)" stroke="var(--ion-deep)" strokeWidth={2} />
          <circle cx={ROWS_RAIL.x} cy={rowThumbY} r={2.5} fill="var(--ion-deep)" />
          <g transform={`translate(${ROWS_RAIL.x + 4}, ${ROWS_RAIL.top - 18})`}>
            <rect x={-29} y={-9} width={58} height={17} rx={8.5} fill="var(--elevation-6)" stroke="var(--outline-strong)" strokeWidth={0.9} />
            <text x={0} y={2.5} textAnchor="middle" fontSize={8.5} fontWeight={600} fontFamily="var(--font-mono)" fill="var(--ink)">
              {rowCount} {rowCount === 1 ? "ROW" : "ROWS"}
            </text>
          </g>
        </g>
      </svg>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Canvas 3: Zoomed Row Editor (On-Canvas Partitions Slider + Drawer Pills)   */
/* -------------------------------------------------------------------------- */

function RowEditorCanvas({
  spec,
  column,
  columnIndex,
  row,
  rowIndex,
  selectedPartId,
  onPartitionCountChange,
  onSelectPart,
  onToggleRowDrawer,
  onTogglePartDrawer,
}: {
  spec: RackSpec;
  column: RackColumn;
  columnIndex: number;
  row: RackRow;
  rowIndex: number;
  selectedPartId: string | null;
  onPartitionCountChange: (count: number) => void;
  onSelectPart: (partId: string) => void;
  onToggleRowDrawer: () => void;
  onTogglePartDrawer: (partId: string, isDrawer: boolean) => void;
}) {
  const svgRef = React.useRef<SVGSVGElement>(null);
  const gridPatternId = React.useId();

  const colW = spec.width / Math.max(1, spec.columns.length);
  const trueRowH = spec.height / Math.max(1, column.rows.length);
  // Give the zoomed shelf generous visual height so partitions and drawer handles are crystal clear.
  const visualW = Math.max(colW, 100);
  const visualH = Math.max(Math.min(trueRowH * 1.4, visualW * 0.72), visualW * 0.44);
  const D = Math.min(spec.depth, visualW * 0.55);

  const projector = React.useMemo(
    () => createIsoProjector({ width: visualW, height: visualH, depth: D }, VIEW_W, VIEW_H, { top: 64, right: 34, bottom: 44, left: 34 }),
    [visualW, visualH, D],
  );
  const { project } = projector;

  const partCount = Math.max(1, row.partitions.length);
  const partW = visualW / partCount;
  const partT = clamp01((partCount - RACK_MIN_PARTITIONS) / (RACK_MAX_PARTITIONS - RACK_MIN_PARTITIONS));
  const partThumbX = lerp(PARTS_RAIL.x1, PARTS_RAIL.x2, partT);

  const selectedPart = row.partitions.find((p) => p.id === selectedPartId) ?? row.partitions[0] ?? null;

  const updatePartsFromPointer = React.useCallback(
    (_axis: "parts", clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const pt = clientToSvg(svg, clientX, clientY);
      const t = clamp01((pt.x - PARTS_RAIL.x1) / (PARTS_RAIL.x2 - PARTS_RAIL.x1));
      onPartitionCountChange(Math.round(RACK_MIN_PARTITIONS + t * (RACK_MAX_PARTITIONS - RACK_MIN_PARTITIONS)));
    },
    [onPartitionCountChange],
  );
  const { dragging, start: startPartsDrag } = useRackSliderDrag<"parts">(updatePartsFromPointer);

  const flb = project(0, 0, 0);
  const frb = project(visualW, 0, 0);
  const flt = project(0, visualH, 0);
  const frt = project(visualW, visualH, 0);
  const blt = project(0, visualH, D);
  const brt = project(visualW, visualH, D);
  const brb = project(visualW, 0, D);
  const blb = project(0, 0, D);

  return (
    <div className="relative flex w-full flex-col items-center justify-center px-1 pt-2 pb-3 sm:px-3">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label={`Column ${columnIndex + 1} row ${rowIndex + 1} editor with ${partCount} partitions`}
        className="block aspect-[440/360] w-full max-w-[560px] touch-none select-none"
      >
        <defs>
          <pattern id={gridPatternId} width="16" height="16" patternUnits="userSpaceOnUse">
            <path d="M 16 0 L 0 0 0 16" fill="none" stroke="var(--paper-grid)" strokeWidth={0.6} opacity={0.75} />
          </pattern>
        </defs>

        <rect x={0} y={0} width={VIEW_W} height={VIEW_H} rx={6} fill={`url(#${gridPatternId})`} />

        {/* Ground shadow */}
        <polygon
          points={isoPoly([
            { x: flb.x, y: flb.y + 5 },
            { x: frb.x, y: frb.y + 5 },
            { x: brb.x, y: brb.y + 5 },
            { x: blb.x, y: blb.y + 5 },
          ])}
          fill="var(--elevation-3)"
          opacity={0.7}
        />

        {/* Interior walls */}
        <polygon points={isoPoly([blb, brb, brt, blt])} fill="var(--elevation-2)" stroke="var(--outline)" strokeWidth={0.75} />
        <polygon points={isoPoly([flb, blb, blt, flt])} fill="var(--elevation-3)" stroke="var(--outline)" strokeWidth={0.85} />

        {/* Partitions */}
        {row.partitions.map((part, pIdx) => {
          const isDrawer = Boolean(row.drawer || part.drawer);
          const isSelected = selectedPart?.id === part.id;
          return (
            <IsoCell
              key={part.id}
              project={project}
              x0={pIdx * partW}
              x1={(pIdx + 1) * partW}
              yBot={0}
              yTop={visualH}
              depth={D}
              isDrawer={isDrawer}
              highlighted={isSelected}
              tinted={false}
              badgeText={part.id}
              interactive
              onClick={() => onSelectPart(part.id)}
            />
          );
        })}

        {/* Outer shell of the zoomed row */}
        <polygon points={isoPoly([flt, frt, brt, blt])} fill="var(--elevation-5)" stroke="var(--ink)" strokeOpacity={0.88} strokeWidth={1.25} strokeLinejoin="round" />
        {row.partitions.slice(1).map((part, idx) => {
          const xLine = (idx + 1) * partW;
          const f = project(xLine, visualH, 0);
          const b = project(xLine, visualH, D);
          return (
            <line
              key={`part-roof-${part.id}`}
              x1={f.x}
              y1={f.y}
              x2={b.x}
              y2={b.y}
              stroke="var(--ink)"
              strokeOpacity={0.28}
              strokeWidth={0.8}
              strokeDasharray="2 2.5"
            />
          );
        })}
        <polygon points={isoPoly([frb, brb, brt, frt])} fill="var(--elevation-3)" stroke="var(--ink)" strokeOpacity={0.88} strokeWidth={1.25} strokeLinejoin="round" />
        <polygon points={isoPoly([flb, frb, frt, flt])} fill="none" stroke="var(--ink)" strokeOpacity={0.9} strokeWidth={1.35} strokeLinejoin="round" pointerEvents="none" />

        {/* ON-CANVAS PARTITIONS SLIDER (top rail with 1..6 detents) */}
        <g
          role="slider"
          tabIndex={0}
          aria-label="Number of partitions in this row"
          aria-valuemin={RACK_MIN_PARTITIONS}
          aria-valuemax={RACK_MAX_PARTITIONS}
          aria-valuenow={partCount}
          onPointerDown={startPartsDrag("parts")}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" || e.key === "ArrowUp") {
              e.preventDefault();
              onPartitionCountChange(partCount + 1);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
              e.preventDefault();
              onPartitionCountChange(partCount - 1);
            }
          }}
          style={{ cursor: "ew-resize", touchAction: "none" }}
        >
          <line x1={PARTS_RAIL.x1} y1={PARTS_RAIL.y} x2={PARTS_RAIL.x2} y2={PARTS_RAIL.y} stroke="transparent" strokeWidth={52} strokeLinecap="round" />
          <line x1={PARTS_RAIL.x1} y1={PARTS_RAIL.y} x2={PARTS_RAIL.x2} y2={PARTS_RAIL.y} stroke="var(--outline-strong)" strokeWidth={1.6} strokeLinecap="round" />
          <line x1={PARTS_RAIL.x1} y1={PARTS_RAIL.y} x2={partThumbX} y2={PARTS_RAIL.y} stroke="var(--ion-deep)" strokeWidth={2.4} strokeLinecap="round" />
          {Array.from({ length: RACK_MAX_PARTITIONS - RACK_MIN_PARTITIONS + 1 }, (_, i) => {
            const n = RACK_MIN_PARTITIONS + i;
            const t = i / (RACK_MAX_PARTITIONS - RACK_MIN_PARTITIONS);
            return (
              <circle
                key={n}
                cx={lerp(PARTS_RAIL.x1, PARTS_RAIL.x2, t)}
                cy={PARTS_RAIL.y}
                r={2.4}
                fill={n <= partCount ? "var(--ion-deep)" : "var(--outline-strong)"}
              />
            );
          })}
          <circle cx={partThumbX} cy={PARTS_RAIL.y} r={24} fill="transparent" />
          <circle cx={partThumbX} cy={PARTS_RAIL.y} r={dragging ? 10 : 8.5} fill="var(--elevation-6)" stroke="var(--ion-deep)" strokeWidth={2} />
          <circle cx={partThumbX} cy={PARTS_RAIL.y} r={2.5} fill="var(--ion-deep)" />
          <g transform={`translate(${PARTS_RAIL.x2 + 44}, ${PARTS_RAIL.y})`}>
            <rect x={-34} y={-9} width={68} height={17} rx={8.5} fill="var(--elevation-6)" stroke="var(--outline-strong)" strokeWidth={0.9} />
            <text x={0} y={2.5} textAnchor="middle" fontSize={8.5} fontWeight={600} fontFamily="var(--font-mono)" fill="var(--ink)">
              {partCount} {partCount === 1 ? "PART" : "PARTS"}
            </text>
          </g>
        </g>
      </svg>

      {/* Tactile on-canvas drawer action pills — no forms */}
      <div className="flex flex-wrap items-center justify-center gap-2 px-3 pt-1">
        <button
          type="button"
          aria-pressed={Boolean(row.drawer)}
          onClick={onToggleRowDrawer}
          className={cn(
            "inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-full border px-3.5 py-1.5 transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep",
            row.drawer
              ? "border-ink bg-ink typ-body-bold-inverse"
              : "border-outline bg-elevation-3 typ-body hover:bg-elevation-4",
          )}
        >
          <PanelBottomClose aria-hidden className="size-3.5" />
          <span>{row.drawer ? "Row is drawer" : "Row as drawer"}</span>
        </button>

        {!row.drawer && selectedPart && partCount > 1 ? (
          <button
            type="button"
            aria-pressed={Boolean(selectedPart.drawer)}
            onClick={() => onTogglePartDrawer(selectedPart.id, Boolean(selectedPart.drawer))}
            className={cn(
              "inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-full border px-3.5 py-1.5 transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep",
              selectedPart.drawer
                ? "border-info bg-info typ-body-bold-inverse"
                : "border-outline bg-elevation-3 typ-body hover:bg-elevation-4",
            )}
          >
            <Layers aria-hidden className="size-3.5" />
            <span>
              {selectedPart.id}: {selectedPart.drawer ? "Drawer" : "Mark drawer"}
            </span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared Isometric Compartment Renderer (Shelf Cavity or Drawer Front)       */
/* -------------------------------------------------------------------------- */

function IsoCell({
  project,
  x0,
  x1,
  yBot,
  yTop,
  depth,
  isDrawer,
  highlighted,
  tinted,
  badgeText,
  interactive,
  onClick,
}: {
  project: (x: number, y: number, z: number) => IsoPoint;
  x0: number;
  x1: number;
  yBot: number;
  yTop: number;
  depth: number;
  isDrawer: boolean;
  highlighted: boolean;
  tinted: boolean;
  badgeText?: string;
  interactive?: boolean;
  onClick?: () => void;
}) {
  const partW = x1 - x0;
  const rowH = yTop - yBot;

  const pFLB = project(x0, yBot, 0);
  const pFRB = project(x1, yBot, 0);
  const pFRT = project(x1, yTop, 0);
  const pFLT = project(x0, yTop, 0);
  const pBLB = project(x0, yBot, depth);
  const pBRB = project(x1, yBot, depth);
  const pBRT = project(x1, yTop, depth);
  const pBLT = project(x0, yTop, depth);

  const padX = Math.min(partW * 0.06, 2.4);
  const padY = Math.min(rowH * 0.07, 2.4);
  const dFLB = project(x0 + padX, yBot + padY, 0);
  const dFRB = project(x1 - padX, yBot + padY, 0);
  const dFRT = project(x1 - padX, yTop - padY, 0);
  const dFLT = project(x0 + padX, yTop - padY, 0);

  const hMidY = yBot + rowH * (badgeText ? 0.68 : 0.54);
  const hSpan = Math.min(partW * 0.28, 18);
  const hMidX = (x0 + x1) / 2;
  const handleL = project(hMidX - hSpan / 2, hMidY, 0);
  const handleR = project(hMidX + hSpan / 2, hMidY, 0);

  const badgePos = project((x0 + x1) / 2, yBot + rowH * (isDrawer ? 0.36 : 0.5), 0);

  return (
    <g
      onClick={
        onClick
          ? (event) => {
              event.stopPropagation();
              onClick();
            }
          : undefined
      }
      style={{ cursor: interactive ? "pointer" : undefined }}
    >
      {isDrawer ? (
        <>
          <polygon
            points={isoPoly([pFLB, pFRB, pFRT, pFLT])}
            fill="var(--elevation-2)"
            stroke="var(--ink)"
            strokeOpacity={0.35}
            strokeWidth={0.75}
          />
          <polygon
            points={isoPoly([dFLB, dFRB, dFRT, dFLT])}
            fill={
              highlighted
                ? "color-mix(in oklab, var(--ion) 32%, var(--elevation-5))"
                : tinted
                  ? "color-mix(in oklab, var(--ion) 14%, var(--elevation-5))"
                  : "var(--elevation-5)"
            }
            stroke={highlighted ? "var(--ion-deep)" : "var(--ink)"}
            strokeOpacity={highlighted ? 0.95 : 0.72}
            strokeWidth={highlighted ? 1.4 : 0.95}
          />
          <line
            x1={handleL.x}
            y1={handleL.y}
            x2={handleR.x}
            y2={handleR.y}
            stroke={highlighted ? "var(--ion-deep)" : "var(--ink)"}
            strokeOpacity={highlighted ? 1 : 0.75}
            strokeWidth={1.7}
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <polygon points={isoPoly([pBLB, pBRB, pBRT, pBLT])} fill="var(--elevation-2)" />
          <polygon
            points={isoPoly([pFLB, pFRB, pBRB, pBLB])}
            fill={
              highlighted
                ? "color-mix(in oklab, var(--ion) 30%, var(--elevation-4))"
                : tinted
                  ? "color-mix(in oklab, var(--ion) 14%, var(--elevation-4))"
                  : "var(--elevation-4)"
            }
            stroke="var(--ink)"
            strokeOpacity={0.42}
            strokeWidth={0.75}
          />
          <polygon
            points={isoPoly([pFLB, pBLB, pBLT, pFLT])}
            fill="var(--elevation-3)"
            stroke="var(--ink)"
            strokeOpacity={0.38}
            strokeWidth={0.75}
          />
          <polygon
            points={isoPoly([pFLB, pFRB, pFRT, pFLT])}
            fill={
              highlighted
                ? "color-mix(in oklab, var(--ion) 24%, transparent)"
                : tinted
                  ? "color-mix(in oklab, var(--ion) 9%, transparent)"
                  : "transparent"
            }
            stroke={highlighted ? "var(--ion-deep)" : "var(--ink)"}
            strokeOpacity={highlighted ? 0.95 : 0.48}
            strokeWidth={highlighted ? 1.45 : 0.85}
          />
        </>
      )}

      {badgeText ? (() => {
        const badgeW = Math.max(32, badgeText.length * 5.6 + 10);
        return (
          <g pointerEvents="none">
            <rect
              x={badgePos.x - badgeW / 2}
              y={badgePos.y - 7.5}
              width={badgeW}
              height={15}
              rx={4}
              fill="var(--elevation-6)"
              stroke={highlighted ? "var(--ion-deep)" : "var(--outline-strong)"}
              strokeWidth={0.9}
            />
            <text
              x={badgePos.x}
              y={badgePos.y + 3}
              textAnchor="middle"
              fontSize={8.5}
              fontWeight={600}
              fontFamily="var(--font-mono)"
              fill={highlighted ? "var(--ion-deep)" : "var(--ink)"}
            >
              {badgeText}
            </text>
          </g>
        );
      })() : null}
    </g>
  );
}

/* -------------------------------------------------------------------------- */
/* Step 3 Panel: Partitions & Drawers Review (Grouped by Column)              */
/* -------------------------------------------------------------------------- */

function ReviewStepPanel({
  partitions,
  openPartitionCount,
  drawerCount,
  filter,
  selectedPartId,
  onFilterChange,
  onSelectEntry,
}: {
  partitions: RackPartitionEntry[];
  openPartitionCount: number;
  drawerCount: number;
  filter: "all" | "partitions" | "drawers";
  selectedPartId: string | null;
  onFilterChange: (filter: "all" | "partitions" | "drawers") => void;
  onSelectEntry: (entry: RackPartitionEntry) => void;
}) {
  const visible = React.useMemo(
    () =>
      partitions.filter((entry) => {
        if (filter === "drawers") return entry.isDrawer;
        if (filter === "partitions") return !entry.isDrawer;
        return true;
      }),
    [partitions, filter],
  );

  const groups = React.useMemo(() => {
    const byColumn = new Map<number, RackPartitionEntry[]>();
    for (const entry of visible) {
      const list = byColumn.get(entry.column);
      if (list) list.push(entry);
      else byColumn.set(entry.column, [entry]);
    }
    return [...byColumn.entries()].sort((a, b) => a[0] - b[0]);
  }, [visible]);

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Compact filter pill bar */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: "all", label: "All", count: partitions.length },
            { id: "partitions", label: "Partitions", count: openPartitionCount },
            { id: "drawers", label: "Drawers", count: drawerCount },
          ] as const
        ).map((item) => {
          const active = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onFilterChange(item.id)}
              className={cn(
                "inline-flex h-8 touch-manipulation items-center gap-1.5 rounded-full border px-3 transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep",
                active
                  ? "border-ink bg-ink typ-body-bold-inverse"
                  : "border-outline bg-elevation-3 typ-caption hover:bg-elevation-4",
              )}
            >
              <span>{item.label}</span>
              <span className={cn("typ-tag tabular-nums opacity-80", active ? "typ-hint-inverse" : "typ-micro")}>
                {item.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Grouped column cards */}
      <div className="max-h-80 space-y-3 overflow-y-auto pr-0.5">
        {groups.length ? (
          groups.map(([columnNumber, entries]) => (
            <div key={columnNumber} className="space-y-1.5">
              <div className="flex items-center justify-between px-1">
                <span className="typ-label">Column {columnNumber}</span>
                <span className="typ-micro tabular-nums">{entries.length}</span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 @[740px]:grid-cols-1">
                {entries.map((entry) => {
                  const active = entry.id === selectedPartId;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectEntry(entry)}
                      className={cn(
                        "flex min-h-11 w-full touch-manipulation items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-ion-deep",
                        active
                          ? "border-info bg-info/10"
                          : "border-outline bg-elevation-2 hover:bg-elevation-3",
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          "grid size-7 shrink-0 place-items-center rounded-md border",
                          entry.isDrawer
                            ? "border-info/30 bg-info/12 typ-info"
                            : "border-outline bg-elevation-4 typ-hint",
                        )}
                      >
                        {entry.isDrawer ? <PanelBottomClose className="size-3.5" /> : <LayoutGrid className="size-3.5" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <code className="typ-code-strong block truncate">{entry.id}</code>
                        <p className="typ-micro truncate tabular-nums">
                          Row {entry.row}
                          {entry.rowDrawer ? " · Full drawer" : ` · Slot ${entry.partition}`}
                        </p>
                      </div>
                      <Badge size="xs" tone={entry.isDrawer ? "info" : "neutral"}>
                        {entry.isDrawer ? "Drawer" : "Partition"}
                      </Badge>
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        ) : (
          <p className="typ-caption rounded-lg border border-outline bg-elevation-2 px-3 py-6 text-center">
            No {filter} configured in this rack.
          </p>
        )}
      </div>
    </div>
  );
}
