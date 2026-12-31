import { codeOf, HostProvider, KeysHelp, messageOf, ToastProvider, useFirstKey, useKeys, useToasts, type Me, type Space } from "@twodb/app-kit";
import {
  Alert, AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, Breadcrumb, BottomBar, Button, ColorDot, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, IconButton, OpenRow, OpenRows, Page, PageHeader, Sidebar, Spacer, Stack, Text,
  useLargeViewport, type SidebarSectionData,
} from "@twodb/blocks";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, CalendarDays, Copy, CalendarRange, CircleCheck, CircleDot, Folder, Menu, PanelRight, Plus, Repeat, Search, Settings, Sun, Sunrise, TriangleAlert, UserRound } from "lucide-react";
import { useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router";
import { atBase, BaseContext, belowBase, useBase } from "./parts/base.ts";
import { BoardPage } from "./boards/BoardPage.tsx";
import { CalendarPage } from "./boards/CalendarView.tsx";
import { NewBoard } from "./boards/NewBoard.tsx";
import { boardPath } from "./boards/path.ts";
import { LISTS, SmartPage } from "./boards/SmartPage.tsx";
import { HabitsPage } from "./habits/HabitsPage.tsx";
import type { Area, Host } from "./host.ts";
import { hasUnsaved } from "./lib/unsaved.ts";
import { NoticesPage } from "./NoticesPage.tsx";
import { useAdded } from "./parts/added.ts";
import { isChanging } from "./parts/change.ts";
import { TacktickProvider, useTacktick } from "./parts/context.tsx";
import { nameOf } from "./parts/change.ts";
import { changed, useRead } from "./parts/data.ts";
import { TicketDialogs } from "./parts/dialogs.tsx";
import { SHORTCUTS } from "./parts/keys.ts";
import { QuickAdd } from "./parts/QuickAdd.tsx";
import { SearchPage } from "./SearchPage.tsx";
import { BoardSettings } from "./settings/BoardSettings.tsx";
import { UserSettings } from "./settings/UserSettings.tsx";
import { TicketPage } from "./ticket/Beside.tsx";
import { OpenTicketProvider, useOpenTicket } from "./ticket/context.tsx";
import { TicketSidebar } from "./ticket/Sidebar.tsx";

export interface TacktickProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: Host;
  me: Me;
  /** What every address begins with. The surrounding route must end with `/*`. */
  base?: string;
  /** The selected ones; at least one. */
  spaces: Space[];
  allSpaces: Space[];
  /** Above the menu: choosing the workspace and the spaces. */
  above?: ReactNode;
  /** At the end of the menu, such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
}

/**
 * All of Tacktick. It needs a router (`BrowserRouter`, ..) and a `QueryClientProvider` around it. With another
 * workspace or other spaces, give it another `key`, so nothing goes to the wrong place.
 */
export function Tacktick({ host, base = "", ...rest }: TacktickProps) {
  return (
    <HostProvider host={host}>
      <BaseContext value={base}>
      <ToastProvider>
        <Begin {...rest} />
      </ToastProvider>
      </BaseContext>
    </HostProvider>
  );
}

function Begin({ me, spaces, allSpaces, above, links }: Omit<TacktickProps, "host">) {
  const start = useRead("start", "tacktick.start", {});
  const people = useRead("people", "kernel.members", {});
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
    <TacktickProvider me={me} spaces={spaces} allSpaces={allSpaces} start={start.data} people={people.data}>
      <TicketDialogs>
        <OpenTicketProvider><Frame above={above} links={links} offline={codeOf(start.error) === "offline"} /></OpenTicketProvider>
      </TicketDialogs>
    </TacktickProvider>
  );
}

const icons: Record<string, ReactNode> = { today: <Sun />, tomorrow: <Sunrise />, week: <CalendarRange />, month: <CalendarDays />, open: <CircleDot />, mine: <UserRound />, closed: <CircleCheck /> };
const number = (n: number) => (n ? (n > 999 ? "999+" : String(n)) : undefined);

