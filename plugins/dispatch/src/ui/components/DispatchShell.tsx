import { useState, type ReactNode } from "react";
import { Cpu, KeyRound, LayoutDashboard, Plus, ScrollText, Server } from "lucide-react";
import {
  AppShell,
  AppShellBody,
  AppShellContent,
  AppShellHeader,
  AppHeaderTitle,
  AppShellMain,
  Button,
  Page,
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
    <AppShell height="viewport">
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
          <AppShellHeader size="lg" inset="wide" bordered>
            <NavSidebarToggle open={open} onToggle={() => setOpen(!open)} aria-label={open ? "Hide navigation" : "Show navigation"} />
            <AppHeaderTitle
              title={props.title}
              actions={
                <Button size="sm" onClick={props.onAddRunner} aria-label="Add runner">
                  <Plus />
                  <span className="hidden sm:inline">Add runner</span>
                </Button>
              }
            />
          </AppShellHeader>
          <AppShellContent>
            <Page width="wide" padding="lg">
              {props.children}
            </Page>
          </AppShellContent>
        </AppShellMain>
      </AppShellBody>
    </AppShell>
  );
}
