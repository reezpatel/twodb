import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { Copy, Database, FilePlus, MoreHorizontal, Plus, Star, StarOff, Trash2 } from "lucide-react";
import type { TreeNode } from "../../../shared/model.js";
import { IconButton, MenuItem, MenuSeparator, PopoverMenu, SidebarRow } from "@twodb/blocks";
import { useChildren } from "../../lib/queries.js";
import { useNavigate, useKeypad } from "../../lib/keypad-context.js";
import { RecordIcon } from "../../ui/RecordIcon.js";
import type { SidebarCtx } from "../hooks/useSidebar.js";

/** One sidebar row's dependencies: its Space section's tree, dnd and expansion state. */
export type TreeCtx = SidebarCtx;

/** One sidebar row (page or database) + its children; database rows load lazily. */
export function TreeItem({ node, depth, ctx, showChildren = true }: { node: TreeNode; depth: number; ctx: TreeCtx; showChildren?: boolean }) {
  const navigate = useNavigate();
  const { router, href } = useKeypad();
  const [menu, setMenu] = useState(false);
  const active = router.path.split("/").filter(Boolean)[0];
  const open = ctx.expanded.has(node.id);
  const isDb = node.kind === "database";
  const rows = useChildren(node.id, open && isDb && showChildren);
  const kids = isDb ? (rows.data?.nodes ?? []) : ctx.childrenOf(node.id);
  const hasKids = node.childCount > 0 || kids.length > 0;
  const drop = ctx.dnd.target?.id === node.id ? ctx.dnd.target.zone : null;
  const label = node.title || (isDb ? "Untitled database" : "Untitled");
  const to = `/${node.id}`;
  const navigateLink = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    if (!anchor || anchor.getAttribute("href") !== href(to)) return;
    event.preventDefault();
    navigate(to);
  };

  const addChild = async () => {
    const p = await ctx.garden.createPage({ parentId: node.id, spaceId: ctx.spaceId });
    ctx.toggle(node.id, true);
    navigate(`/${p.id}`);
  };

  return (
    <div>
      <SidebarRow
        label={label}
        icon={<RecordIcon icon={node.icon} kind={node.kind} size={15} />}
        href={href(to)}
        active={active === node.id}
        depth={depth}
        drop={drop ?? "none"}
        hasChildren={hasKids && showChildren}
        expanded={open && showChildren}
        onToggle={showChildren ? () => ctx.toggle(node.id) : undefined}
        actionsPinned={menu}
        actions={
          <>
            <PopoverMenu
              open={menu}
              onOpenChange={setMenu}
              trigger={
                <IconButton label="More" size="sm" className="rounded hover:bg-ink/[0.08]">
                  <MoreHorizontal size={14} />
                </IconButton>
              }
            >
              <div className="w-[220px] p-1" onClick={() => setMenu(false)}>
                <MenuItem
                  icon={node.isFavorite ? <StarOff size={14} /> : <Star size={14} />}
                  onClick={() => void ctx.garden.patchRecord(node.id, { isFavorite: !node.isFavorite })}
                >
                  {node.isFavorite ? "Remove from favorites" : "Add to favorites"}
                </MenuItem>
                {!isDb ? (
                  <>
                    <MenuItem icon={<FilePlus size={14} />} onClick={() => void addChild()}>
                      Add sub-page
                    </MenuItem>
                    <MenuItem
                      icon={<Database size={14} />}
                      onClick={() =>
                        void ctx.garden
                          .createDatabase({ parentId: node.id, spaceId: ctx.spaceId })
                          .then((d) => (ctx.toggle(node.id, true), navigate(`/${d.database.id}`)))
                      }
                    >
                      Add database
                    </MenuItem>
                  </>
                ) : null}
                <MenuItem icon={<Copy size={14} />} onClick={() => void navigator.clipboard.writeText(`${location.origin}${href(`/${node.id}`)}`)}>
                  Copy link
                </MenuItem>
                <MenuSeparator />
                <MenuItem tone="danger" icon={<Trash2 size={14} />} onClick={() => void ctx.garden.trash(node.id)}>
                  Move to trash
                </MenuItem>
              </div>
            </PopoverMenu>
            <IconButton label="Add page inside" size="sm" onClick={() => void addChild()} className="rounded hover:bg-ink/[0.08]">
              <Plus size={14} />
            </IconButton>
          </>
        }
        rowProps={{ ...ctx.dnd.bind(node, ctx.spaceId), onClickCapture: navigateLink }}
      />
      {open && showChildren ? (
        <div>
          {kids.map((k) => (
            <TreeItem key={k.id} node={k} depth={depth + 1} ctx={ctx} />
          ))}
          {!kids.length && !(isDb && rows.isLoading) ? (
            <div className="h-[26px] text-[12.5px] leading-[26px] text-ink-muted/70" style={{ paddingLeft: 30 + (depth + 1) * 14 }}>
              {isDb ? "No pages" : "No pages inside"}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
