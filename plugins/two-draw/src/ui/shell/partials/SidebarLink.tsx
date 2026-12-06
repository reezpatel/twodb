import type { ReactNode } from "react";
import { cn } from "@twodb/blocks";
import { useTwoDraw } from "../../lib/two-draw-context.js";

export function SidebarLink({ to, icon, children, end }: { to: string; icon: ReactNode; children: ReactNode; end?: boolean }) {
  const { router, href } = useTwoDraw();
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

export function SidebarSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-4">
      <div className="group/sec flex h-6 items-center justify-between px-2">
        <span className="text-[11.5px] font-semibold text-ink-muted">{title}</span>
        <span className="opacity-0 group-hover/sec:opacity-100">{action}</span>
      </div>
      {children}
    </div>
  );
}
