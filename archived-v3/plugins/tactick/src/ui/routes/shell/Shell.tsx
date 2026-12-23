import { useState } from "react";
import { Outlet } from "react-router";
import { Moon, PanelLeftClose, PanelLeftOpen, Plus, Settings, Sun } from "lucide-react";
import { AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Button, Sidebar } from "@twodb/blocks";
import { useShellNav } from "./useShellNav";
import { CreateBoardDialog } from "../boards/CreateBoardDialog";
import { getTheme, setTheme } from "../../lib/theme";
import { useSidebarToggle } from "./useSidebarToggle";

export function Shell() {
  const { sections, activeId, onSelect } = useShellNav();
  const [creating, setCreating] = useState(false);
  const { open: navOpen, toggle: toggleNav } = useSidebarToggle("tactick.nav-open");
  const [dark, setDark] = useState(() => (getTheme() === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : getTheme() === "dark"));
  const toggleTheme = () => {
    const next = dark ? "light" : "dark";
    setTheme(next);
    setDark(!dark);
  };
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Tactick"
          open={navOpen}
          sections={[
            { id: "boards", label: "Workspace", items: [{ id: "/", label: "All boards", icon: <span className="font-mono text-xs">#</span> }] },
            ...sections,
            { id: "create", items: [{ id: "__create", label: "Create board", icon: <Plus /> }, { id: "/settings", label: "Workspace settings", icon: <Settings /> }] },
          ]}
          footerItems={[{ id: "__theme", label: dark ? "Light mode" : "Dark mode", icon: dark ? <Sun /> : <Moon /> }]}
          activeId={activeId}
          onSelect={({ id }) => (id === "__create" ? setCreating(true) : id === "__theme" ? toggleTheme() : onSelect(id))}
        />
        <AppShellMain>
          <AppShellHeader size="lg" inset="wide" weight="normal" bordered>
            <Button
              type="button"
              variant="ghost"
              size="iconSm"
              title={navOpen ? "Hide navigation" : "Show navigation"}
              onClick={toggleNav}
              aria-label={navOpen ? "Hide navigation" : "Show navigation"}
            >
              {navOpen ? <PanelLeftClose className="size-[18px]" strokeWidth={1.5} /> : <PanelLeftOpen className="size-[18px]" strokeWidth={1.5} />}
            </Button>
          </AppShellHeader>
          <AppShellContent>
            <Outlet />
          </AppShellContent>
        </AppShellMain>
      </AppShellBody>
      <CreateBoardDialog open={creating} onOpenChange={setCreating} />
    </AppShell>
  );
}
