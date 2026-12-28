import { changed, codeOf, HostProvider, messageOf, ToastProvider, type AnyHost, type Me, type Space } from "@twodb/app-kit";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, Chip, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, EmptyState, IconButton, Page, SidebarShell, Stack, Text, useLargeViewport, useTouch, type BreadcrumbItem, type SidebarItem } from "@twodb/blocks";
import { Archive, CornerLeftUp, Ellipsis, Folder, FolderOpen, Plus, Settings as Gear, Settings2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Route, Routes, useLocation } from "react-router";
import { ArchivePage } from "./Archive.tsx";
import type { FolderInfo } from "./api/decode.ts";
import type { Area, DecodeHost } from "./host.ts";
import { directories, mostUrgent, type Placed } from "./lib/order.ts";
import { NewSession } from "./NewSession.tsx";
import { DecodeProvider, sessionPath, useDecode, useFolders, useGo, useWorker } from "./parts/context.tsx";
import { useRead } from "./parts/data.ts";
import { FolderDialog, FolderMenu, type FolderAsk } from "./parts/folder.tsx";
import { markerOf, markOf } from "./parts/show.tsx";
import { hasUnsaved } from "./parts/unsaved.ts";
import { SessionDialog, SessionMenu, type SessionAsk } from "./session/session-menu.tsx";
import { SessionActions, SessionPage } from "./session/SessionPage.tsx";
import { TagBadge } from "./session/tags.tsx";
import { Settings, usePages, type SettingsPage } from "./settings/Settings.tsx";

export interface DecodeProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: DecodeHost;
  me?: Me;
  /** Folders of other spaces are left out. */
  spaces: Space[];
  /** What all addresses begin with. The route around it has to end with `/*`. */
  base?: string;
  /** Above the menu: choosing the workspace and the spaces, if the program around has no place for it. */
  above?: ReactNode;
  /** It runs on a phone or tablet, which has no worker of its own. */
  phone?: boolean;
  /** More pages of the settings, by their id, such as those of an app. */
  pages?: Record<string, SettingsPage>;
}

/** All of Decode. It needs a router and a `QueryClientProvider` around it. For another workspace, give it another `key`. */
export function Decode({ host, base = "", ...rest }: DecodeProps) {
  const all = { host, base, ...rest };
  return (
    <HostProvider host={(host.hub ?? {}) as AnyHost}>
      <ToastProvider>
        {host.hub ? (
          <WithHub {...all} />
        ) : (
          <DecodeProvider host={host} me={rest.me} spaces={rest.spaces} base={base}>
            <Frame {...rest} />
          </DecodeProvider>
        )}
      </ToastProvider>
    </HostProvider>
  );
}
function WithHub({ host, base, ...rest }: DecodeProps & { base: string }) {
  const start = useRead("shared", "decode.start", {});
  const client = useQueryClient();
  useEffect(() => host.hub!.onChange((areas: Area[]) => void changed(client, ...areas)), [host, client]);
  // The own worker works without the hub.
  if (!start.data && !(start.error && host.own.length))
    return (
      <Page width="narrow">
        {start.error ? (
          <Stack gap="md">
            <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void start.refetch() }}>{messageOf(start.error)}</Alert>
            {rest.above}
          </Stack>
        ) : (
          <Text variant="muted">Loading…</Text>
        )}
      </Page>
    );
  return (
    <DecodeProvider host={host} me={rest.me} spaces={rest.spaces} base={base} shared={start.data}>
      <Frame {...rest} offline={codeOf(start.error) === "offline"} />
    </DecodeProvider>
  );
}

/** What was written stays as long as the page, also while another app is open in it. */
let guarded = false;
function guard() {
  if (guarded) return;
  guarded = true;
  window.addEventListener("beforeunload", (e) => {
    if (hasUnsaved()) e.preventDefault();
  });
}

