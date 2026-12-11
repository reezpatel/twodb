import { Button, IconButton, MenuItem, PopoverMenu } from "@twodb/blocks";
import { Database, FileText, PanelLeftClose, Plus, Search, Sprout, Trash2 } from "lucide-react";
import { useSidebar } from "./hooks/useSidebar.js";
import { useKeypad } from "../lib/keypad-context.js";
import { TreeItem } from "./partials/TreeItem.js";
import { SidebarLink, SidebarSection } from "./partials/SidebarLink.js";
import { spacePath } from "../lib/host-router.js";

/**
 * AFFiNE-style left sidebar. Space is a top-level entity: one section per Space — its name is the link to
 * everything in it ("All docs") — with that Space's favourites and pages underneath. One Trash (bottom)
 * covers every Space in scope. Pages and databases never move across Spaces.
 */
export function Sidebar({ onSearch, onCollapse }: { onSearch: () => void; onCollapse: () => void }) {
  const s = useSidebar();
  const { spaces, activeSpaceId } = useKeypad();
  const mod = navigator.platform.includes("Mac") ? "⌘" : "Ctrl+";
  return (
    <aside className="flex h-full w-full flex-col bg-stone/70">
      <div className="flex items-center gap-1 px-2 pb-1 pt-2.5">
        <div className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5" title="Keypad" aria-label="Keypad">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-tritium/70 text-ink">
            <Sprout size={15} />
          </span>
          <span className="min-w-0 flex-1 text-left">
            <span className="block truncate text-[13.5px] font-semibold leading-tight">Keypad</span>
            <span className="block truncate text-[11.5px] leading-tight text-ink-muted">
              {spaces.length === 1 ? spaces[0]!.name : `${spaces.length} Spaces`}
            </span>
          </span>
        </div>
        <IconButton label="Collapse sidebar" onClick={onCollapse}>
          <PanelLeftClose size={16} />
        </IconButton>
      </div>

      <div className="px-2">
        <Button
          type="button"
          variant="control"
          size="xs"
          width="full"
          onClick={onSearch}
          className="mb-1 h-[30px] gap-2 rounded-md border-outline bg-paper/70 px-2 text-[13px] font-normal text-ink-muted hover:bg-paper"
        >
          <Search size={14} /> <span className="flex-1 text-left">Search</span>
          <kbd className="font-sans text-[11px]">{mod}K</kbd>
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {s.sections.map((section) => (
          <SidebarSection
            key={section.spaceId}
            title={section.name}
            titleTo={spacePath(section.spaceId)}
            action={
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
          >
            {section.favorites.length ? (
              <div className="mb-0.5">
                {section.favorites.map((n) => (
                  <TreeItem key={`fav-${n.id}`} node={n} depth={0} ctx={section.ctx} showChildren={false} />
                ))}
              </div>
            ) : null}
            <div {...section.rootDrop}>
              {section.roots.map((n) => (
                <TreeItem key={n.id} node={n} depth={0} ctx={section.ctx} />
              ))}
              {!section.loading && !section.roots.length ? <div className="px-2 py-1 text-[12.5px] text-ink-muted">No pages yet</div> : null}
              {section.error ? <div className="px-2 py-1 text-[12.5px] text-destructive">Could not load pages</div> : null}
            </div>
          </SidebarSection>
        ))}
        {!s.sections.length ? <div className="px-2 py-2 text-[12.5px] text-ink-muted">No Spaces in this workspace yet.</div> : null}
      </div>

      <div className="border-t border-outline p-2">
        <SidebarLink to="/trash" icon={<Trash2 size={15} />}>
          Trash
        </SidebarLink>
        <Button
          type="button"
          size="compact"
          width="full"
          onClick={() => void s.newDoc(activeSpaceId)}
          className="mt-1 h-8 gap-1.5 rounded-md text-[13px] font-semibold hover:opacity-90"
        >
          <Plus size={15} strokeWidth={2.5} /> New doc
        </Button>
      </div>
    </aside>
  );
}
