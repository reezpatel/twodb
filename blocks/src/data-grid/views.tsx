import * as React from "react";
import { ImageIcon } from "lucide-react";
import { cn } from "../utils";

/** The height of a `ListLine` in pixels, for `VirtualList`. */
export const LIST_LINE_HEIGHT = 44;
/** A row in a list: its title, and a few values at the end. Opening it is one button over all of it. */
export function ListLine({ title, icon, values, menu, active, onOpen }: { title: string; icon?: React.ReactNode; values?: React.ReactNode; menu?: React.ReactNode; active?: boolean; onOpen: () => void }) {
  return (
    <div data-slot="list-line" className={cn("typ-body relative flex h-full items-center gap-3 border-b border-outline px-3 hover:bg-ink/[0.04]", active && "bg-ion-deep/[0.07]")}>
      <button type="button" aria-label={title} aria-current={active || undefined} onClick={onOpen} className="absolute inset-0 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]" />
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-2 typ-body [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:typ-hint">
        {icon}
        <span className="typ-body-bold truncate leading-5 ">{title}</span>
      </span>
      {values ? <span className="pointer-events-none relative hidden max-w-[55%] shrink-0 items-center gap-4 overflow-hidden sm:flex [&>*]:max-w-40">{values}</span> : null}
      {menu ? <span role="presentation" className="relative z-10 shrink-0">{menu}</span> : null}
    </div>
  );
}

/** Cards beside each other. More are asked for when the end comes near. */
export function CardGrid({ label, children, onNearEnd, footer }: { label: string; children: React.ReactNode; onNearEnd?: () => void; footer?: React.ReactNode }) {
  const box = React.useRef<HTMLDivElement>(null);
  const look = () => {
    const b = box.current;
    if (b && b.scrollTop + b.clientHeight > b.scrollHeight - 800) onNearEnd?.();
  };
  React.useEffect(look);
  return (
    <div ref={box} data-slot="card-grid" onScroll={look} className="min-h-0 flex-1 overflow-y-auto p-3">
      <ul aria-label={label} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3">
        {children}
      </ul>
      {footer ? <div className="flex justify-center p-3">{footer}</div> : null}
    </div>
  );
}
export interface PictureCardProps {
  title: string;
  icon?: React.ReactNode;
  /** `null`: there is none. Missing while it is loaded. */
  picture?: string | null;
  values?: React.ReactNode;
  menu?: React.ReactNode;
  active?: boolean;
  onOpen: () => void;
  /** Called once when it comes near what is seen. */
  onSeen?: () => void;
}
export function PictureCard({ title, icon, picture, values, menu, active, onOpen, onSeen }: PictureCardProps) {
  const card = React.useRef<HTMLLIElement>(null);
  const seen = React.useRef(onSeen);
  seen.current = onSeen;
  React.useEffect(() => {
    const look = new IntersectionObserver((all) => all.some((e) => e.isIntersecting) && (look.disconnect(), seen.current?.()), { rootMargin: "300px" });
    look.observe(card.current!);
    return () => look.disconnect();
  }, []);
  return (
    <li ref={card} data-slot="picture-card" className={cn("typ-body relative flex flex-col overflow-hidden rounded-[8px] border bg-elevation-4 [contain-intrinsic-size:auto_220px] [content-visibility:auto] hover:border-stone-hatch", active ? "border-ion-deep" : "border-outline")}>
      <span aria-hidden className="flex h-32 shrink-0 items-center justify-center bg-ink/[0.06] typ-hint opacity-60 [&_svg]:size-7">
        {picture ? <img src={picture} alt="" draggable={false} className="size-full object-cover" /> : <ImageIcon />}
      </span>
      <button type="button" aria-label={title} aria-current={active || undefined} onClick={onOpen} className="absolute inset-0 rounded-[8px] outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]" />
      <span className="typ-body pointer-events-none relative flex flex-col gap-1.5 p-2.5 ">
        <span className={cn("flex items-center gap-1.5 typ-body [&_svg]:size-4 [&_svg]:shrink-0", menu && "pr-7")}>
          {icon}
          <span className="typ-body-bold line-clamp-2 leading-[18px] [overflow-wrap:anywhere]">{title}</span>
        </span>
        {values}
      </span>
      {menu ? <span role="presentation" className="absolute top-[8.4rem] right-1.5 z-10">{menu}</span> : null}
    </li>
  );
}

/**
 * Lets entries inside be dragged to a day: elements with `data-event` to those with `data-day`, as in `MonthGrid`. Only with a mouse;
 * otherwise there has to be a menu.
 */
export function DayDrag({ onDrop, nameOf, children }: { onDrop?: (id: string, day: string) => void; nameOf: (id: string) => string; children: React.ReactNode }) {
  const [drag, setDrag] = React.useState<{ id: string; x: number; y: number; at?: DOMRect }>();
  const now = React.useRef({ onDrop });
  now.current = { onDrop };
  const dayAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day]");
  const down = (e: React.PointerEvent) => {
    const from = (e.target as Element).closest<HTMLElement>("[data-event]");
    if (!onDrop || !from || e.button || e.pointerType !== "mouse" || (e.target as Element).closest("[data-still]")) return;
    const id = from.dataset["event"]!;
    const [x0, y0] = [e.clientX, e.clientY];
    let began = false;
    const move = (m: PointerEvent) => {
      if (!began && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return;
      if (!began) document.body.style.userSelect = "none";
      began = true;
      setDrag({ id, x: m.clientX, y: m.clientY, at: dayAt(m.clientX, m.clientY)?.getBoundingClientRect() });
    };
    const end = (day?: string) => {
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", key, true);
      setDrag(undefined);
      if (!began) return;
      const none = (c: Event) => (c.stopPropagation(), c.preventDefault());
      window.addEventListener("click", none, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", none, true));
      if (day) now.current.onDrop?.(id, day);
    };
    const up = (u: PointerEvent) => end(dayAt(u.clientX, u.clientY)?.dataset["day"]);
    const stop = () => end();
    const key = (k: KeyboardEvent) => k.key === "Escape" && (k.stopPropagation(), stop());
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", key, true);
  };
  return (
    <div data-slot="day-drag" onPointerDown={down} onDragStart={(e) => e.preventDefault()} className="flex min-h-0 min-w-0 flex-1">
      {children}
      {drag?.at ? <div aria-hidden className="pointer-events-none fixed z-40 border-2 border-ion-deep" style={{ left: drag.at.left, top: drag.at.top, width: drag.at.width, height: drag.at.height }} /> : null}
      {drag ? (
        <div aria-hidden className="typ-body pointer-events-none fixed z-50 max-w-64 truncate rounded-sm border border-ion-deep bg-popover px-3 py-1.5 shadow-xl" style={{ left: drag.x + 10, top: drag.y + 10 }}>
          {nameOf(drag.id)}
        </div>
      ) : null}
    </div>
  );
}
/** One entry beside a calendar, to be dragged into it. */
export function DragEntry({ id, title, onOpen, menu }: { id: string; title: string; onOpen: () => void; menu?: React.ReactNode }) {
  return (
    <li data-event={id} className="typ-body relative flex min-h-9 items-center gap-1 rounded-sm border border-outline bg-elevation-4 pr-1 pl-2.5 hover:border-stone-hatch">
      <button type="button" aria-label={title} onClick={onOpen} className="absolute inset-0 rounded-sm outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]" />
      <span className="typ-body pointer-events-none relative min-w-0 flex-1 truncate leading-5">{title}</span>
      {menu ? <span role="presentation" data-still="" className="relative z-10 shrink-0">{menu}</span> : null}
    </li>
  );
}
