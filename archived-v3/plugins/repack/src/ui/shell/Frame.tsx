import { AppShell, AppShellBody, AppShellContent, AppShellMain, IconButton, isLargeViewport } from "@twodb/blocks";
import { ScanLine } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useRoute } from "../lib/router";
import { useFrame } from "./hooks/useFrame";
import { SideNav } from "./partials/SideNav";
import { TopBar } from "./partials/TopBar";

export function Frame({ children }: { children: ReactNode }) {
  const f = useFrame();
  const [navOpen, setNavOpen] = useState(isLargeViewport);
  const route = useRoute();
  const activeCategory = f.section === "items" && !route.segments[1] ? route.query.get("category") : null;
  return (
    <div className="h-full">
      <AppShell>
        <AppShellBody>
          <SideNav section={f.section} activeCategory={activeCategory} open={navOpen} onOpenChange={setNavOpen} />
          <AppShellMain>
            <TopBar
              search={f.search}
              onSearch={(v) => {
                f.setSearch(v);
                if (f.section === "items" && !route.segments[1]) f.submitSearch(v);
              }}
              onSubmit={f.submitSearch}
              searchRef={f.searchRef}
              navOpen={navOpen}
              onToggleNav={() => setNavOpen((o) => !o)}
            />
            <AppShellContent className="block pb-10">{children}</AppShellContent>
          </AppShellMain>
        </AppShellBody>
      </AppShell>
      <IconButton
        label="Scan (S)"
        variant="floating"
        size="fab"
        onClick={f.openScan}
        className="fixed right-4 bottom-4 z-40 pb-[env(safe-area-inset-bottom)] md:right-6 md:bottom-6"
      >
        <ScanLine className="size-6" />
      </IconButton>
    </div>
  );
}
