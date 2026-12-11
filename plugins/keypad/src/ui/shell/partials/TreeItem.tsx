import { useState, type ReactNode } from "react";
import { ChevronRight, Copy, Database, FilePlus, MoreHorizontal, Plus, Star, StarOff, Trash2 } from "lucide-react";
import type { TreeNode } from "../../../shared/model.js";
import { IconButton, MenuItem, MenuSeparator, PopoverMenu, cn } from "@twodb/blocks";
import { useChildren } from "../../lib/queries.js";
import { useNavigate, useKeypad } from "../../lib/keypad-context.js";
import { RecordIcon } from "../../ui/RecordIcon.js";
import type { SidebarCtx } from "../hooks/useSidebar.js";

/** One sidebar row's dependencies: its Space section's tree, dnd and expansion state. */
export type TreeCtx = SidebarCtx;

/** One sidebar row (page or database) + its children; database rows load lazily. */
export function TreeItem({ node, depth, ctx, showChildren = true }: { node: TreeNode; depth: number; ctx: TreeCtx; showChildren?: boolean }) {
  const navigate = useNavigate();
  const { router } = useKeypad();
  const href = useKeypad().href;
  const [menu, setMenu] = useState(false);
  const active = router.path.split("/").filter(Boolean)[0];
  const open = ctx.expanded.has(node.id);
  const isDb = node.kind === "database";
  const rows = useChildren(node.id, open && isDb && showChildren);
  const kids = isDb ? (rows.data?.nodes ?? []) : ctx.childrenOf(node.id);
  const hasKids = node.childCount > 0 || kids.length > 0;
  const drop = ctx.dnd.target?.id === node.id ? ctx.dnd.target.zone : null;

  const addChild = async () => {
    const p = await ctx.garden.createPage({ parentId: node.id, spaceId: ctx.spaceId });
    ctx.toggle(node.id, true);
    navigate(`/${p.id}`);
  };

  return (
    <div>
      <div
        {...(ctx.dnd.bind(node, ctx.spaceId) as object)}
        className={cn(
          "group/ti relative flex h-[30px] items-center rounded-md pr-1 text-[13.5px]",
          drop === "inside" && "bg-ion/30",
          drop === "before" && "before:absolute before:inset-x-1 before:top-0 before:h-[2px] before:rounded before:bg-ion-deep",
          drop === "after" && "after:absolute after:inset-x-1 after:bottom-0 after:h-[2px] after:rounded after:bg-ion-deep",
        )}
        style={{ paddingLeft: 4 + depth * 14 }}
      >
        <IconButton
          label={open ? "Collapse" : "Expand"}
          size="sm"
          onClick={() => ctx.toggle(node.id)}
          className={cn(
            "size-5 rounded hover:bg-ink/[0.08]",
            !hasKids && showChildren && "opacity-0 group-hover/ti:opacity-60",
          )}
        >
          {showChildren ? <ChevronRight size={13} className={cn("transition-transform", open && "rotate-90")} /> : null}
        </IconButton>
        <TreeLink
          to={`/${node.id}`}
          className={cn(
            "flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 hover:bg-ink/[0.05]",
            active === node.id && "bg-ink/[0.07] font-medium text-ink",
          )}
        >
          <RecordIcon icon={node.icon} kind={node.kind} size={15} />
          <span className="truncate">{node.title || (isDb ? "Untitled database" : "Untitled")}</span>
        </TreeLink>
        <div className={cn("absolute right-1 flex items-center gap-px rounded-md bg-stone opacity-0 group-hover/ti:opacity-100", menu && "opacity-100")}>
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
        </div>
      </div>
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

/** A plain anchor that navigates through the console host (no react-router inside plugins). */
function TreeLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const { href, router } = useKeypad();
  const navigate = router.navigate;
  return (
    <a
      href={href(to)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
      className={className}
    >
      {children}
    </a>
  );
}
