import { codeOf, HostProvider, KeysHelp, messageOf, ToastProvider, useFirstKey, useKeys, useToasts, type Me, type Shortcuts, type Space } from "@twodb/app-kit";
import { Alert, AppShell, AppShellBody, AppShellHeader, AppShellMain, Banner, Breadcrumb, Button, EmptyState, IconButton, Page, Spacer, Stack, Text, useLargeViewport } from "@twodb/blocks";
import { ChevronLeft, Database, FileText, Plus, Star, TriangleAlert, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router";
import type { Host } from "./host.ts";
import { nameOf, type PageId } from "./lib/tree.ts";
import { AllPages, useNewDatabase } from "./db/DatabaseScreen.tsx";
import { HistoryPage } from "./page/HistoryPage.tsx";
import { PageScreen } from "./page/PageScreen.tsx";
import { FolioProvider, useFolio } from "./parts/context.tsx";
import { useRead } from "./parts/data.ts";
import { Menu } from "./parts/Menu.tsx";
import { PageDialogs, PageMenu } from "./parts/PageMenu.tsx";
import { FindPage, SearchPage } from "./Search.tsx";
import { TrashPage } from "./TrashPage.tsx";

export interface FolioProps {
  /** For exactly one space. Must stay the same object while it is shown. */
  host: Host;
  me: Me;
  space: Space;
  /** What every address begins with: `/<space>`. */
  base: string;
  /** Above the menu: choosing the space. */
  above?: ReactNode;
  /** At the end of the menu, such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  /** Every error that is not only about the network: the session may be over. */
  ended?: (e: unknown) => void;
  /** The space may be gone. */
  check?: () => void;
}
/**
 * All of Folio, in one space. It needs a router (`BrowserRouter`, ..) and a `QueryClientProvider` around it. For another space,
 * give it another `key`, and ask `save()` before.
 */
export function Folio({ host, ...rest }: FolioProps) {
  return (
    <HostProvider host={host}>
      <ToastProvider>
        <Begin {...rest} />
      </ToastProvider>
    </HostProvider>
  );
}

function Begin({ me, space, base, above, links = [], ended, check }: Omit<FolioProps, "host">) {
  const start = useRead("start", "folio.start", {});
  const people = useRead("people", "kernel.members", {});
  const onError = useCallback(
    (e: unknown) => {
      if (codeOf(e) === "offline") return;
      ended?.(e);
      check?.();
    },
    [ended, check],
  );
  if (!start.data || !people.data) {
    const failed = [start, people].find((q) => q.error && !q.data);
    return (
      <Page padding="lg" width="narrow">
        {failed ? (
          <Stack gap="md">
            <Alert tone="danger" icon action={{ label: "Try again", onClick: () => [start, people].forEach((q) => q.data || void q.refetch()) }}>
              {messageOf(failed.error)}
            </Alert>
            {above}
          </Stack>
        ) : (
          <Text variant="muted">Loading…</Text>
        )}
      </Page>
    );
  }
  return (
    <FolioProvider me={me} space={space} base={base} people={people.data} start={start.data} reading={start.isFetching} onError={onError}>
      <PageDialogs>
        <Frame above={above} links={links} base={base} />
      </PageDialogs>
    </FolioProvider>
  );
}

const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform);
const MOD = isMac ? "⌘" : "Ctrl ";
const SHORTCUTS: Shortcuts = [
  ["Anywhere", [[`${MOD}K`, "Find a page"], ["c", "New page"], ["/", "Search"], ["g a", "All pages"], ["g t", "Trash"], ["z", "Undo what the last message is about"], ["?", "These keys"]]],
  ["In the menu", [["↑ ↓", "From page to page"], ["→ ←", "Show and hide what is under it"], [`${MOD}⇧↑ ${MOD}⇧↓`, "Move the page up and down"]]],
  [
    "In a table",
    [
      ["↑ ↓ ← →", "From cell to cell"], ["Enter", "Change the cell, or open the row if it cannot be changed"], ["Any letter", "Write over it"], ["Tab ⇧Tab", "Next cell, one before"], ["Esc", "Leave it as it was"], ["⇧↑ ⇧↓", "Mark several cells"],
      [`${MOD}C ${MOD}V`, "Copy and paste cells, also from a spreadsheet"], ["Del", "Empty the cells"], ["Space", "Tick a box, or select the row"],
    ],
  ],
  [
    "In a text",
    [
      ["/", "Another kind of block"], ["@", "Link to a page"], ["Tab ⇧Tab", "Move in and out"], ["Esc", "Mark the whole block"], [`${MOD}⇧↑ ${MOD}⇧↓`, "Move the block"], [`${MOD}D`, "Copy the block"], [`${MOD}/`, "Menu of the block"],
      [`${MOD}Enter`, "Tick, or open a toggle"], [`${MOD}B ${MOD}I ${MOD}U`, "Bold, italic, underlined"], [`${MOD}K`, "Link, if a text is marked"], ["Alt Enter", "Open the link at the cursor"],
    ],
  ],
];

