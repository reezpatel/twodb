import { hasUnsaved } from "./parts/unsaved.ts";
import { stateOf } from "@twodb/agent-chat";
import { changed, codeOf, HostProvider, messageOf, ToastProvider, type AnyHost, type Me, type Space } from "@twodb/app-kit";
import { useQueryClient } from "@tanstack/react-query";
import { Alert, AppShell, AppShellBody, AppShellHeader, AppShellMain, Badge, Button, EmptyState, IconButton, Page, Sidebar, Stack, StateDot, Text, useLargeViewport, type SidebarSectionData } from "@twodb/blocks";
import { Archive, Laptop, Menu, MessageSquare, Moon, Plus, Settings as Gear, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router";
import type { Area, DecodeHost } from "./host.ts";
import { ArchivePage } from "./Archive.tsx";
import { inSections, nameOf, SECTIONS } from "./lib/order.ts";
import { NewSession } from "./NewSession.tsx";
import { DecodeProvider, sessionPath, useDecode } from "./parts/context.tsx";
import { giveToDecode, useGiven, wordsOf } from "./parts/given.ts";
import { useRead } from "./parts/data.ts";
import { SessionPage } from "./session/SessionPage.tsx";
import { Settings, type SettingsPage } from "./settings/Settings.tsx";

export interface DecodeProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: DecodeHost;
  me?: Me;
  spaces: Space[];
  /** Above the menu: choosing the workspace and the spaces. */
  above?: ReactNode;
  /** It runs on a phone or tablet, which has no worker of its own. */
  phone?: boolean;
  /** At the end of the menu, such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  /** More pages of the settings, by their id, such as those of an app. */
  pages?: Record<string, SettingsPage>;
}

/** All of Decode. It needs a router and a `QueryClientProvider` around it. For another workspace, give it another `key`. */
export function Decode({ host, ...rest }: DecodeProps) {
  const frame = (
    <ToastProvider>{host.hub ? <WithHub host={host} {...rest} /> : <DecodeProvider host={host} me={rest.me} spaces={rest.spaces}><Frame {...rest} /></DecodeProvider>}</ToastProvider>
  );
  return <HostProvider host={(host.hub ?? {}) as AnyHost}>{frame}</HostProvider>;
}
function WithHub({ host, ...rest }: DecodeProps) {
  const start = useRead("shared", "decode.start", {});
  const client = useQueryClient();
  useEffect(() => host.hub!.onChange((areas: Area[]) => void changed(client, ...areas)), [host, client]);
  // The own worker works without the hub.
  if (!start.data && !(start.error && host.own.length))
    return (
      <Page padding="lg" width="narrow">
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
    <DecodeProvider host={host} me={rest.me} spaces={rest.spaces} shared={start.data}>
      <Frame {...rest} offline={codeOf(start.error) === "offline"} />
    </DecodeProvider>
  );
}

/** The first thing that a new user sees. */
function NoWorker({ phone, far }: { phone: boolean; far: readonly { name: string }[] }) {
  return (
    <Page as="div" width="narrow">
      <Stack gap="lg">
        <EmptyState icon={<Laptop />} title="Add a machine" description={`Agents work on a computer, not ${phone ? "on this phone" : "in this window"}. A small program there, the worker, keeps them going.`} />
        {far.length ? <Alert tone="info">{`${far.map((w) => w.name).join(", ")} can only be used on the machine itself, as it is in no private network such as Tailscale or NetBird.`}</Alert> : null}
        <Stack gap="sm">
          <Text>1. On a Mac, install the Decode app and choose “Set up”. On Linux, start twodb-worker.</Text>
          <Text>2. Sign it in. On Linux with: twodb-worker login, followed by the address of your server.</Text>
          <Text>3. {phone ? "This phone has to be in the same private network as the machine, for example with its VPN app on." : "It appears here by itself."}</Text>
        </Stack>
      </Stack>
    </Page>
  );
}

