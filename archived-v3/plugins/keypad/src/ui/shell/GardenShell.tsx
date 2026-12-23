import { PluginSurface } from "@twodb/blocks";
import { useEffect, useState, type ReactNode } from "react";
import { Sidebar } from "./Sidebar.js";
import { QuickSearch } from "./QuickSearch.js";
import { ShellContext } from "./ShellContext.js";
import { RowPeek } from "../peek/RowPeek.js";

const WIDTH_KEY = "garden.sidebarWidth";

/** Sidebar (resizable, collapsible) + routed main area + global overlays (peek, ⌘K). `children` = the routed page. */
export function GardenShell({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 260);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("garden.sidebarCollapsed") === "1");
  const [search, setSearch] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch((s) => !s);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "\\") setCollapsed((c) => (localStorage.setItem("garden.sidebarCollapsed", c ? "0" : "1"), !c));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setCol = (c: boolean) => (localStorage.setItem("garden.sidebarCollapsed", c ? "1" : "0"), setCollapsed(c));

  return (
    <ShellContext.Provider value={{ collapsed, expand: () => setCol(false), openSearch: () => setSearch(true) }}>
      <PluginSurface className="flex min-h-0 overflow-hidden bg-paper text-ink selection:bg-ion/55">
        {!collapsed ? (
          <Sidebar
            onSearch={() => setSearch(true)}
            onCollapse={() => setCol(true)}
            width={width}
            onWidthChange={(next) => {
              setWidth(next);
              localStorage.setItem(WIDTH_KEY, String(next));
            }}
          />
        ) : null}
        <main className="min-w-0 flex-1">{children}</main>
        <RowPeek />
        <QuickSearch open={search} onOpenChange={setSearch} />
      </PluginSurface>
    </ShellContext.Provider>
  );
}