function Frame({ above, links, base }: { above: ReactNode; links: NonNullable<FolioProps["links"]>; base: string }) {
  const { state, tree, pages, actions, go, space } = useFolio();
  const large = useLargeViewport();
  const { pathname } = useLocation();
  const { runLast } = useToasts();
  const [finding, setFinding] = useState(false);
  const [help, setHelp] = useState(false);
  const [, area = "", id, part] = pathname.slice(base.length).split("/");
  const shown: PageId | undefined = area === "p" ? id : undefined;
  const open = usePage(shown);
  const atHome = !area;

  const add = useCallback(() => void actions.create(null).then((p) => p && go(`/p/${p.id}`, { state: { fresh: true } })), [actions, go]);
  const create = useNewDatabase();
  const addDatabase = useCallback(() => void create(null).then((p) => p && go(`/p/${p.id}`, { state: { fresh: true } })), [create, go]);
  useKeys({ c: add, "g a": () => go("/all"), "/": () => setFinding(true), "?": () => setHelp(true), z: runLast, "g t": () => go("/trash") });
  useFirstKey();
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.key.toLowerCase() !== "k" || e.shiftKey || e.altKey || !(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
      e.preventDefault();
      if (!document.querySelector("[role=dialog][data-state=open], [role=menu][data-state=open]")) setFinding(true);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const title = shown ? nameOf(tree.byId.get(shown) ?? open) : ({ all: "All pages", trash: "Trash", search: "Search" }[area] ?? space.name);
  useEffect(() => {
    document.title = `${title} · Folio`;
  }, [title]);

  const back = () => go(part === "history" ? `/p/${id}` : "/");
  return (
    <AppShell>
      {state.online ? null : (
        <Banner tone="warning" icon={<WifiOff />}>
          No connection. What you write is saved as soon as it is back.
        </Banner>
      )}
      {state.waiting[0] ? (
        <Banner tone="warning" icon={<TriangleAlert />} label="Open the page" onOpen={() => go(`/p/${state.waiting[0]!.id}`)} actions={<Button size="compact" variant="link" onClick={() => pages.tryNow()}>Try again</Button>}>
          {`“${nameOf(state.waiting[0])}” is not saved. Press here to see why.`}
        </Banner>
      ) : null}
      <AppShellBody>
        <Menu above={above} links={links} phone={!large} hidden={!large && !atHome} shown={shown} area={area} onSearch={() => (large ? setFinding(true) : go("/search"))} onNew={add} onNewDatabase={addDatabase} />
        {!large && atHome ? null : (
          <AppShellMain>
            <AppShellHeader bordered size="lg" inset={large ? "default" : "compact"} weight="normal">
              {large ? null : (
                <IconButton label={part ? "Back to the page" : "Menu"} size="xxl" onClick={back}>
                  <ChevronLeft />
                </IconButton>
              )}
              {shown ? <PageBar id={shown} history={part === "history"} large={large} /> : <Text as="h1" variant="heading" truncate>{title}</Text>}
            </AppShellHeader>
            <Stack as="main" grow fill>
              <Routes>
                <Route path={base} element={<Home onNew={add} onNewDatabase={addDatabase} />} />
                <Route path={`${base}/p/:id`} element={<OnePage />} />
                <Route path={`${base}/p/:id/history`} element={<OneHistory />} />
                <Route path={`${base}/all`} element={<AllPages />} />
                <Route path={`${base}/search`} element={<SearchPage />} />
                <Route path={`${base}/trash`} element={<TrashPage />} />
                <Route path="*" element={<Navigate to={base} replace />} />
              </Routes>
            </Stack>
          </AppShellMain>
        )}
      </AppShellBody>
      {finding ? <FindPage onClose={() => setFinding(false)} /> : null}
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </AppShell>
  );
}
const OnePage = () => ((id) => <PageScreen key={id} id={id} />)(useParams()["id"]!);
const OneHistory = () => ((id) => <HistoryPage key={id} id={id} />)(useParams()["id"]!);

/** Where one is, and what can be done with the page. */
function PageBar({ id, history, large }: { id: PageId; history: boolean; large: boolean }) {
  const { tree, favorites, actions, addressOf, openPage } = useFolio();
  const open = usePage(id);
  const page = tree.byId.get(id) ?? open?.page;
  const path = tree.byId.has(id) ? tree.path(id) : (open?.path ?? []);
  const starred = favorites.some((f) => f.id === id);
  const short = (name: string) => (name.length > 40 ? name.slice(0, 39) + "…" : name);
  const to = (p: PageId, label: string) => ({ label: short(label), href: addressOf(p), onOpen: () => openPage(p) });
  const way = page ? [...path.map((p) => to(p.id, nameOf(p))), history ? to(id, nameOf(page)) : { label: short(nameOf(page)) }, ...(history ? [{ label: "History" }] : [])] : [];
  return (
    <>
      <Stack grow>{large ? <Breadcrumb items={way} /> : <Breadcrumb items={way.slice(-1)} />}</Stack>
      <Spacer />
      {history ? null : <SaveState id={id} />}
      {page && !history ? (
        <>
          <IconButton label={starred ? "Remove from favourites" : "Add to favourites"} aria-pressed={starred} active={starred} size="lg" onClick={() => actions.favorite(id, !starred)}>
            <Star />
          </IconButton>
          <PageMenu page={page} shown={id} size="lg" />
        </>
      ) : null}
    </>
  );
}
const nothing = () => () => {};
/** What is known about a page that is open; rows of databases are not in the menu. */
function usePage(id: PageId | undefined) {
  const { pages } = useFolio();
  const page = useSyncExternalStore(pages.subscribe, () => (id ? pages.find(id) : undefined));
  return useSyncExternalStore(page?.subscribe ?? nothing, () => page?.state);
}
function SaveState({ id }: { id: PageId }) {
  const { pages } = useFolio();
  // The page is opened by its screen, which is drawn after this.
  const page = useSyncExternalStore(pages.subscribe, () => pages.find(id));
  const s = useSyncExternalStore(page?.subscribe ?? nothing, () => page?.state);
  if (!s?.store || s.gone) return s?.gone && page?.hasUnsaved() ? <Text variant="danger">Not saved: the page was deleted</Text> : null;
  if (s.status !== "unsaved") return <Text variant="hint">{s.status === "saved" ? "Saved" : "Saving…"}</Text>;
  return (
    <Button size="compact" variant="outlineDanger" width="fit" role="status" onClick={() => page!.tryNow()} title={s.reason}>
      <Text as="span" variant="danger" truncate>{`Not saved${s.reason ? `: ${s.reason}` : ""}`}</Text>
    </Button>
  );
}

/** `/<space>`: the page that was open last, or a way to begin. */
function Home({ onNew, onNewDatabase }: { onNew: () => void; onNewDatabase: () => void }) {
  const { tree, host, space } = useFolio();
  const [last] = useState(() => host.last.get());
  if (last && tree.byId.has(last)) return <Navigate to={`/${space.id}/p/${last}`} replace />;
  return (
    <EmptyState
      size="fill"
      icon={<FileText />}
      title={tree.pages.length ? "Choose a page" : "No page yet"}
      description={tree.pages.length ? "They are in the menu." : `Pages of “${space.name}” are only seen while this space is chosen.`}
      action={
        <Stack direction="row" gap="sm" wrap>
          <Button onClick={onNew}>
            <Plus /> New page
          </Button>
          <Button variant="secondary" onClick={onNewDatabase}>
            <Database /> New database
          </Button>
        </Stack>
      }
    />
  );
}