/** The menu with all sessions, the header, and the open page. */
function Frame({ above, pages, phone = false, offline = false }: Omit<DecodeProps, "host" | "base"> & { offline?: boolean }) {
  const { host, base, sessions, shown, workers, connecting, shared, count, lost } = useDecode();
  const go = useGo();
  const large = useLargeViewport();
  const touch = useTouch();
  const folders = useFolders();
  const { pathname, search } = useLocation();
  useEffect(guard, []);
  /** On a phone the menu covers the page. A new shell has it closed; what was written stays. */
  const [shell, setShell] = useState(0);

  const at = pathname.slice(base.length).replace(/\/+$/, "");
  const [, place, first, second, part] = at.split("/").map(decodeURIComponent);
  const worker = useWorker(place === "s" ? first : undefined);
  const open = worker && sessions.find((p) => p.worker === first && p.session.id === second)?.session;
  const parent = open?.parent ? sessions.find((p) => p.worker === first && p.session.id === open.parent)?.session : undefined;

  const [closed, setClosed] = useState<readonly string[]>([]);
  const toggle = (id: string) => setClosed((all) => (all.includes(id) ? all.filter((c) => c !== id) : [...all, id]));
  /** A new session, in this folder if there is one. */
  const start = (at?: { worker: string; folder: string }) => {
    go(at ? `/new?${new URLSearchParams(at)}` : "");
    if (!large) setShell((n) => n + 1);
  };
  /** The session or folder whose menu is open, and the one with a dialog. */
  const [menu, setMenu] = useState<string>();
  const [folder, setFolder] = useState<{ of: FolderInfo; ask: FolderAsk }>();
  const [asked, setAsked] = useState<{ of: Placed; ask: SessionAsk }>();
  const active = place === "s" && first && second ? sessionPath(first, parent?.id ?? second) : place === "archive" || place === "settings" ? `/${place}` : "";

  const items = directories(shown).map(({ id, worker: w, folder: path, sessions }): SidebarItem => {
    const isOpen = !closed.includes(id);
    // Without the hub, there is nothing to set.
    const of = folders.of(w, path);
    const name = folders.name(w, path);
    // Nothing that waits is hidden in a closed one.
    const marker = isOpen ? undefined : (markerOf(mostUrgent(sessions)) ?? undefined);
    return {
      id,
      label: name,
      icon: isOpen ? <FolderOpen /> : <Folder />,
      meta: lost.has(w) ? <Text as="span" variant="caption">Not reachable</Text> : undefined,
      // Under the pointer, the buttons take the place of the marker. Without one, both are always there.
      badge: touch ? undefined : marker,
      trailing: touch ? marker : undefined,
      actionsPinned: touch || menu === id,
      actions: (
        <>
          {of ? (
            <IconButton label={`Configure ${name}`} size="sm" onClick={() => setFolder({ of, ask: "configure" })}>
              <Settings2 />
            </IconButton>
          ) : null}
          <IconButton label={`New session in ${name}`} size="sm" disabled={lost.has(w)} onClick={() => start({ worker: w, folder: path })}>
            <Plus />
          </IconButton>
          {of ? (
            <DropdownMenu open={menu === id} onOpenChange={(on) => setMenu(on ? id : undefined)}>
              <DropdownMenuTrigger asChild>
                <IconButton label={`Menu of ${name}`} size="sm">
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <FolderMenu onAsk={(ask) => setFolder({ of, ask })} />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </>
      ),
      expanded: isOpen,
      onExpandedChange: () => toggle(id),
      children: sessions.map((p) => {
        const path = sessionPath(p.worker, p.session.id);
        const marker = markOf(p);
        const waiting = p.session.queue.length;
        const its = workers.find((x) => x.place.id === p.worker);
        return {
          id: path,
          label: p.session.title || "New session",
          media: p.session.tag ? <TagBadge tag={p.session.tag} /> : undefined,
          // Under the pointer, the menu takes the place of it.
          badge: marker || waiting ? (
            <Stack direction="row" gap="xs" align="center" justify="end">
              {waiting || null}
              {marker}
            </Stack>
          ) : undefined,
          // It stays while its menu is open, also if the pointer is in the menu.
          actionsPinned: menu === path,
          actions: its ? (
            <DropdownMenu open={menu === path} onOpenChange={(on) => setMenu(on ? path : undefined)}>
              <DropdownMenuTrigger asChild>
                <IconButton label={`Menu of ${p.session.title || "New session"}`} size="sm">
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <SessionMenu worker={its} of={p.session} open={active === path} onAsk={(ask) => setAsked({ of: p, ask })} />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined,
        };
      }),
    };
  });

  const all = usePages(pages);
  const way = ((): { label: string; to?: string }[] => {
    if (place === "s") {
      const title = open ? open.title || "New session" : "Session";
      return parent ? [{ label: parent.title || "Session", to: sessionPath(first!, parent.id) }, { label: title }] : [...(open ? [{ label: folders.name(first!, open.folder) }] : []), { label: title }];
    }
    if (place === "archive") return [{ label: "Archive" }];
    if (place !== "settings") return [{ label: "New session" }];
    if (!first) return [{ label: "Settings" }];
    const page = { label: all[first]?.name ?? "Not found" };
    const one = second && first === "workers" ? (shared?.workers.find((w) => w.id === second)?.name ?? workers.find((w) => w.place.id === second)?.place.name) : undefined;
    return [{ label: "Settings", to: "/settings" }, ...(one ? [{ ...page, to: "/settings/workers" }, { label: one }] : [page])];
  })();
  const link = ({ label, to }: { label: string; to?: string }): BreadcrumbItem => (to === undefined ? { label } : { label, href: base + to || "/", onOpen: () => go(to) });
  const title = way.at(-1)!.label;
  useEffect(() => host.title?.(title, count), [host, title, count]);
  const askedOf = asked && workers.find((w) => w.place.id === asked.of.worker);

  return (
    <>
      <SidebarShell
        key={shell}
        sidebar={{
          title: "Decode",
          defaultWidth: 280,
          actions: [{ label: "New session", icon: <Plus />, onClick: () => start() }],
          toolbar: above,
          items,
          empty: connecting ? "Connecting…" : "No sessions yet",
          footerItems: [
            { id: "/archive", label: "Archive", icon: <Archive /> },
            { id: "/settings", label: "Settings", icon: <Gear /> },
          ],
          activeId: active,
          onSelect: (item) => (item.children ? toggle(item.id) : go(item.id)),
        }}
        // A long title would leave no place for the links before it.
        way={(large ? [{ label: "Decode", to: "" }, ...way] : place === "s" ? way.slice(-1) : way).map(link)}
        actions={
          <>
            {parent && !large ? (
              <IconButton label={`Back to ${parent.title || "the session"}`} size="lg" onClick={() => go(sessionPath(first!, parent.id))}>
                <CornerLeftUp />
              </IconButton>
            ) : null}
            {offline ? <Chip readOnly dot size="sm" tone="warning">Offline</Chip> : null}
            {shared?.preference.away ? <Chip readOnly dot size="sm" tone="info">Away</Chip> : null}
            {worker && open ? <SessionActions key={open.id} worker={worker} session={open} part={part} /> : null}
          </>
        }
      >
        <Routes>
          <Route path="s/:worker/:session/:part?" element={<SessionPage />} />
          <Route path="archive" element={<ArchivePage />} />
          <Route path="settings/:page?/:item?" element={<Settings pages={all} />} />
          <Route path="new" element={<NewSession key={search} phone={phone} />} />
          <Route index element={<NewSession phone={phone} />} />
          <Route path="*" element={<EmptyState size="fill" title="There is no such page" />} />
        </Routes>
      </SidebarShell>
      {folder ? <FolderDialog {...folder} onClose={() => setFolder(undefined)} /> : null}
      {asked && askedOf ? <SessionDialog worker={askedOf} of={asked.of.session} open={active === sessionPath(asked.of.worker, asked.of.session.id)} ask={asked.ask} onClose={() => setAsked(undefined)} /> : null}
    </>
  );
}
