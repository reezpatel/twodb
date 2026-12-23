import type { RefObject } from "react";
import { AppShellHeader, Button, IconButton, Input } from "@twodb/blocks";
import { PanelLeft, PanelLeftClose, Plus, Search, X } from "lucide-react";
import { Link } from "../../lib/router";

export function TopBar({
  search,
  onSearch,
  onSubmit,
  searchRef,
  navOpen,
  onToggleNav,
}: {
  search: string;
  onSearch: (v: string) => void;
  onSubmit: (v: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  navOpen: boolean;
  onToggleNav: () => void;
}) {
  return (
    <AppShellHeader className="h-14 gap-2 border-b border-outline px-4 sm:gap-3 sm:px-6">
      <Button type="button" variant="ghost" size="iconSm" onClick={onToggleNav} aria-label={navOpen ? "Hide navigation" : "Show navigation"}>
        {navOpen ? <PanelLeftClose aria-hidden /> : <PanelLeft aria-hidden />}
      </Button>
      <div id="tt-header-title" className="min-w-0 flex-1" />
      <form
        className="group relative ml-auto flex w-full max-w-sm items-center"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(search);
        }}
      >
        <Search className="pointer-events-none absolute left-3 size-4 text-ink-muted" />
        <Input
          size="compact"
          appearance="bare"
          ref={searchRef}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search everything — names, specs, tags, labels…"
          className="h-8 rounded-[6px] border-outline/40 bg-white/8 pr-16 pl-9 font-normal focus-visible:outline-0 focus:ring-1 focus:ring-[color-mix(in_oklab,var(--ion-deep)_55%,black)]"
        />
        {search ? (
          <IconButton label="Clear search" size="sm" className="absolute right-2" onClick={() => onSubmit("")}>
            <X className="size-3.5" />
          </IconButton>
        ) : (
          <kbd className="pointer-events-none absolute right-3 hidden rounded-[3px] border border-ink/20 px-1.5 py-[3px] font-sans text-[11px] leading-none font-light text-ink-muted/70 sm:block">
            ⌘K
          </kbd>
        )}
      </form>
      <Button asChild size="compact" className="px-2.5 md:px-3">
        <Link to="/items/new" aria-label="Add item">
          <Plus className="size-4 md:size-3.5" />
          <span className="hidden md:inline">Add item</span>
        </Link>
      </Button>
    </AppShellHeader>
  );
}
