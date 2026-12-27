import { ChartColumn, MessageSquare, Route } from "lucide-react";
import type { ReactNode } from "react";
import { Page, SidebarShell } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";

const places = [
  { id: "/tworouter", label: "Connections", icon: <Route /> },
  { id: "/tworouter/usage", label: "Usage", icon: <ChartColumn /> },
  { id: "/tworouter/try", label: "Use it", icon: <MessageSquare /> },
];

export interface ShellProps {
  /** Of the menu, such as `/tworouter/usage`. */
  active: string;
  /** The name of a page below the active one. */
  below?: string;
  width: "narrow" | "wide";
  children: ReactNode;
}

/** TwoRouter as an app of its own, with its own menu. The hub is around it and has the choice of the workspace. */
export function Shell({ active, below, width, children }: ShellProps) {
  const place = places.find((p) => p.id === active)!;
  const way = [{ label: "TwoRouter", href: "#/tworouter" }, ...(below ? [{ label: place.label, href: `#${place.id}` }, { label: below }] : [{ label: place.label }])];
  return (
    <Toasts>
      <SidebarShell sidebar={{ title: "TwoRouter", resizable: false, defaultWidth: 232, items: places, activeId: active, onSelect: (item) => open(item.id) }} way={way}>
        <Page as="div" width={width}>
          {children}
        </Page>
      </SidebarShell>
    </Toasts>
  );
}
