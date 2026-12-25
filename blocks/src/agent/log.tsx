import * as React from "react";
import { ArrowDown } from "lucide-react";

export interface AgentLogProps {
  label: string;
  children: React.ReactNode;
  /** Older ones exist that are not here. Called when the top comes near. */
  onOlder?: () => void;
  /** Whether the end can be seen, each time that this changes. */
  onEnd?: (there: boolean) => void;
}

/** What an agent does, from old to new. At the end, it stays at the end; otherwise it stays where it is. */
export function AgentLog({ label, children, onOlder, onEnd }: AgentLogProps) {
  const box = React.useRef<HTMLDivElement>(null);
  const inside = React.useRef<HTMLDivElement>(null);
  const sticky = React.useRef(true);
  /** How far it is from the end, for older ones that are added above. */
  const fromEnd = React.useRef(0);
  const asked = React.useRef(false);
  const told = React.useRef<boolean>(undefined);
  const [atEnd, setAtEnd] = React.useState(true);
  const now = React.useRef({ onOlder, onEnd });
  now.current = { onOlder, onEnd };

  const look = React.useCallback(() => {
    const b = box.current;
    if (!b?.clientHeight) return;
    fromEnd.current = b.scrollHeight - b.scrollTop;
    const there = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
    if (there !== told.current) now.current.onEnd?.((told.current = there));
    sticky.current = there;
    setAtEnd(there);
    if (b.scrollTop < 300 && now.current.onOlder && !asked.current) {
      asked.current = true;
      now.current.onOlder();
    }
  }, []);
  React.useLayoutEffect(() => {
    const b = box.current;
    if (!onOlder || !b) return;
    // Older ones were added, or can be asked for again.
    if (asked.current && !sticky.current) b.scrollTop = b.scrollHeight - fromEnd.current;
    asked.current = false;
  }, [onOlder, children]);
  React.useEffect(() => {
    const o = new ResizeObserver(() => {
      if (sticky.current && box.current) box.current.scrollTop = box.current.scrollHeight;
      look();
    });
    if (box.current) o.observe(box.current);
    if (inside.current) o.observe(inside.current);
    return () => o.disconnect();
  }, [look]);

  return (
    <div data-slot="agent-log" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={box} role="log" aria-label={label} aria-live="off" tabIndex={0} onScroll={look} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ion-deep)]">
        <div ref={inside} className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-end gap-3 px-4 py-4">
          {children}
        </div>
      </div>
      {atEnd ? null : (
        <button
          type="button"
          aria-label="To the end"
          onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight })}
          className="absolute right-4 bottom-3 z-10 flex size-10 items-center justify-center rounded-full border border-outline bg-popover text-ink shadow-lg outline-none hover:bg-elevation-5 focus-visible:outline-2 focus-visible:outline-ion-deep [&_svg]:size-4"
        >
          <ArrowDown />
        </button>
      )}
    </div>
  );
}
