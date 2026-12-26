import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, IconButton, PageIcon, Sidebar, SidebarSection, SidebarTree, Stack, type TreeRow } from "@twodb/blocks";
import { ChevronDown, Database, FileStack, LayoutTemplate, Loader, Plus, Search, Table2, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { dropped, nameOf, stepped, type PageId } from "../lib/tree.ts";
import { useFolio } from "./context.tsx";
import { PageMenu } from "./PageMenu.tsx";

export interface MenuProps {
  above: ReactNode;
  links: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  /** On a phone, the menu is a screen of its own. */
  phone: boolean;
  hidden: boolean;
  shown?: PageId;
  area?: string;
  onSearch: () => void;
  onNew: () => void;
  onNewDatabase: () => void;
}
/** Favourites and the tree of the space, below its picker. */
export function Menu({ above, links, phone, hidden, shown, area, onSearch, onNew, onNewDatabase }: MenuProps) {
  const { tree, favorites, actions, openPage, go } = useFolio();
  const [open, setOpen] = useState<ReadonlySet<PageId>>(new Set());
  const [menu, setMenu] = useState<string>();
  // The way to the page that is open.
  const way = shown ? tree.path(shown).map((p) => p.id).join(" ") : "";
  useEffect(() => {
    if (way) setOpen((now) => new Set([...now, ...way.split(" ")]));
  }, [way]);
  const toggle = (id: PageId) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const rows = useMemo(() => tree.rows(open), [tree, open]);
  const row = (p: (typeof tree.pages)[number], list: string): Omit<TreeRow, "depth"> => ({
    id: p.id,
    label: nameOf(p),
    icon: p.kind === "database" && !p.icon ? <Table2 /> : <PageIcon icon={p.icon} />,
    meta: p.copying ? <Loader aria-label="Is being copied" size={14} /> : p.template ? <LayoutTemplate aria-label="Template" size={14} /> : undefined,
    disabled: p.copying,
    actions: <PageMenu page={p} shown={shown} inFavorites={list === "favorites"} onOpenChange={(on) => setMenu(on ? `${list} ${p.id}` : undefined)} />,
    actionsPinned: menu === `${list} ${p.id}`,
  });
  const templates = tree.pages.filter((p) => p.template && !p.copying);
  return (
    <Sidebar
      title=""
      aria-label="Pages"
      mode={phone ? "screen" : "push"}
      open={!hidden}
      resizable={!phone}
      toolbar={
        <Stack gap="sm">
          {above}
          <Stack direction="row" gap="xs">
            <Stack grow>
              <Button width="full" onClick={onNew}>
                <Plus /> New page
              </Button>
            </Stack>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label="New database or from a template" size="lg">
                  <ChevronDown />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={onNewDatabase}>
                  <Database /> New database
                </DropdownMenuItem>
                {templates.length ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>New page from</DropdownMenuLabel>
                  </>
                ) : null}
                {templates.map((p) => (
                  <DropdownMenuItem key={p.id} onSelect={() => void actions.copy(p, { parent: null, fromTemplate: true }).then((n) => n && openPage(n.id))}>
                    <PageIcon icon={p.icon} /> {nameOf(p)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </Stack>
        </Stack>
      }
      items={[
        { id: "search", label: "Search", icon: <Search />, active: area === "search", onSelect: onSearch },
        { id: "all", label: "All pages", icon: <FileStack />, active: area === "all", onSelect: () => go("/all") },
        { id: "trash", label: "Trash", icon: <Trash2 />, active: area === "trash", onSelect: () => go("/trash") },
      ]}
      footerItems={links.map((l) => ({ ...l, active: false, onSelect: l.onSelect }))}
    >
      {favorites.length ? (
        <SidebarSection id="favorites" label="Favourites" collapsible>
          <SidebarTree
            label="Favourites"
            rows={favorites.map((p) => ({ ...row(p, "favorites"), depth: 0 }))}
            activeId={shown}
            onOpen={openPage}
            mayDrop={(_, __, spot) => spot !== "inside"}
            onDrop={(id, over, spot) => {
              const others = favorites.filter((f) => f.id !== id);
              actions.moveFavorite(id, spot === "before" ? over : others[others.findIndex((f) => f.id === over) + 1]?.id);
            }}
            onStep={(id, by) => {
              const at = favorites.findIndex((f) => f.id === id);
              if (favorites[at + by]) actions.moveFavorite(id, by < 0 ? favorites[at - 1]!.id : favorites[at + 2]?.id);
            }}
          />
        </SidebarSection>
      ) : null}
      <SidebarSection id="pages" label="Pages" empty="No page yet">
        {rows.length ? (
          <SidebarTree
            label="Pages"
            rows={rows.map((r) => ({ ...row(r.page, "pages"), depth: r.depth, hasChildren: r.hasChildren, expanded: open.has(r.page.id) }))}
            activeId={shown}
            onOpen={openPage}
            onToggle={toggle}
            mayDrop={(id, over, spot) => !tree.byId.get(over)?.copying && !!dropped(tree, id, over, spot)}
            onDrop={(id, over, spot) => {
              const to = dropped(tree, id, over, spot);
              if (!to) return;
              actions.move(id, to);
              if (to.parent) setOpen((now) => new Set([...now, to.parent!]));
            }}
            onStep={(id, by) => {
              const to = stepped(tree, id, by);
              if (to) actions.move(id, to);
            }}
          />
        ) : null}
      </SidebarSection>
    </Sidebar>
  );
}
