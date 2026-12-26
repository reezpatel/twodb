import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "../utils";

export interface Spot {
  left: number;
  top: number;
  bottom: number;
}
/** A small window beside the text. It stays with it while the page is scrolled, and inside of the browser window. */
export function Floating({ at, side, gap = 6, className, children, ...props }: Omit<React.ComponentProps<"div">, "ref"> & { at: () => Spot | undefined; side: "above" | "below"; gap?: number }) {
  const box = React.useRef<HTMLDivElement>(null);
  const spot = React.useRef(at);
  spot.current = at;
  const place = React.useCallback(() => {
    const e = box.current;
    const s = spot.current();
    if (!e) return;
    if (!s) return void (e.style.visibility = "hidden");
    // The keyboard of a phone takes a part of the window.
    const seen = window.visualViewport ?? { offsetLeft: 0, offsetTop: 0, width: innerWidth, height: innerHeight };
    const { offsetWidth: w, offsetHeight: h } = e;
    const [above, below] = [s.top - gap - h, s.bottom + gap];
    const low = seen.offsetTop + seen.height - 8;
    const fits = side === "above" ? above >= seen.offsetTop + 8 : below + h > low && above >= seen.offsetTop + 8;
    e.style.visibility = "visible";
    e.style.opacity = "1";
    e.style.left = `${Math.max(seen.offsetLeft + 8, Math.min(s.left, seen.offsetLeft + seen.width - w - 8))}px`;
    e.style.top = `${Math.max(seen.offsetTop + 8, Math.min(fits ? above : below, low - h))}px`;
  }, [side, gap]);
  React.useLayoutEffect(place);
  React.useEffect(() => {
    const all: [EventTarget | null, string][] = [[window, "scroll"], [window, "resize"], [window.visualViewport, "resize"], [window.visualViewport, "scroll"]];
    all.forEach(([t, e]) => t?.addEventListener(e, place, true));
    const size = new ResizeObserver(place);
    size.observe(box.current!);
    return () => (all.forEach(([t, e]) => t?.removeEventListener(e, place, true)), size.disconnect());
  }, [place]);
  return createPortal(
    // Not `visibility`: a field that is hidden like that cannot get the cursor when it appears.
    <div {...props} ref={box} style={{ opacity: 0 }} className={cn("fixed z-50 max-w-[calc(100vw-1rem)] rounded-lg border border-outline bg-popover font-sans text-ink shadow-xl", className)}>
      {children}
    </div>,
    document.body,
  );
}

export interface Option {
  id: string;
  label: string;
  about?: string;
  icon?: React.ReactNode;
  /** Of a group; shown above the first of it. */
  group?: string;
  keys?: string;
}
/** A list from which one is chosen while the keyboard stays somewhere else. */
export function Options({ id, label, options, active, wide, onActive, onPick }: { /** As wide as what is around it. */ wide?: boolean; id: string; label: string; options: Option[]; active: number; onActive: (i: number) => void; onPick: (i: number) => void }) {
  const list = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => void list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }), [active, options]);
  return (
    <div ref={list} id={id} role="listbox" aria-label={label} className={cn("max-w-full overflow-y-auto p-1", wide ? "min-h-0 flex-1" : "max-h-72 w-72")}>
      {options.map((o, i) => (
        <React.Fragment key={o.id}>
          {o.group && o.group !== options[i - 1]?.group ? (
            <div role="presentation" className="px-2 pt-2 pb-1 text-[11px] font-medium text-ink-muted">
              {o.group}
            </div>
          ) : null}
          <div
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            aria-label={o.label}
            // The text keeps the keyboard.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(i)}
            onPointerMove={() => i !== active && onActive(i)}
            className="flex min-h-8 cursor-default items-center gap-2 rounded-[6px] px-2 py-1 text-[13px] aria-selected:bg-ink/10 pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-muted"
          >
            {o.icon ? <span className="flex w-5 shrink-0 justify-center">{o.icon}</span> : null}
            <span className="min-w-0 flex-1">
              <span className="block truncate">{o.label}</span>
              {o.about ? <span className="block truncate text-xs text-ink-muted">{o.about}</span> : null}
            </span>
            {o.keys ? <kbd className="shrink-0 font-mono text-[11px] text-ink-muted pointer-coarse:hidden">{o.keys}</kbd> : null}
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}
