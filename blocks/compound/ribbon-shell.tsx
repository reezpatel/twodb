import * as React from "react";
import { Tooltip } from "radix-ui";
import { cn } from "../src/utils";
import { useLargeViewport } from "../src/use-large-viewport";

export interface RibbonItem {
  id: string;
  /** Shown beside the icon when it is pointed at, and read by screen readers. */
  label: string;
  icon: React.ReactNode;
  href: string;
  /** Opens it inside the app. A new tab still works with `href`. */
  onOpen?: () => void;
  active?: boolean;
}
export interface RibbonShellProps {
  /** Of the whole ribbon, for screen readers. */
  label: string;
  items: RibbonItem[];
  /** Before the items, such as the choice of the workspace. Always visible, also if the items scroll. */
  start?: React.ReactNode;
  /** After the items, such as the account. */
  end?: React.ReactNode;
  /** Fills all of the rest. */
  children: React.ReactNode;
}

const button =
  "relative flex size-10 shrink-0 cursor-default items-center justify-center rounded-md outline-none hover:bg-ink/[0.05] focus-visible:outline-2 focus-visible:outline-ion-deep pointer-coarse:size-11 [&_svg]:size-4 [&_svg]:stroke-[1.5]";

function Hint({ label, side, children }: { label: string; side: "right" | "top"; children: React.ReactNode }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side={side} sideOffset={6} className="typ-hint-inverse z-50 rounded-sm bg-ink px-2 py-1 whitespace-nowrap">
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** A frame around several apps: a thin ribbon with their icons, and the open one beside it. On a small screen the ribbon is at the bottom. */
export function RibbonShell({ label, items, start, end, children }: RibbonShellProps) {
  const large = useLargeViewport();
  const active = React.useRef<HTMLAnchorElement>(null);
  const current = items.find((i) => i.active)?.id;
  // The open one is always seen, also after the window was made smaller.
  React.useEffect(() => {
    const list = active.current?.closest("ul");
    if (!list) return;
    const watch = new ResizeObserver(() => active.current?.scrollIntoView({ block: "nearest", inline: "nearest" }));
    watch.observe(list);
    return () => watch.disconnect();
  }, [current]);
  return (
    <Tooltip.Provider delayDuration={200}>
      <div data-slot="ribbon-shell" className="flex h-full w-full flex-col-reverse overflow-hidden bg-paper lg:flex-row">
        <nav aria-label={label} className="flex shrink-0 items-center gap-1 border-t border-outline bg-card px-1 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:w-13 lg:flex-col lg:border-t-0 lg:border-r lg:px-0 lg:py-1.5">
          {start}
          <ul className="flex min-h-0 min-w-0 flex-1 gap-1 overflow-auto p-0.5 [scrollbar-width:none] lg:flex-col">
            {items.map((i) => (
              <li key={i.id}>
                <Hint label={i.label} side={large ? "right" : "top"}>
                  <a
                    ref={i.active ? active : undefined}
                    href={i.href}
                    aria-label={i.label}
                    aria-current={i.active ? "page" : undefined}
                    className={cn(button, i.active ? "bg-ink/10" : "opacity-65 hover:opacity-100 focus-visible:opacity-100")}
                    onClick={(e) => {
                      if (!i.onOpen || e.metaKey || e.ctrlKey || e.shiftKey) return;
                      e.preventDefault();
                      i.onOpen();
                    }}
                  >
                    {i.icon}
                  </a>
                </Hint>
              </li>
            ))}
          </ul>
          {end}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </Tooltip.Provider>
  );
}

/** For `start` and `end`, such as one that opens a menu. */
export function RibbonButton({ label, className, ...props }: React.ComponentProps<"button"> & { label: string }) {
  return <button type="button" title={label} aria-label={label} data-slot="ribbon-button" className={cn(button, className)} {...props} />;
}
