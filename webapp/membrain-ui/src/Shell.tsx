import { useQueryClient } from "@tanstack/react-query";
import { hasDraft } from "@twodb/agent-chat";
import { HostProvider, KeysHelp, localZone, shows, ToastProvider, useFirstKey, useKeys, type Me, type Shortcuts, type Space } from "@twodb/app-kit";
import { BottomBar, EmptyState, IconButton, NavRail, Panes, Stack, useLargeViewport, type BottomBarItem } from "@twodb/blocks";
import { LayoutDashboard, MessageCircle, Settings as SettingsIcon, UsersRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { SurfaceList } from "./glance/SurfaceList.tsx";
import { SurfacePane } from "./glance/SurfacePane.tsx";
import { AREAS, type Area, type Host } from "./host.ts";
import { noraOf } from "./lib/nora.ts";
import { NiriList } from "./niris/NiriList.tsx";
import { NiriPane } from "./niris/NiriPane.tsx";
import { NoraPage } from "./nora/NoraPage.tsx";
import { Thinking } from "./nora/Thinking.tsx";
import { MembrainProvider } from "./parts/context.tsx";
import { changed, useRead } from "./parts/data.ts";
import { useFresh } from "./parts/live.ts";
import { useBeside } from "./parts/nav.ts";
import { useSettings } from "./settings/preference.tsx";
import { SettingsList, SettingsPart } from "./settings/SettingsPage.tsx";

export interface MembrainProps {
  /** Must stay the same object while the workspace and the spaces are the same. */
  host: Host;
  me: Me;
  allSpaces: Space[];
  /** Choosing the workspace and the spaces. */
  above?: ReactNode;
  /** Such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
}
/** All of Membrain. It needs a router and a `QueryClientProvider` around it. */
export function Membrain({ host, ...rest }: MembrainProps) {
  return (
    <HostProvider host={host}>
      <ToastProvider>
        <Frame {...rest} host={host} />
      </ToastProvider>
    </HostProvider>
  );
}
const SHORTCUTS: Shortcuts = [
  ["Anywhere", [["g n", "Nora"], ["g w", "Niris"], ["g g", "Glance"], ["g s", "Settings"], ["?", "These keys"]]],
  ["While writing", [["Enter", "Send"], ["Shift Enter", "New line"], ["/", "Prompts"], ["@", "People, Niris and surfaces"], ["Esc", "Without the quote"]]],
];

/** What the address says. */
function placeOf(path: string) {
  const [, page = "", id] = path.split("/");
  return { page, id: id?.toUpperCase(), part: id };
}
const isId = (id: string | undefined) => !!id && /^[0-9A-Z]{26}$/.test(id);

function Frame({ host, me, allSpaces, above, links = [] }: MembrainProps) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const client = useQueryClient();
  const [help, setHelp] = useState(false);
  const zone = useSettings().data?.preference.zone ?? localZone();
  const start = useRead("start", "membrain.start", { zone: localZone() });
  const nora = useMemo(() => noraOf(me.workspace, host), [me.workspace]); // eslint-disable-line react-hooks/exhaustive-deps -- `start` gives it the new host
  const ready = !!start.data;
  useEffect(() => {
    if (!ready) return;
    nora.start(host, start.data!.nora_unread);
    return () => nora.end();
  }, [nora, host, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useFresh(host);
  useEffect(() => host.onChange((areas: Area[]) => void changed(client, ...(areas.length ? areas : AREAS))), [host, client]);
  const go = useCallback((path: string) => void navigate(path), [navigate]);
  useEffect(() => host.onOpen?.(go), [host, go]);
  // Tells the server the address of this browser again, which may be a new one.
  useEffect(() => void host.push?.state().catch(() => {}), [host]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => void ((hasDraft() || nora.now().messages.some((m) => m.state === "sending")) && e.preventDefault());
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [nora]);
  useKeys({ "g n": () => go("/"), "g w": () => go("/niris"), "g g": () => go("/glance"), "g s": () => go("/settings"), "?": () => setHelp(true) });
  useFirstKey();

  const { page, id, part } = placeOf(pathname);
  const [beside, openBeside] = useBeside();
  const o = start.data;
  const unread = o?.nora_unread ?? 0;
  const niris = (o?.niris_waiting ?? 0) + (o?.niris_unread ?? 0);
  useEffect(() => {
    const news = (page === "" ? 0 : unread) + niris;
    document.title = news ? `(${news}) Membrain` : "Membrain";
  }, [page, unread, niris]);

  const value = useMemo(() => ({ nora, show: shows(zone), zone, spaces: allSpaces, above, links }), [nora, zone, allSpaces, above, links]);
  const many = (n: number) => (n ? (n > 99 ? "99+" : String(n)) : undefined);
  const item = (path: string, label: string, icon: ReactNode, badge?: number): BottomBarItem => ({ id: path, label, icon, badge: many(badge ?? 0), active: page === path.slice(1), onSelect: () => go(path) });
  const main = [item("/", "Nora", <MessageCircle />, page === "" ? 0 : unread), item("/niris", "Niris", <UsersRound />, niris), item("/glance", "Glance", <LayoutDashboard />)];
  const settings = item("/settings", "Settings", <SettingsIcon />);
  if (!["", "niris", "glance", "settings"].includes(page) || ((page === "niris" || page === "glance") && part && !isId(id))) return <Navigate to="/" replace />;

  const nothing = (title: string) => (
    <Stack grow fill>
      <EmptyState size="fill" title={title} />
    </Stack>
  );
  const close = () => openBeside();
  const shown = {
    "": {
      list: undefined,
      main: <NoraPage overview={o} onOpen={openBeside} />,
      side: !beside ? undefined : beside.kind === "thinking" ? (
        <Thinking key={beside.id} message={beside.id === "now" ? null : (beside.id as never)} onClose={close} />
      ) : beside.kind === "niri" ? (
        <NiriPane key={beside.id} id={beside.id as never} onBack={close} onClose={close} />
      ) : (
        <SurfacePane key={beside.id} id={beside.id as never} onBack={close} onClose={close} />
      ),
    },
    niris: { list: <NiriList open={id} onOpen={(x) => go(`/niris/${x}`)} />, main: id ? <NiriPane key={id} id={id as never} onBack={() => go("/niris")} /> : nothing("Choose a Niri"), side: undefined },
    glance: { list: <SurfaceList open={id} onOpen={(x) => go(`/glance/${x}`)} />, main: id ? <SurfacePane key={id} id={id as never} onBack={() => go("/glance")} /> : nothing("Choose a surface"), side: undefined },
    settings: { list: <SettingsList open={part ?? (large ? "nora" : undefined)} />, main: part || large ? <SettingsPart key={part ?? "nora"} id={part ?? "nora"} onBack={() => go("/settings")} /> : undefined, side: undefined },
  }[page as "" | "niris" | "glance" | "settings"];
  const on = page === "" ? (beside ? "side" : "main") : part ? "main" : "list";
  return (
    <MembrainProvider value={value}>
      <Panes
        rail={<NavRail label="Main places" items={main} bottom={<Bottom item={settings} />} />}
        bar={part || beside ? null : <BottomBar label="Main places" items={[...main, settings]} />}
        on={on}
        list={shown.list}
        main={shown.main}
        side={shown.side}
      />
      {help ? <KeysHelp shortcuts={SHORTCUTS} onClose={() => setHelp(false)} /> : null}
    </MembrainProvider>
  );
}
const Bottom = ({ item }: { item: BottomBarItem }) => (
  <IconButton label={item.label} size="xxl" shape="circle" active={item.active} aria-current={item.active ? "page" : undefined} onClick={item.onSelect}>
    <SettingsIcon />
  </IconButton>
);
