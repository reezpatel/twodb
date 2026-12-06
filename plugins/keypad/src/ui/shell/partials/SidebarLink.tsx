import type { ReactNode } from "react";
import { cn } from "@twodb/blocks";
import { useKeypad } from "../../lib/keypad-context.js";

export function SidebarLink({ to, icon, children, end }: { to: string; icon: ReactNode; children: ReactNode; end?: boolean }) {
  const { router, href } = useKeypad();
  const isActive = end ? router.path === to : router.path === to || router.path.startsWith(`${to}/`);
  return (
    <a
      href={href(to)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        router.navigate(to);
      }}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "flex h-[30px] items-center gap-2 rounded-md px-2 text-[13.5px] hover:bg-ink/[0.05]",
        isActive ? "bg-ink/[0.07] font-medium text-ink" : "text-ink/85",
      )}
    >
      <span className="flex size-4 items-center justify-center text-ink-muted">{icon}</span>
      {children}
    </a>
  );
}

export function SidebarSection({
  title,
  titleTo,
  action,
  children,
}: {
  title: string;
  /** Makes the title a link (a Space's name opens everything in that Space). */
  titleTo?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { router, href } = useKeypad();
  const active = titleTo ? router.path === titleTo : false;
  return (
    <div className="mt-3">
      <div className="group/sec flex h-[30px] items-center gap-1 pr-1">
        {titleTo ? (
          <a
            href={href(titleTo)}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              router.navigate(titleTo);
            }}
            aria-current={active ? "page" : undefined}
            title={`Everything in ${title}`}
            className={cn(
              "flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-[13.5px] hover:bg-ink/[0.05]",
              active ? "bg-ink/[0.07] font-semibold text-ink" : "font-semibold text-ink/90",
            )}
          >
            <span className="size-2 shrink-0 rounded-sm bg-ion-deep/70" aria-hidden />
            <span className="truncate">{title}</span>
          </a>
        ) : (
          <span className="min-w-0 flex-1 truncate px-2 text-[13.5px] font-semibold text-ink/90">{title}</span>
        )}
        <span className={cn("transition-opacity", active ? "opacity-100" : "opacity-0 group-hover/sec:opacity-100")}>{action}</span>
      </div>
      {children}
    </div>
  );
}
