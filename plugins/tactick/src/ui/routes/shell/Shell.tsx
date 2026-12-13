import { useEffect, useState } from "react";
import { Outlet, useNavigate } from "react-router";
import { Moon, PanelLeftClose, PanelLeftOpen, Search, Sun } from "lucide-react";
import { AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain, Button, Sidebar } from "@twodb/blocks";
import { useShellNav } from "./useShellNav";
import { CommandPalette } from "./CommandPalette";
import { getTheme, setTheme } from "../../lib/theme";
import { useSidebarToggle } from "./useSidebarToggle";

export function Shell() {
  const { sections, activeId, onSelect } = useShellNav();
  const nav = useNavigate();
  const [palette, setPalette] = useState(false);
  const { open: navOpen, toggle: toggleNav } = useSidebarToggle("twoplan.nav-open");
  const [dark, setDark] = useState(() => (getTheme() === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : getTheme() === "dark"));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
          sections={[{ id: "search", items: [{ id: "__search", label: "Search", icon: <Search />, shortcut: "⌘K" }] }, ...sections]}
          footerItems={[
            { id: "__theme", label: dark ? "Light mode" : "Dark mode", icon: dark ? <Sun /> : <Moon /> },
            { id: "__signout", label: "Sign out" },
          ]}
          activeId={activeId}
          onSelect={({ id }) => (id === "__search" ? setPalette(true) : id === "__theme" ? toggleTheme() : id === "__signout" ? onSelect("/") : onSelect(id))}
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
      <CommandPalette
        open={palette}
        onOpenChange={setPalette}
        onGo={(path) => {
          setPalette(false);
          nav(path);
        }}
      />
    </AppShell>
  );
}
