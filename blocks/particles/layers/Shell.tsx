import { Archive, LayoutGrid, Plus, Settings, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { SidebarShell, type BreadcrumbItem } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import { boards } from "./mock";

export const root = "/layers";

export function Shell({ active, way, actions, aside, onNew, children }: { active: string; way: BreadcrumbItem[]; actions?: ReactNode; aside?: ReactNode; onNew: () => void; children: ReactNode }) {
  return (
    <Toasts>
      <SidebarShell
        sidebar={{
          title: "Layers",
          resizable: false,
          defaultWidth: 232,
          actions: [{ label: "New board", icon: <Plus />, onClick: onNew }],
          items: [{ id: root, label: "All boards", icon: <LayoutGrid /> }],
          sections: [{ id: "recent", label: "Changed last", items: boards.filter((b) => !b.archived).slice(0, 5).map((b) => ({ id: `${root}/b/${b.id}`, label: b.name, icon: <Workflow />, badge: b.comments })) }],
          footerItems: [
            { id: `${root}/archive`, label: "Archive", icon: <Archive /> },
            { id: `${root}/settings`, label: "Settings", icon: <Settings /> },
          ],
          activeId: active,
          onSelect: (item) => open(item.id),
        }}
        way={[{ label: "Layers", href: `#${root}` }, ...way]}
        actions={actions}
        aside={aside}
      >
        {children}
      </SidebarShell>
    </Toasts>
  );
}