function Frame({ above, links = [], pages, phone = false, offline = false }: Omit<DecodeProps, "host"> & { offline?: boolean }) {
  const { sessions, workers, others, connecting, shared, spaces } = useDecode();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const large = useLargeViewport();
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (hasUnsaved()) e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  const to = (path: string) => {
    setMenu(false);
    void navigate(path);
  };
  // Folders of a space that is not selected are left out. Those that the hub does not know are always there.
  const hidden = new Set(shared?.folders.filter((f) => spaces.length && !spaces.some((s) => s.id === f.space)).map((f) => `${f.folder.worker_id} ${f.folder.path}`));
  const shown = sessions.filter((p) => !hidden.has(`${p.worker} ${p.session.folder}`));
  const many = workers.length > 1;
  const sections: SidebarSectionData[] = inSections(shown).map(({ section, sessions }) => ({
    id: section,
    label: SECTIONS[section],
    items: sessions.map((p) => {
      const path = sessionPath(p.worker, p.session.id);
      const s = p.session;
      return {
        id: path,
        label: s.title || "New session",
        variant: "detailed" as const,
        description: (section === "waiting" || section === "working") && s.about ? s.about : [nameOf(s.folder), many ? workers.find((w) => w.place.id === p.worker)?.place.name : null].filter(Boolean).join(" · "),
        media: s.status === "sleeping" && !p.gone ? <Moon size={12} aria-label="Sleeping" /> : <StateDot {...(p.gone ? { state: "gone" as const, label: "The worker cannot be reached" } : stateOf(s))} />,
        badge: s.queue.length || undefined,
        active: pathname === path || pathname.startsWith(path + "/"),
        onSelect: () => to(path),
      };
    }),
  }));
  const place = (path: string, label: string, icon: ReactNode) => ({ id: path, label, icon, active: pathname === path || pathname.startsWith(path + "/"), onSelect: () => to(path) });
  const button = large ? null : (
    <IconButton label="Menu" size="lg" onClick={() => setMenu(true)}>
      <Menu />
    </IconButton>
  );
  const header = (title: string) => (
    <AppShellHeader bordered size="lg">
      {button}
      <Text as="h1" variant="heading" truncate grow>{title}</Text>
      {offline ? <Badge size="sm" tone="warning" icon={<TriangleAlert />}>Offline</Badge> : null}
      {shared?.preference.away ? <Badge size="sm" tone="info">Away</Badge> : null}
    </AppShellHeader>
  );
  const given = useGiven();
  const page = (title: string, inside: ReactNode) => (
    <>
      {header(title)}
      {given ? <Alert tone="info" layout="banner" action={{ label: "Do not send it", onClick: () => giveToDecode(undefined) }}>{`Choose the session for ${wordsOf(given)}, or start a new one.`}</Alert> : null}
      <Stack as="main" grow fill>{inside}</Stack>
    </>
  );
  return (
    <AppShell>
      <AppShellBody>
        <Sidebar
          title="Decode"
          variant="responsive"
          open={menu}
          onOpenChange={setMenu}
          toolbar={
            <Stack gap="sm">
              {above}
              <Button width="full" onClick={() => to("/new")}>
                <Plus /> New session
              </Button>
            </Stack>
          }
          sections={sections}
          footerItems={[place("/archive", "Archive", <Archive />), place("/settings", "Settings", <Gear />), ...links.map((l) => ({ ...l, active: false, onSelect: l.onSelect }))]}
        />
        <AppShellMain>
          <Routes>
            <Route path="s/:worker/:session/:part?" element={<SessionPage menu={button} />} />
            <Route path="new" element={page("New session", <NewSession />)} />
            <Route path="archive" element={page("Archive", <ArchivePage />)} />
            <Route path="settings/:page?" element={page("Settings", <Settings more={pages} />)} />
            <Route path="/" element={shown.length ? page("Decode", <EmptyState size="fill" icon={<MessageSquare />} title="Choose a session" action={large ? undefined : <Button onClick={() => setMenu(true)}>Show the sessions</Button>} />) : workers.length === 0 ? page("Decode", <NoWorker phone={phone} far={others} />) : connecting ? page("Decode", <EmptyState size="fill" title="Connecting…" />) : page("New session", <NewSession />)} />
            <Route path="*" element={page("Decode", <EmptyState size="fill" title="There is no such page" />)} />
          </Routes>
        </AppShellMain>
      </AppShellBody>
    </AppShell>
  );
}
