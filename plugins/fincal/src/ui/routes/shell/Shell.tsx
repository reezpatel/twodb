import { Outlet } from "../../lib/host-router";
import { NavSidebar, AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, NavSidebarToggle } from "@twodb/blocks";
import { useShellNav } from "./useShellNav";
import { useSidebarToggle } from "../../lib/useSidebarToggle";
import { useSpaces } from "../../lib/queries";
import { selectCls } from "../../components/Ui";
import { useRouter, useNavigate } from "../../lib/host-router";

/**
 * Fincal's own shell inside the console page: the Blocks nav sidebar (spaces → sections) and a header with the
 * Space picker. Identity, theme and sign-out belong to the console, so they are not repeated here.
 */
export function Shell({ children }: { children?: React.ReactNode }) {
  const { groups, activeId, onSelect } = useShellNav();
  const nav = useNavigate();
  const { pathname } = useRouter();
  const { data: spaces = [] } = useSpaces();
  const { open: navOpen, toggle: toggleNav } = useSidebarToggle("fincal.nav-open");
  const section = pathname.split("/")[3] ?? "overview";
  const spaceId = /^\/s\/([^/]+)/.exec(pathname)?.[1];

  return (
    <AppShell>
      <AppShellBody>
        <NavSidebar open={navOpen} groups={groups} activeId={activeId} activeWorkspace="Fincal" workspaces={[]} onSelect={onSelect} />
        <AppShellMain>
          <AppShellHeader className="h-12 gap-3 border-b border-outline px-6 text-sm">
            <NavSidebarToggle open={navOpen} onToggle={toggleNav} aria-label={navOpen ? "Hide navigation" : "Show navigation"} />
            {spaceId ? (
              <select
                className={`${selectCls} !w-auto`}
                value={spaceId}
                onChange={(e) => {
                  localStorage.setItem("fincal.space", e.target.value);
                  nav(`/s/${e.target.value}/${section}`);
                }}
                aria-label="Space"
              >
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : null}
          </AppShellHeader>
          <AppShellContent>{children ?? <Outlet />}</AppShellContent>
        </AppShellMain>
      </AppShellBody>
    </AppShell>
  );
}
