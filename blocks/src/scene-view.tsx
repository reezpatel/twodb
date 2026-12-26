import { Maximize, Minus, Plus, Scan } from "lucide-react";
import * as React from "react";
import { IconButton } from "./icon-button";
import { cn } from "./utils";

/** A drawing at its place. */
export interface Scene {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Trusted: made by the server, with all texts escaped. Parts that can be chosen have `data-part`. */
  svg: string;
}
/** A number at a part, or at the whole drawing without `part`. */
export interface SceneMark {
  scene: string;
  part?: string;
  count: number;
  /** For those who do not see it: "2 comments on API". */
  label: string;
}
export interface SceneChoice {
  scene: string;
  part?: string;
}
export interface SceneViewHandle {
  /** Moves the view so that this drawing fills it. */
  show: (id: string) => void;
  fit: () => void;
}
export interface SceneViewProps {
  label: string;
  scenes: Scene[];
  /** CSS variables that the drawings use. */
  colors: Record<string, string>;
  /** Of the ground and of the titles. */
  ground: string;
  ink: string;
  chosen?: SceneChoice;
  onChoose: (what: SceneChoice | undefined) => void;
  marks?: SceneMark[];
  onMark?: (mark: SceneMark) => void;
  /** The title can be dragged, or moved with the arrow keys. */
  onMove?: (id: string, x: number, y: number) => void;
  ref?: React.Ref<SceneViewHandle>;
}

interface View {
  x: number;
  y: number;
  zoom: number;
}
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
const LEAST = 0.05;
const MOST = 4;
/** Above a drawing, for its title. */
const TITLE = 40;
const EDGE = 24;
/** So far a finger or mouse may move and it is still a click. */
const STILL = 4;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function around(all: Box[]): Box | undefined {
  if (!all.length) return;
  const x = Math.min(...all.map((s) => s.x));
  const y = Math.min(...all.map((s) => s.y));
  return { x, y, width: Math.max(...all.map((s) => s.x + s.width)) - x, height: Math.max(...all.map((s) => s.y + s.height)) - y };
}

/** Never drawn again unless it is another drawing, however often the view moves. */
const Drawing = React.memo(function Drawing({ svg }: { svg: string }) {
  return <div data-slot="scene" className="[&_[data-part]]:cursor-pointer [&_[data-part]:hover]:opacity-80 [&>svg]:block" dangerouslySetInnerHTML={{ __html: svg }} />;
});

/**
 * Several drawings on a ground without edges: move it by dragging, two fingers or the wheel; zoom with Ctrl and the wheel, two
 * fingers, or the buttons. It knows nothing of what the drawings mean.
 */
