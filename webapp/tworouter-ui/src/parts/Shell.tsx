import { Page, SidebarShell } from "@twodb/blocks";
import { ChartColumn, MessageSquare, Route } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { usePlace } from "./place.tsx";

const pages = [
  { path: "", label: "Connections", icon: <Route /> },
  { path: "/usage", label: "Usage", icon: <ChartColumn /> },
  { path: "/try", label: "Use it", icon: <MessageSquare /> },
];

export interface ShellProps {
  /** Of the menu. */
  active: "" | "/usage" | "/try";
  /** The name of a page below the active one. */
  below?: string;
  width?: "narrow" | "wide";
  children: ReactNode;
}
/** The menu and the header of TwoRouter. The hub is around it and has the choice of the workspace. */
export function Shell({ active, below, width = "narrow", children }: ShellProps) {
  const { base } = usePlace();
  const navigate = useNavigate();
  const page = pages.find((p) => p.path === active)!;
  const link = (label: string, path: string) => ({ label, href: base + path, onOpen: () => void navigate(base + path) });
  const title = [below, page.label, "TwoRouter", "TwoDB"].filter(Boolean).join(" · ");
  useEffect(() => void (document.title = title), [title]);
  return (
    <SidebarShell
      sidebar={{ title: "TwoRouter", resizable: false, defaultWidth: 232, items: pages.map((p) => ({ id: p.path || "/", label: p.label, icon: p.icon })), activeId: active || "/", onSelect: (item) => void navigate(item.id === "/" ? base : base + item.id) }}
      way={[link("TwoRouter", ""), ...(below ? [link(page.label, page.path), { label: below }] : [{ label: page.label }])]}
    >
      <Page as="div" width={width}>
        {children}
      </Page>
    </SidebarShell>
  );
}
