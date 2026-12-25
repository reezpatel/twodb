import * as React from "react";
import { ArrowDown } from "lucide-react";

export interface MessageScrollerProps {
  label: string;
  /** From old to new. Each entry that can be jumped to has a `data-key`. */
  children: React.ReactNode;
  /** There are older or newer ones that are not here. */
  before: boolean;
  after: boolean;
  /** Called when the top or the bottom comes near, also several times. */
  onStart: () => void;
  onEnd: () => void;
  /** Goes to this entry whenever `turn` changes. `"end"` is the newest one. */
  goTo?: { key: string; where: "center" | "top"; turn: number };
  /** The last entry that can be seen as a whole, and whether nothing is below it. */
  onSeen?: (key: string, atEnd: boolean) => void;
  /** Pressing the button in the corner, which is there while the newest ones cannot be seen. */
  onNewest: () => void;
  /** How many of them are new. */
  news?: number;
}

const NEAR = 700;

/**
 * Messages that are loaded in both directions. What can be seen stays where it is when others are added above, when pictures
 * get their size, or when the window changes. At the end, it stays at the end.
 */
export function MessageScroller({ label, children, before, after, onStart, onEnd, goTo, onSeen, onNewest, news = 0 }: MessageScrollerProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const inside = React.useRef<HTMLDivElement>(null);
  const sticky = React.useRef(true);
  /** The first entry that can be seen, and how far it is from the top. */
  const anchor = React.useRef<{ key: string; top: number } | null>(null);
  /** Where it was scrolled to when `anchor` was noted. */
  const noted = React.useRef(0);
  const [atEnd, setAtEnd] = React.useState(true);
  const now = React.useRef({ before, after, onStart, onEnd, onSeen });
  now.current = { before, after, onStart, onEnd, onSeen };

  const rows = () => [...(inside.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [])];
  /** Notes what can be seen, and asks for more. */
  const look = React.useCallback(() => {
    const b = box.current;
    // While it is hidden, nothing in it was seen.
    if (!b?.clientHeight) return;
    const { before, after, onStart, onEnd, onSeen } = now.current;
    const view = b.getBoundingClientRect();
    const all = rows();
    const first = all.find((r) => r.getBoundingClientRect().bottom > view.top + 1);
    anchor.current = first ? { key: first.dataset["key"]!, top: first.getBoundingClientRect().top - view.top } : null;
    noted.current = b.scrollTop;
    const below = b.scrollHeight - b.scrollTop - b.clientHeight;
    sticky.current = !after && below < 48;
    setAtEnd(sticky.current);
    // One that is larger than the window counts once its end was seen.
    const last = all.findLast((r) => r.getBoundingClientRect().bottom <= view.bottom + 12);
    if (last) onSeen?.(last.dataset["key"]!, sticky.current);
    if (before && b.scrollTop < NEAR) onStart();
    if (after && below < NEAR) onEnd();
  }, []);
  /** Puts what was seen back to where it was. */
  const hold = React.useCallback(() => {
    const b = box.current;
    if (!b?.clientHeight) return;
    // The user may have scrolled on, and the browser has not told yet. At the very end, it was the browser, as there is less now.
    const cut = b.scrollHeight - b.scrollTop - b.clientHeight < 1;
    const moved = cut ? 0 : b.scrollTop - noted.current;
    if (sticky.current && !now.current.after && !moved) b.scrollTop = b.scrollHeight;
    else if (anchor.current) {
      const row = inside.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(anchor.current.key)}"]`);
      if (row) b.scrollTop += row.getBoundingClientRect().top - b.getBoundingClientRect().top - anchor.current.top + moved;
    }
    look();
  }, [look]);

  const turn = goTo?.turn;
  const done = React.useRef<number>(undefined);
  const wanted = React.useRef(turn);
  wanted.current = turn;
  React.useLayoutEffect(() => {
    const b = box.current;
    if (b?.clientHeight && goTo && done.current !== goTo.turn) {
      const row = goTo.key === "end" ? undefined : inside.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(goTo.key)}"]`);
      // Until it is loaded, it waits.
      if (row || (goTo.key === "end" && !after)) {
        done.current = goTo.turn;
        sticky.current = !row;
        if (row) {
          const [r, v] = [row.getBoundingClientRect(), b.getBoundingClientRect()];
          b.scrollTop += r.top - v.top - (goTo.where === "top" ? 64 : Math.max(24, (v.height - r.height) / 2));
          look();
          return;
        }
      }
    }
    hold();
  }, [children, before, after, turn, goTo, hold, look]);
  const [, again] = React.useState(0);
  React.useEffect(() => {
    // Hidden while it had to go somewhere: it goes there now.
    const o = new ResizeObserver(() => (box.current?.clientHeight && wanted.current !== done.current ? again((n) => n + 1) : hold()));
    if (box.current) o.observe(box.current);
    if (inside.current) o.observe(inside.current);
    return () => o.disconnect();
  }, [hold]);

  /** Arrow keys go from message to message. */
  const step = (e: React.KeyboardEvent) => {
    if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || !(e.target as HTMLElement).matches("[role=log], article")) return;
    e.preventDefault();
    const all = [...(inside.current?.querySelectorAll<HTMLElement>("article") ?? [])];
    const view = box.current!.getBoundingClientRect();
    const at = all.indexOf(e.target as HTMLElement);
    const next = at < 0 ? all.findLast((a) => a.getBoundingClientRect().bottom <= view.bottom + 12) : all[at + (e.key === "ArrowUp" ? -1 : 1)];
    next?.focus();
  };

  return (
    <div data-slot="message-scroller" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={box} role="log" aria-label={label} aria-live="off" tabIndex={0} onScroll={look} onKeyDown={step} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)] [overflow-anchor:none]">
        <div ref={inside} className="flex min-h-full flex-col justify-end py-3">
          {children}
        </div>
      </div>
      {atEnd ? null : (
        <button
          type="button"
          aria-label={news ? `To the newest messages, ${news} new` : "To the newest messages"}
          onClick={onNewest}
          className="absolute right-4 bottom-3 z-10 flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-full border border-outline bg-popover px-2.5 font-sans text-xs text-ink shadow-lg outline-none hover:bg-elevation-5 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
        >
          <ArrowDown aria-hidden />
          {news ? <span aria-hidden className="rounded-full bg-info px-1.5 leading-4 text-info-foreground">{news}</span> : null}
        </button>
      )}
    </div>
  );
}