export function SceneView({ label, scenes, colors, ground, ink, chosen, onChoose, marks = [], onMark, onMove, ref }: SceneViewProps) {
  const root = React.useRef<HTMLDivElement>(null);
  const world = React.useRef<HTMLDivElement>(null);
  const [view, setView] = React.useState<View>({ x: 0, y: 0, zoom: 1 });
  const now = React.useRef({ view, scenes });
  now.current = { view, scenes };
  /** Where a drawing is while it is dragged, and until the new place comes from outside. */
  const [moved, setMoved] = React.useState<{ id: string; x: number; y: number }>();
  React.useEffect(() => setMoved(undefined), [scenes]);
  const placed = scenes.map((s) => (s.id === moved?.id ? { ...s, x: moved.x, y: moved.y } : s));

  const fill = React.useCallback((all: Scene[]) => {
    const r = root.current?.getBoundingClientRect();
    const b = around(all.map((s) => ({ x: s.x, y: s.y - TITLE, width: s.width, height: s.height + TITLE })));
    if (!r || !b || !r.width) return;
    const zoom = clamp(Math.min((r.width - 2 * EDGE) / b.width, (r.height - 2 * EDGE) / b.height), LEAST, 1);
    setView({ zoom, x: (r.width - b.width * zoom) / 2 - b.x * zoom, y: (r.height - b.height * zoom) / 2 - b.y * zoom });
  }, []);
  const show = React.useCallback((id: string) => fill(now.current.scenes.filter((s) => s.id === id)), [fill]);
  const fit = React.useCallback(() => fill(now.current.scenes), [fill]);
  React.useImperativeHandle(ref, () => ({ show, fit }), [show, fit]);
  // Once, when the first drawings are there. Later the view belongs to who looks.
  const begun = React.useRef(false);
  React.useLayoutEffect(() => {
    if (begun.current || !scenes.length) return;
    begun.current = true;
    fit();
  }, [scenes, fit]);

  const zoomAt = React.useCallback((factor: number, at?: { x: number; y: number }) => {
    const r = root.current!.getBoundingClientRect();
    const p = at ? { x: at.x - r.left, y: at.y - r.top } : { x: r.width / 2, y: r.height / 2 };
    setView((v) => {
      const zoom = clamp(v.zoom * factor, LEAST, MOST);
      const k = zoom / v.zoom;
      return { zoom, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k };
    });
  }, []);
  // React listens to the wheel without the right to stop the page from scrolling.
  React.useEffect(() => {
    const e = root.current!;
    const wheel = (w: WheelEvent) => {
      w.preventDefault();
      const unit = w.deltaMode === 1 ? 16 : 1;
      if (w.ctrlKey || w.metaKey) zoomAt(Math.exp(clamp(-w.deltaY * unit, -60, 60) / 150), { x: w.clientX, y: w.clientY });
      else setView((v) => ({ ...v, x: v.x - (w.shiftKey && !w.deltaX ? w.deltaY : w.deltaX) * unit, y: v.y - (w.shiftKey && !w.deltaX ? 0 : w.deltaY) * unit }));
    };
    e.addEventListener("wheel", wheel, { passive: false });
    return () => e.removeEventListener("wheel", wheel);
  }, [zoomAt]);

  /** What is there, also a little beside it, as arrows are thin. */
  const find = (x: number, y: number): SceneChoice | undefined => {
    let scene: string | undefined;
    for (const [dx, dy] of [[0, 0], [0, -5], [0, 5], [-5, 0], [5, 0]] as const) {
      const e = document.elementFromPoint(x + dx, y + dy);
      const box = e?.closest<HTMLElement>("[data-scene]");
      if (!e || !box || !root.current!.contains(box)) continue;
      scene ??= box.dataset["scene"];
      const part = e.closest<HTMLElement>("[data-part]")?.dataset["part"] ?? e.closest("[data-part]")?.getAttribute("data-part");
      if (part) return { scene: box.dataset["scene"]!, part };
    }
    return scene ? { scene } : undefined;
  };

  // Fingers and mouse on the ground.
  const held = React.useRef(new Map<number, { x: number; y: number }>());
  const start = React.useRef<{ x: number; y: number; far: boolean }>(undefined);
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (!held.current.size) start.current = { x: e.clientX, y: e.clientY, far: false };
    else if (start.current) start.current.far = true;
    held.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const move = (e: React.PointerEvent) => {
    const last = held.current.get(e.pointerId);
    const s = start.current;
    if (!last || !s) return;
    if (!s.far) {
      if (Math.hypot(e.clientX - s.x, e.clientY - s.y) <= STILL) return;
      s.far = true;
      // Only now, as otherwise a click would be one on the ground.
      root.current!.setPointerCapture(e.pointerId);
    }
    const here = { x: e.clientX, y: e.clientY };
    const other = [...held.current].find(([id]) => id !== e.pointerId)?.[1];
    held.current.set(e.pointerId, here);
    if (other) {
      const [before, after] = [Math.hypot(last.x - other.x, last.y - other.y), Math.hypot(here.x - other.x, here.y - other.y)];
      if (before > 10) zoomAt(after / before, { x: (here.x + other.x) / 2, y: (here.y + other.y) / 2 });
    }
    const part = other ? 2 : 1;
    setView((v) => ({ ...v, x: v.x + (here.x - last.x) / part, y: v.y + (here.y - last.y) / part }));
  };
  const up = (e: React.PointerEvent) => {
    if (!held.current.delete(e.pointerId) || held.current.size) return;
    if (e.type === "pointerup" && e.button === 0 && start.current && !start.current.far) onChoose(find(e.clientX, e.clientY));
    start.current = undefined;
  };

  // Where the parts are that have a number or are chosen, in the units of the drawings.
  const wanted = JSON.stringify([...marks.map((m) => [m.scene, m.part]), chosen ? [chosen.scene, chosen.part] : []]);
  const [boxes, setBoxes] = React.useState<Record<string, Box>>({});
  React.useLayoutEffect(() => {
    const out: Record<string, Box> = {};
    for (const [scene, part] of JSON.parse(wanted) as [string?, string?][]) {
      const drawing = scene && world.current!.querySelector<HTMLElement>(`[data-scene="${CSS.escape(scene)}"]`);
      if (!drawing || !part) continue;
      const [svg, zoom] = [drawing.getBoundingClientRect(), now.current.view.zoom];
      const all = [...drawing.querySelectorAll(`[data-part="${CSS.escape(part)}"]`)].map((e) => e.getBoundingClientRect()).filter((r) => r.width || r.height);
      const b = around(all.map((r) => ({ x: (r.left - svg.left) / zoom, y: (r.top - svg.top) / zoom, width: r.width / zoom, height: r.height / zoom })));
      if (b) out[`${scene} ${part}`] = b;
    }
    setBoxes(out);
  }, [wanted, scenes]);

  // Titles and numbers keep their size on the screen, but not when everything is tiny.
  const scale = Math.min(1 / view.zoom, 3.2);
  const outline = (s: Scene) => {
    if (chosen?.scene !== s.id) return null;
    const b = chosen.part ? boxes[`${s.id} ${chosen.part}`] : { x: 0, y: 0, width: s.width, height: s.height };
    if (!b) return null;
    const gap = chosen.part ? 5 : 0;
    return <span aria-hidden className="pointer-events-none absolute rounded-[8px] border-ion-deep" style={{ left: b.x - gap, top: b.y - gap, width: b.width + 2 * gap, height: b.height + 2 * gap, borderWidth: 2 * scale }} />;
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1" data-slot="scene-view">
      <div
        ref={root}
        role="region"
        aria-label={label}
        tabIndex={0}
        className="relative min-h-0 min-w-0 flex-1 cursor-grab touch-none overflow-hidden outline-none select-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] active:cursor-grabbing"
        style={{ ...colors, background: ground } as React.CSSProperties}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        // A browser scrolls to what gets the keyboard. The view does that itself.
        onScroll={(e) => e.currentTarget.scrollTo(0, 0)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
          const by = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
          if (by) setView((v) => ({ ...v, x: v.x + by[0]!, y: v.y + by[1]! }));
          else if (e.key === "+" || e.key === "=") zoomAt(1.25);
          else if (e.key === "-") zoomAt(0.8);
          else if (e.key === "0") fit();
          else return;
          e.preventDefault();
        }}
      >
        <div ref={world} className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {placed.map((s) => (
            <div key={s.id} data-scene={s.id} className="absolute" style={{ left: s.x, top: s.y, width: s.width, height: s.height }}>
              <Drawing svg={s.svg} />
              {outline(s)}
              {marks
                .filter((m) => m.scene === s.id)
                .map((m) => {
                  const b = m.part ? boxes[`${s.id} ${m.part}`] : { x: 0, y: 0, width: s.width, height: 0 };
                  return b ? (
                    <button
                      key={m.part ?? ""}
                      type="button"
                      aria-label={m.label}
                      title={m.label}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onMark?.(m)}
                      className="absolute flex h-6 min-w-6 items-center justify-center rounded-full rounded-bl-none bg-ion-deep px-1.5 font-sans text-xs font-semibold text-paper shadow-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ion-deep"
                      style={{ left: b.x + b.width, top: b.y, transform: `translate(-50%, -50%) scale(${scale})` }}
                    >
                      {m.count}
                    </button>
                  ) : null;
                })}
            </div>
          ))}
          {placed.map((s) => (
            <Title key={s.id} scene={s} zoom={view.zoom} scale={scale} ink={ink} on={chosen?.scene === s.id} onChoose={() => onChoose({ scene: s.id })} onSeen={() => show(s.id)} onDrag={onMove && ((x, y) => setMoved({ id: s.id, x, y }))} onMove={onMove && ((x, y) => (setMoved({ id: s.id, x, y }), onMove(s.id, x, y)))} />
          ))}
        </div>
      </div>
      <div role="toolbar" aria-label="View" className="absolute bottom-3 left-3 flex items-center gap-0.5 rounded-[8px] border border-outline bg-elevation-4 p-1 shadow-md">
        <IconButton label="Smaller" onClick={() => zoomAt(0.8)}>
          <Minus />
        </IconButton>
        <output aria-label="Size" className="w-11 text-center font-mono text-xs text-ink">
          {Math.round(view.zoom * 100)}%
        </output>
        <IconButton label="Larger" onClick={() => zoomAt(1.25)}>
          <Plus />
        </IconButton>
        <IconButton label="Show all" onClick={fit}>
          <Scan />
        </IconButton>
        <IconButton label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : root.current!.parentElement!.requestFullscreen()).catch(() => {})}>
          <Maximize />
        </IconButton>
      </div>
    </div>
  );
}

