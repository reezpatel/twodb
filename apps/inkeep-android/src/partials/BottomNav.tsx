import { BookMarked, Pin, Settings } from "lucide-react";
import { cn } from "@twodb/blocks";
import type { Page } from "../state/AppProvider";

interface Props {
  page: Page;
  onNavigate: (page: Page) => void;
}

type Tab = { id: "boards" | "bookmarks" | "settings"; label: string; icon: React.ReactNode; page: Page };

const TABS: Tab[] = [
  { id: "boards", label: "Boards", icon: <Pin className="size-5" />, page: { kind: "boards" } },
  { id: "bookmarks", label: "Bookmarks", icon: <BookMarked className="size-5" />, page: { kind: "bookmarks" } },
  { id: "settings", label: "Settings", icon: <Settings className="size-5" />, page: { kind: "settings" } },
];

/** Fixed bottom tab bar (mobile). Highlights the section that owns the current page. */
export function BottomNav({ page, onNavigate }: Props) {
  const active = page.kind === "board" ? "boards" : page.kind;
  return (
    <nav aria-label="Primary" className="sticky bottom-0 z-40 border-t border-outline bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <div className="mx-auto flex h-16 max-w-md items-stretch">
        {TABS.map((t) => {
          const selected = active === t.id;
          return (
            <button
              key={t.id}
              type="button"
              aria-current={selected ? "page" : undefined}
              onClick={() => onNavigate(t.page)}
              className={cn("flex flex-1 flex-col items-center justify-center gap-1 text-xs transition-colors", selected ? "text-ink" : "text-ink-muted active:text-ink")}
            >
              {t.icon}
              <span className={cn("font-medium", selected && "font-semibold")}>{t.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

