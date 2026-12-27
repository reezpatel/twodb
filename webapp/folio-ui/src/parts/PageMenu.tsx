import { useToasts } from "@twodb/app-kit";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, FindDialog, IconButton, PageIcon } from "@twodb/blocks";
import { ArrowDown, ArrowUp, Copy, CornerDownRight, ExternalLink, FileDown, FilePlus, FolderInput, History, LayoutTemplate, Link, MoreHorizontal, Star, StarOff, Trash2 } from "lucide-react";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { PageInfo } from "../api/folio.ts";
import { nameOf, stepped, type PageId } from "../lib/tree.ts";
import { useFolio } from "./context.tsx";
import { useExport } from "./ExportDialog.tsx";

const Moving = createContext<(id: PageId) => void>(() => {});

/** Asks where a page goes. It stays open when the menu it came from is closed. */
export function PageDialogs({ children }: { children: ReactNode }) {
  const [moving, setMoving] = useState<PageId>();
  return (
    <Moving value={setMoving}>
      {children}
      {moving ? <MoveDialog id={moving} onClose={() => setMoving(undefined)} /> : null}
    </Moving>
  );
}
const TOP = "top";
function MoveDialog({ id, onClose }: { id: PageId; onClose: () => void }) {
  const { tree, actions } = useFolio();
  const [text, setText] = useState("");
  const page = tree.byId.get(id);
  const parent = page && tree.parentOf(page);
  const options = useMemo(() => {
    const words = text.trim().toLowerCase();
    const top = { id: TOP, label: "At the top", icon: <CornerDownRight />, about: "Under no other page" };
    const all = tree.pages.filter((p) => !p.copying && p.id !== parent && nameOf(p).toLowerCase().includes(words) && !tree.isIn(p.id, id)).slice(0, 100);
    return [...(parent && !words ? [top] : []), ...all.map((p) => ({ id: p.id, label: nameOf(p), icon: <PageIcon icon={p.icon} />, about: tree.path(p.id).map(nameOf).join(" / ") || undefined }))];
  }, [tree, text, id, parent]);
  if (!page) return null;
  return (
    <FindDialog
      title={`Move “${nameOf(page)}” under`}
      placeholder={`Move “${nameOf(page)}” under…`}
      text={text}
      onText={setText}
      options={options}
      empty="No page with this name."
      onPick={(to) => {
        actions.move(id, { parent: to === TOP ? null : to });
        onClose();
      }}
      onClose={onClose}
    />
  );
}

/** Goes away from a page that is about to be deleted. */
export function useTrash() {
  const { tree, actions, host, go } = useFolio();
  return (page: PageInfo, shown?: PageId) => {
    const last = host.last.get();
    if (last && tree.isIn(last, page.id)) host.last.set("");
    if (shown && tree.isIn(shown, page.id)) {
      const parent = tree.parentOf(page);
      go(parent ? `/p/${parent}` : "/", { replace: true });
    }
    actions.trash(page);
  };
}

export interface PageMenuProps {
  page: PageInfo;
  /** The page that is open. */
  shown?: PageId;
  /** In the list of favourites, up and down are about that list. */
  inFavorites?: boolean;
  size?: "sm" | "lg";
  onOpenChange?: (open: boolean) => void;
}
/** All that can be done with a page. Everything that can be dragged is here as well. */
export function PageMenu({ page, shown, inFavorites = false, size = "sm", onOpenChange }: PageMenuProps) {
  // A space can have thousands of pages, so the menu is only made when it is wanted.
  const [open, setOpen] = useState<boolean>();
  const change = (next: boolean) => (setOpen(next), onOpenChange?.(next));
  const button = (
    <IconButton label={`Options of ${nameOf(page)}`} size={size} active={!!open} onClick={open === undefined ? () => change(true) : undefined}>
      <MoreHorizontal />
    </IconButton>
  );
  if (open === undefined) return button;
  return (
    <DropdownMenu open={open} onOpenChange={change}>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}>
        <Entries page={page} shown={shown} inFavorites={inFavorites} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
function Entries({ page, shown, inFavorites }: { page: PageInfo; shown?: PageId; inFavorites: boolean }) {
  const { tree, favorites, actions, addressOf, openPage, go } = useFolio();
  const move = useContext(Moving);
  const trash = useTrash();
  const exportIt = useExport();
  const { toast } = useToasts();
  const { id } = page;
  const starred = favorites.some((f) => f.id === id);
  const at = favorites.findIndex((f) => f.id === id);
  const step = (by: -1 | 1) => {
    if (inFavorites) return favorites[at + by] ? () => actions.moveFavorite(id, by < 0 ? favorites[at - 1]!.id : favorites[at + 2]?.id) : undefined;
    const to = stepped(tree, id, by);
    return to && (() => actions.move(id, to));
  };
  const [up, down] = [step(-1), step(1)];
  if (page.copying)
    return (
      <DropdownMenuItem variant="destructive" onSelect={() => trash(page, shown)}>
        <Trash2 /> Move to trash
      </DropdownMenuItem>
    );
  return (
    <>
      <DropdownMenuItem onSelect={() => void actions.create(id).then((p) => p && go(`/p/${p.id}`, { state: { fresh: true } }))}>
        <FilePlus /> New page inside
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.favorite(id, !starred)}>
        {starred ? <StarOff /> : <Star />} {starred ? "Remove from favourites" : "Add to favourites"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!up} onSelect={up}>
        <ArrowUp /> Move up
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!down} onSelect={down}>
        <ArrowDown /> Move down
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => move(id)}>
        <FolderInput /> Move under…
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void actions.copy(page).then((p) => p && toast(`“${nameOf(page)}” was copied.`, { action: { label: "Open", run: () => openPage(p.id), undoes: false } }))}>
        <Copy /> Make a copy
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => actions.template(page, !page.template)}>
        <LayoutTemplate /> {page.template ? "No longer a template" : "Use as template"}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => openPage(id, true)}>
        <ExternalLink /> Open in a new tab
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(addressOf(id)).then(() => toast("The link was copied."), () => toast("The browser does not allow copying.", { tone: "error" }))}>
        <Link /> Copy link
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => exportIt({ page })}>
        <FileDown /> Export
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => go(`/p/${id}/history`)}>
        <History /> History
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onSelect={() => trash(page, shown)}>
        <Trash2 /> Move to trash
      </DropdownMenuItem>
    </>
  );
}
