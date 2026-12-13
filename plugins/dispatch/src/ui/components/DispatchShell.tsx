import { useState, type ReactNode } from "react";
import { Cpu, KeyRound, LayoutDashboard, PanelLeft, PanelLeftClose, Plus, ScrollText, Server } from "lucide-react";
import {
  AppShell,
  AppShellBody,
  AppShellContent,
  AppShellHeader,
  AppHeaderTitle,
  AppShellMain,
  Button,
  Page,
  Sidebar,
  useLargeViewport,
  type SidebarSectionData,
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
  const sections: SidebarSectionData[] = [
    { id: "overview", label: "Overview", items: [{ id: "overview", label: "Overview", icon: <LayoutDashboard /> }] },
    {
      id: "runners",
      label: "Runners",
      items: [
        { id: "runners", label: "All runners", icon: <Server /> },
        ...props.runners.map((runner) => ({ id: `runners:${runner.name}`, label: runner.name, icon: <Cpu /> })),
      ],
    },
  ];
  return (
    <AppShell height="viewport">
      <AppShellBody>
        <Sidebar
          title="Dispatch"
          variant="responsive"
          open={open}
          onOpenChange={setOpen}
          sections={sections}
          footerItems={[
            { id: "jobs", label: "Jobs", icon: <ScrollText /> },
            { id: "enroll", label: "Enrollment keys", icon: <KeyRound /> },
          ]}
          activeId={props.activeId}
          onSelect={(item) => {
            props.onSelect(item.id);
            if (!isLarge) setSheetOpen(false);
          }}
        />
        <AppShellMain>
          <AppShellHeader size="lg" inset="wide" bordered>
            <Button type="button" variant="ghost" size="iconSm" onClick={() => setOpen(!open)} aria-label={open ? "Hide navigation" : "Show navigation"}>
              {open ? <PanelLeftClose aria-hidden /> : <PanelLeft aria-hidden />}
            </Button>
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
