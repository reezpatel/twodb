import { newId } from "@twodb/app-kit";
import { EmptyState, FindDialog, IconButton, PageCard, PageIcon, SplitView, Stack, type PageBlock } from "@twodb/blocks";
import { Database, ExternalLink, Maximize2, Table2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { nameOf } from "../lib/tree.ts";
import { PageScreen } from "../page/PageScreen.tsx";
import { useFolio } from "../parts/context.tsx";
import { DbProvider, useDb } from "./context.tsx";
import { DatabaseView } from "./DatabaseView.tsx";

function useParts() {
  const [query, setQuery] = useSearchParams();
  const set = useCallback((name: string, value: string | undefined, replace = false) => setQuery((q) => ((n) => (value ? n.set(name, value) : n.delete(name), n))(new URLSearchParams(q)), { replace }), [setQuery]);
  return { view: query.get("view") ?? undefined, row: query.get("row") ?? undefined, set };
}
/** A database that takes the whole page, with a row beside it. */
export function DatabaseScreen({ id, title, gone }: { id: string; title?: ReactNode; gone?: ReactNode }) {
  const { view, row, set } = useParts();
  return (
    <DbProvider id={id} gone={gone}>
      <SplitView
        width="rest"
        list={
          <Stack grow fill>
            {title}
            <DatabaseView view={view} onView={(v) => set("view", v, true)} opened={row} onOpen={(r) => set("row", r)} />
          </Stack>
        }
        detail={row ? <Beside key={row} id={row} onClose={() => set("row", undefined)} /> : undefined}
      />
    </DbProvider>
  );
}
/** One row beside its table; on a phone instead of it. */
function Beside({ id, onClose }: { id: string; onClose: () => void }) {
  const { openPage } = useFolio();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || (e.target as Element | null)?.closest?.("input, textarea, [contenteditable=true], [role=grid], [role=dialog], [role=menu]")) return;
      onClose();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <Stack grow fill role="region" aria-label="The open row">
      <Stack direction="row" align="center" gap="xs" inset="bar" divider="bottom">
        <IconButton label="Close the row" size="lg" onClick={onClose}><X /></IconButton>
        <Stack grow />
        <IconButton label="Open the row as a page" size="lg" onClick={() => openPage(id)}><Maximize2 /></IconButton>
        <IconButton label="Open the row in a new tab" size="lg" onClick={() => openPage(id, true)}><ExternalLink /></IconButton>
      </Stack>
      <PageScreen id={id} beside />
    </Stack>
  );
}
/** For a page that says it is a database, but whose id leads to none. */
export const NoDatabase = () => <EmptyState size="fill" icon={<Database />} title="This database cannot be opened" description="It was not made here, or it was deleted." />;

/** `/all`: all pages of the space and their properties. */
export function AllPages() {
  const { home } = useFolio();
  return <DatabaseScreen id={home} />;
}

/** A database in a text. */
export function DatabaseInside({ block, how }: { block: PageBlock; how: { canEdit: boolean; change: (content: Record<string, unknown>) => void } }) {
  const id = block.content["database"] as string;
  const [own, setOwn] = useState<string>();
  const { openPage, reading } = useFolio();
  const view = own ?? (block.content["view"] as string | undefined);
  return (
    <Stack data-keeps="" gap="xs">
      <DbProvider id={id} gone={reading ? null : <PageCard title="" gone href="" onOpen={() => {}} />}>
        <Head id={id} />
        <DatabaseView inside view={view} onView={(v) => (setOwn(v), how.canEdit && how.change({ ...block.content, view: v }))} onOpen={openPage} />
      </DbProvider>
    </Stack>
  );
}
function Head({ id }: { id: string }) {
  const { info, isHome } = useDb();
  const { openPage, addressOf, go, tree } = useFolio();
  return <PageCard title={isHome ? "All pages" : nameOf(tree.byId.get(id) ?? info.page)} icon={info.page.icon || "▦"} href={isHome ? "" : addressOf(info.page.id)} onOpen={(tab) => (isHome ? go("/all") : openPage(id, tab))} />;
}

/** Makes a database, on its own or in a text. */
export function useNewDatabase() {
  const { host, tree, actions } = useFolio();
  return useCallback(
    (parent: string | null, title = "") => {
      const id = newId<"Page">();
      return actions.make(id, parent, (place) =>
        host.call("folio.database.create", {
          // The same id, as `folio.page.get` does not say which database a page is.
          id: id as string,
          page: { id, parent, title, icon: "", place },
          columns: [],
        }).then((d) => d.page),
      );
    },
    [host, tree, actions], // eslint-disable-line react-hooks/exhaustive-deps
  );
}
/** Chooses a database for a text. */
export function PickDatabase({ page, onPick, onClose }: { page: string; onPick: (id: string) => void; onClose: () => void }) {
  const { tree } = useFolio();
  const [text, setText] = useState("");
  const create = useNewDatabase();
  const words = text.trim();
  const options = useMemo(
    () => [
      ...tree.pages.filter((p) => p.kind === "database" && !p.copying && nameOf(p).toLowerCase().includes(words.toLowerCase())).slice(0, 50).map((p) => ({ id: p.id as string, label: nameOf(p), icon: p.icon ? <PageIcon icon={p.icon} /> : <Table2 />, about: tree.path(p.id).map(nameOf).join(" / ") || undefined })),
      { id: "new", label: words ? `New database “${words}”` : "New database", icon: <Database />, about: "Under this page" },
    ],
    [tree, words],
  );
  return (
    <FindDialog
      title="Which database?" placeholder="Find a database, or name a new one" text={text} onText={setText} options={options} empty="Nothing found."
      onPick={(id) => (id === "new" ? void create(page, words).then((p) => (p ? onPick(p.id) : onClose())) : onPick(id))}
      onClose={onClose}
    />
  );
}
