import type { MouseEvent as ReactMouseEvent } from "react";
import { Button, IconButton, MenuItem, PopoverMenu, Sidebar as BlocksSidebar, SidebarSection } from "@twodb/blocks";
import { Database, FileText, PanelLeftClose, Plus, Search, Trash2 } from "lucide-react";
import { useSidebar } from "./hooks/useSidebar.js";
import { useKeypad } from "../lib/keypad-context.js";
import { TreeItem } from "./partials/TreeItem.js";
import { spacePath } from "../lib/host-router.js";

/** Spaces, favourites and page trees composed entirely from the shared Blocks Sidebar. */
export function Sidebar({
  onSearch,
  onCollapse,
  width,
  onWidthChange,
}: {
  onSearch: () => void;
  onCollapse: () => void;
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const s = useSidebar();
  const { spaces, activeSpaceId, router, href } = useKeypad();
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl+";
  const routes = new Map<string, string>([
    [href("/trash"), "/trash"],
    ...spaces.map((space): [string, string] => [href(spacePath(space.id)), spacePath(space.id)]),
  ]);

  const navigateLink = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    const to = anchor ? routes.get(anchor.getAttribute("href") ?? "") : undefined;
    if (!to) return;
    event.preventDefault();
    router.navigate(to);
  };

  return (
    <BlocksSidebar
      title="Keypad"
      actions={[{ label: "Collapse sidebar", icon: <PanelLeftClose size={16} />, onClick: onCollapse }]}
      toolbar={
        <Button type="button" variant="control" size="sm" width="full" align="start" onClick={onSearch}>
          <Search size={14} /> Search <kbd className="ml-auto font-sans text-[11px]">{mod}K</kbd>
        </Button>
      }
      width={width}
      onWidthChange={onWidthChange}
      minWidth={200}
      maxWidth={480}
      onClickCapture={navigateLink}
      footerItems={[{ id: "trash", label: "Trash", icon: <Trash2 size={15} />, href: href("/trash"), active: router.path === "/trash" }]}
      footer={
        <Button type="button" size="compact" width="full" onClick={() => void s.newDoc(activeSpaceId)}>
          <Plus /> New doc
        </Button>
      }
    >
      {s.sections.map((section) => (
        <SidebarSection
          key={section.spaceId}
          id={section.spaceId}
          label={section.name}
          icon={<span className="size-2 shrink-0 rounded-sm bg-ion-deep/70" aria-hidden />}
          href={href(spacePath(section.spaceId))}
          actionContent={
            <PopoverMenu
              trigger={
                <IconButton size="sm" label={`New in ${section.name}`}>
                  <Plus size={14} />
                </IconButton>
              }
            >
              <div className="w-[190px] p-1">
                <MenuItem icon={<FileText size={14} />} onClick={() => void s.newDoc(section.spaceId)}>
                  New page
                </MenuItem>
                <MenuItem icon={<Database size={14} />} onClick={() => void s.newDatabase(section.spaceId)}>
                  New database
                </MenuItem>
              </div>
            </PopoverMenu>
          }
          loading={section.loading}
          loadingContent="Loading pages…"
          error={section.error ? "Could not load pages" : undefined}
        >
          {section.favorites.length ? (
            <div className="mb-0.5">
              {section.favorites.map((node) => (
                <TreeItem key={`fav-${node.id}`} node={node} depth={0} ctx={section.ctx} showChildren={false} />
              ))}
            </div>
          ) : null}
          <div {...section.rootDrop}>
            {section.roots.map((node) => (
              <TreeItem key={node.id} node={node} depth={0} ctx={section.ctx} />
            ))}
            {!section.loading && !section.roots.length ? <div className="px-2 py-1 text-xs text-ink-muted">No pages yet</div> : null}
          </div>
        </SidebarSection>
      ))}
      {!s.sections.length ? <div className="px-2 py-2 text-xs text-ink-muted">No Spaces in this workspace yet.</div> : null}
    </BlocksSidebar>
  );
}