function Frame({ above, links = [], offline }: Pick<TacktickProps, "above" | "links"> & { offline: boolean }) {
  const { host, start, boards } = useTacktick();
  const client = useQueryClient();
  const large = useLargeViewport();
  const navigate = useNavigate();
  const base = useContext(BaseContext);
  const pathname = belowBase(base, useLocation().pathname);
  const { runLast, toast } = useToasts();
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const [adding, setAdding] = useState(false);
  const [board, setBoard] = useState(false);
  const openTicket = useOpenTicket();
  const [, area = "today", second] = pathname.split("/");

  // While something is being changed, the lists are read again after it anyway.
  useEffect(() => host.onChange((areas: Area[]) => void (isChanging() || changed(client, ...areas))), [host, client]);
  useEffect(() => {
    // The browser then asks whether to leave.
    const leave = (e: BeforeUnloadEvent) => {
      if (hasUnsaved()) e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  const due = start.counts.find((c) => c.list === "today")?.count ?? 0;
  useEffect(() => {
    document.title = `${due ? `(${due}) ` : ""}Tacktick`;
  }, [due]);

  const go = useCallback((path: string) => void navigate(atBase(base, path)), [base, navigate]);
  const add = useCallback(() => (boards.length ? setAdding(true) : setBoard(true)), [boards.length]);
  useKeys({
    c: add, "/": () => go("/search"), "?": () => setHelp(true), z: runLast,
    "g t": () => go("/today"), "g o": () => go("/open"), "g m": () => go("/mine"), "g c": () => go("/calendar"), "g h": () => go("/habits"), "g n": () => go("/notices"),
  });
  useFirstKey();

  const to = (path: string) => {
    setMenu(false);
    go(path);
  };
  const place = (path: string, label: string, icon: ReactNode, badge?: string) => ({ id: path, label, icon, badge, active: pathname === path || pathname.startsWith(path + "/"), onSelect: () => to(path) });
  const sections: SidebarSectionData[] = [
    { id: "lists", label: "Lists", items: Object.entries(LISTS).map(([id, l]) => place(`/${id}`, l.name, icons[id], number(start.counts.find((c) => c.list === id)?.count ?? 0))) },
    {
      id: "boards",
      label: "Boards",
      items: [...boards.map((b) => ({ id: b.board.id, label: b.board.name, icon: <ColorDot color={b.board.color} />, badge: number(b.open), active: area === "board" && second?.toUpperCase() === b.board.prefix, onSelect: () => to(boardPath(b.board)) })), { id: "new board", label: "New board", icon: <Plus />, onSelect: () => (setMenu(false), setBoard(true)) }],
    },
  ];
  const unseen = number(start.unseen);
  const ticketTitle = openTicket?.of.info.ticket.title;
  const ticketId = openTicket && nameOf(openTicket.of.info);
  const copy = (text: string, message: string) => { void navigator.clipboard.writeText(text).then(() => toast(message), () => toast("The browser did not allow it.", { tone: "error" })); };
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Tacktick"
          variant="responsive"
          open={menu}
          onOpenChange={setMenu}
          resizable={false}
          toolbar={
            <Stack gap="sm">
              {above}
              <Button width="full" onClick={() => (setMenu(false), add())}>
                <Plus /> New ticket
              </Button>
            </Stack>
          }
          items={[place("/calendar", "Calendar", <CalendarDays />), place("/habits", "Habits", <Repeat />), place("/notices", "Notices", <Bell />, unseen)]}
          sections={sections}
          footerItems={[place("/settings", "Settings", <Settings />), ...links.map((l) => ({ ...l, active: false, onSelect: l.onSelect }))]}
        />
        <AppShellMain>
          <AppShellHeader bordered size="lg">
            {large ? null : (
              <IconButton label="Menu" size="lg" onClick={() => setMenu(true)}>
                <Menu />
              </IconButton>
            )}
            {openTicket ? <Stack direction="row" align="center" gap="xs" grow>
              <Breadcrumb items={[
                { label: openTicket.setup.board.name, href: atBase(base, boardPath(openTicket.setup.board)), onOpen: () => go(boardPath(openTicket.setup.board)) },
                { label: ticketId! },
                { label: ticketTitle!, actions: <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Copy ticket information" size="sm"><Copy /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => copy(host.addressOf(ticketId!), "Ticket URL copied.")}><Copy />Copy URL</DropdownMenuItem><DropdownMenuItem onSelect={() => copy(ticketId!, `${ticketId} copied.`)}><Copy />Copy ID</DropdownMenuItem></DropdownMenuContent></DropdownMenu> },
              ]} />
            </Stack> : <Text as="h1" variant="heading" truncate>
              {titleOf(area, second, start.boards.find((b) => b.board.prefix === second?.toUpperCase())?.board.name)}
            </Text>}
            <Spacer />
            {openTicket ? <IconButton label={openTicket.details ? "Hide ticket details" : "Show ticket details"} active={openTicket.details} aria-pressed={openTicket.details} aria-expanded={openTicket.details} onClick={() => openTicket.onDetails(!openTicket.details)}><PanelRight /></IconButton> : null}
            {offline ? (
              <Badge size="sm" tone="warning" icon={<TriangleAlert />}>
                Offline
              </Badge>
            ) : null}
            {area === "search" ? null : (
              <IconButton label="Search" size="lg" onClick={() => go("/search")}>
                <Search />
              </IconButton>
            )}
            {large ? null : (
              <IconButton label="New ticket" size="lg" onClick={add}>
                <Plus />
              </IconButton>
            )}
          </AppShellHeader>
          <Stack as="main" grow fill>
            <Pages onNewBoard={() => setBoard(true)} />
          </Stack>
          {large ? null : (
            <BottomBar
              label="Main places"
              items={[
                { ...place("/today", "Today", <Sun />), badge: number(due) },
                { ...place("/boards", "Boards", <Folder />), active: area === "boards" || area === "board" },
                place("/habits", "Habits", <Repeat />),
                { ...place("/notices", "Notices", <Bell />), badge: unseen },
              ]}
            />
          )}
        </AppShellMain>
        {openTicket ? <TicketSidebar of={openTicket.of} setup={openTicket.setup} fixed={openTicket.fixed} open={openTicket.details} onOpenChange={openTicket.onDetails} /> : null}
      </AppShellBody>
      {adding ? <AddDialog onClose={() => setAdding(false)} /> : null}
      {board ? <NewBoard onClose={() => setBoard(false)} /> : null}
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </AppShell>
  );
}
function titleOf(area: string, second: string | undefined, board: string | undefined): string {
  if (area === "board") return board ?? second?.toUpperCase() ?? "";
  return LISTS[area]?.name ?? ({ calendar: "Calendar", habits: "Habits", notices: "Notices", search: "Search", settings: "Settings", boards: "Boards" }[area] || "Ticket");
}

/** A new ticket from anywhere. On a board, it goes there. */
function AddDialog({ onClose }: { onClose: () => void }) {
  const { boards } = useTacktick();
  const added = useAdded();
  const prefix = belowBase(useBase(), useLocation().pathname).match(/^\/board\/([^/]+)/)?.[1]?.toUpperCase();
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>New ticket</DialogTitle>
          <DialogDescription>Such as: pay rent tomorrow 5pm !high #home every month</DialogDescription>
        </DialogHeader>
        <QuickAdd
          board={boards.find((b) => b.board.prefix === prefix)?.board.id}
          large
          autoFocus
          onDone={(t) => {
            onClose();
            added(t);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

const LISTED = Object.keys(LISTS);
function Pages({ onNewBoard }: { onNewBoard: () => void }) {
  const { boards } = useTacktick();
  const { pathname } = useLocation();
  const base = useBase();
  const path = belowBase(base, pathname);
  // The way to begin, instead of empty lists.
  if (!boards.length && LISTED.includes(path.slice(1))) return <NoBoards onNew={onNewBoard} />;
  return (
    <Routes>
      <Route index element={<Navigate to={atBase(useContext(BaseContext), "/today")} replace />} />
      {LISTED.map((id) => (
        <Route key={id} path={atBase(base, `/${id}`)} element={<SmartPage key={id} list={id} />} />
      ))}
      <Route path={atBase(base, "/boards")} element={<BoardsPage onNew={onNewBoard} />} />
      <Route path={atBase(base, "/board/:prefix/settings/:page?")} element={<BoardSettings />} />
      <Route path={atBase(base, "/board/:prefix/:view?")} element={<BoardPage />} />
      <Route path={atBase(base, "/calendar")} element={<CalendarPage />} />
      <Route path={atBase(base, "/habits/:id?")} element={<HabitsPage />} />
      <Route path={atBase(base, "/notices")} element={<NoticesPage />} />
      <Route path={atBase(base, "/search")} element={<SearchPage />} />
      <Route path={atBase(base, "/settings")} element={<UserSettings />} />
      <Route path={atBase(base, "/:ticket")} element={<OneTicket />} />
      <Route path="*" element={<Navigate to={atBase(useContext(BaseContext), "/today")} replace />} />
    </Routes>
  );
}
/** `/TT-42`; also by its id, as notices know it. */
function OneTicket() {
  const name = useParams()["ticket"]!;
  return /^([a-z0-9]{2,5}-\d{1,9}|[0-9a-z]{26})$/i.test(name) ? <TicketPage key={name} /> : <Navigate to={atBase(useContext(BaseContext), "/today")} replace />;
}
const NoBoards = ({ onNew }: { onNew: () => void }) => (
  <EmptyState
    size="fill"
    icon={<Folder />}
    title="No board yet"
    description="Tickets are on boards: one for tasks with columns, or a simple todo list."
    action={
      <Button onClick={onNew}>
        <Plus /> New board
      </Button>
    }
  />
);

/** `/boards`, for phones, where the menu is hidden. */
function BoardsPage({ onNew }: { onNew: () => void }) {
  const { boards } = useTacktick();
  const navigate = useNavigate();
  if (!boards.length) return <NoBoards onNew={onNew} />;
  return (
    <Page as="div" padding="md">
      <PageHeader
        title="Boards"
        actions={
          <Button onClick={onNew}>
            <Plus /> New board
          </Button>
        }
      />
      <OpenRows label="Boards">
        {boards.map((b) => (
          <OpenRow key={b.board.id} title={b.board.name} description={`${b.board.prefix} · ${b.open} open`} media={<ColorDot color={b.board.color} />} onOpen={() => void navigate(boardPath(b.board))} />
        ))}
      </OpenRows>
    </Page>
  );
}
