import { Outlet } from "../../lib/host-router";
import { AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Button, Select, Sidebar } from "@twodb/blocks";
import { PanelLeft, PanelLeftClose } from "lucide-react";
import { useShellNav } from "./useShellNav";
import { useSidebarToggle } from "../../lib/useSidebarToggle";
import { useSpaces } from "../../lib/queries";
import { useRouter, useNavigate } from "../../lib/host-router";

/**
 * Fincal's own shell inside the console page: the Blocks nav sidebar (spaces → sections) and a header with the
 * Space picker. Identity, theme and sign-out belong to the console, so they are not repeated here.
 */
export function Shell({ children }: { children?: React.ReactNode }) {
  const { sections, activeId, onSelect } = useShellNav();
  const nav = useNavigate();
  const { pathname } = useRouter();
  const { data: spaces = [] } = useSpaces();
  const { open: navOpen, toggle: toggleNav } = useSidebarToggle("fincal.nav-open");
  const section = pathname.split("/")[3] ?? "overview";
  const spaceId = /^\/s\/([^/]+)/.exec(pathname)?.[1];

  return (
    <AppShell>
      <AppShellBody>
        <Sidebar title="Fincal" open={navOpen} sections={sections} activeId={activeId} onSelect={(item) => onSelect(item.id)} />
        <AppShellMain>
          <AppShellHeader className="h-12 gap-3 border-b border-outline px-6 text-sm">
            <Button type="button" variant="ghost" size="iconSm" onClick={toggleNav} aria-label={navOpen ? "Hide navigation" : "Show navigation"}>
              {navOpen ? <PanelLeftClose aria-hidden /> : <PanelLeft aria-hidden />}
            </Button>
            {spaceId ? (
              <Select
                span="auto"
                value={spaceId}
                onValueChange={(v) => {
                  localStorage.setItem("fincal.space", v);
                  nav(`/s/${v}/${section}`);
                }}
                aria-label="Space"
                options={spaces.map((s) => ({ value: s.id, label: s.name }))}
              />
            ) : null}
          </AppShellHeader>
          <AppShellContent>{children ?? <Outlet />}</AppShellContent>
        </AppShellMain>
      </AppShellBody>
    </AppShell>
  );
}
