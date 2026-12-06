import { useState, type ReactNode } from "react";
import { Cpu, KeyRound, LayoutDashboard, Plus, ScrollText, Server } from "lucide-react";
import {
  AppShell,
  AppShellBody,
  AppShellContent,
  AppShellHeader,
  AppShellMain,
  Button,
  NavSidebar,
  NavSidebarToggle,
  useLargeViewport,
  type NavGroupData,
} from "@twodb/blocks";
import type { Runner } from "../lib/dispatch-client.js";

export interface DispatchShellProps {
  runners: Runner[];
  activeId: string;
  title: string;
  onSelect: (id: string) => void;
  onAddRunner: () => void;
  children: ReactNode;
}

/** Original Dispatch app chrome, adapted to the console-owned plugin boundary. */
export function DispatchShell(props: DispatchShellProps) {
  const isLarge = useLargeViewport();
  const [dockedOpen, setDockedOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const open = isLarge ? dockedOpen : sheetOpen;
  const setOpen = (next: boolean) => (isLarge ? setDockedOpen(next) : setSheetOpen(next));
  const groups: NavGroupData[] = [
    { heading: "Overview", items: [{ id: "overview", title: "Overview", icon: LayoutDashboard }] },
    {
      heading: "Runners",
      items: [
        { id: "runners", title: "All runners", icon: Server },
        ...props.runners.map((runner) => ({ id: `runners:${runner.name}`, title: runner.name, icon: Cpu })),
      ],
    },
  ];
  return (
    <AppShell className="dispatch-app-shell">
      <AppShellBody>
        <NavSidebar
          variant="responsive"
          open={open}
          onOpenChange={setOpen}
          groups={groups}
          footerItems={[
            { id: "jobs", title: "Jobs", icon: ScrollText },
            { id: "enroll", title: "Enrollment keys", icon: KeyRound },
          ]}
          activeId={props.activeId}
          onSelect={(id) => {
            props.onSelect(id);
            if (!isLarge) setSheetOpen(false);
          }}
          workspaces={[]}
          activeWorkspace="Dispatch"
        />
        <AppShellMain>
          <AppShellHeader className="h-12 gap-2 border-b border-outline px-4 sm:gap-3 sm:px-6">
            <NavSidebarToggle open={open} onToggle={() => setOpen(!open)} aria-label={open ? "Hide navigation" : "Show navigation"} />
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-[15px] font-semibold leading-none text-ink">{props.title}</h1>
            </div>
            <Button size="sm" variant="primary" onClick={props.onAddRunner} aria-label="Add runner">
              <Plus className="size-3.5" />
              <span className="hidden sm:inline">Add runner</span>
            </Button>
          </AppShellHeader>
          <AppShellContent>
            <div className="mx-auto w-full max-w-6xl px-4 py-4 sm:px-6 sm:py-6">{props.children}</div>
          </AppShellContent>
        </AppShellMain>
      </AppShellBody>
    </AppShell>
  );
}