interface TitleProps {
  scene: Scene;
  zoom: number;
  scale: number;
  ink: string;
  on: boolean;
  onChoose: () => void;
  /** It got the keyboard, so it must be seen. */
  onSeen: () => void;
  onDrag?: (x: number, y: number) => void;
  onMove?: (x: number, y: number) => void;
}
function Title({ scene: s, zoom, scale, ink, on, onChoose, onSeen, onDrag, onMove }: TitleProps) {
  const from = React.useRef<{ x: number; y: number; left: number; top: number; far: boolean }>(undefined);
  const to = (e: React.PointerEvent) => [Math.round(from.current!.left + (e.clientX - from.current!.x) / zoom), Math.round(from.current!.top + (e.clientY - from.current!.y) / zoom)] as const;
  return (
    <button
      type="button"
      aria-pressed={on}
      title={onMove ? `${s.title}: drag to move` : s.title}
      onFocus={(e) => e.currentTarget.matches(":focus-visible") && onSeen()}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        from.current = { x: e.clientX, y: e.clientY, left: s.x, top: s.y, far: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const f = from.current;
        if (!f || !onDrag) return;
        f.far ||= Math.hypot(e.clientX - f.x, e.clientY - f.y) > STILL;
        if (f.far) onDrag(...to(e));
      }}
      onPointerUp={(e) => {
        const f = from.current;
        if (f?.far) onMove?.(...to(e));
        else if (f) onChoose();
        from.current = undefined;
      }}
      onPointerCancel={() => {
        const f = from.current;
        from.current = undefined;
        if (f?.far) onDrag?.(f.left, f.top);
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 100 : 20;
        const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
        if (by && onMove && !e.ctrlKey && !e.metaKey && !e.altKey) onMove(s.x + by[0]!, s.y + by[1]!);
        else if (e.key === "Enter" || e.key === " ") onChoose();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      className={cn("absolute origin-bottom-left rounded-[4px] px-1 py-0.5 text-left font-sans text-[13px] leading-5 font-semibold outline-none focus-visible:outline-2 focus-visible:outline-ion-deep", onMove && "cursor-move touch-none")}
      style={{ left: s.x, top: s.y, maxWidth: s.width / scale, color: ink, transform: `translateY(-100%) scale(${scale})` }}
    >
      <span className="block truncate">{s.title}</span>
    </button>
  );
}

