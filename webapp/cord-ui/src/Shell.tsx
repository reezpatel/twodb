import { useQueryClient } from "@tanstack/react-query";
import { HostProvider, ToastProvider, useToasts, type Me, type Space } from "@twodb/app-kit";
import { Alert, Banner, BottomBar, Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, IconButton, NavRail, Page, Panes, Stack, Text, useLargeViewport, type BottomBarItem } from "@twodb/blocks";
import { Bell, BellOff, Ellipsis, MessagesSquare, MessageSquare, Phone, Search, Settings, Star, Video, WifiOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import type { ChatInfo } from "./api/cord.ts";
import { Calls } from "./call/call.ts";
import { CallView } from "./call/CallView.tsx";
import { Conversation, GoneChat, NoConversation } from "./chat/Conversation.tsx";
import { ChatList } from "./chats/ChatList.tsx";
import { ChatMenu } from "./chats/ChatMenu.tsx";
import { ClearDialog } from "./chats/ClearDialog.tsx";
import { inList } from "./chats/order.ts";
import type { Area, Host } from "./host.ts";
import { Store, type Place } from "./lib/store.ts";
import { InfoPane } from "./pages/Info.tsx";
import { CallsPage, SearchPage, StarredPage, ThreadsPage } from "./pages/Lists.tsx";
import { PersonPage } from "./pages/Person.tsx";
import { SettingsPage } from "./pages/Settings.tsx";
import { CordProvider, describe, isMuted, seenLine, useChat, useCord, usePeople, useRun, useShows, useStore } from "./parts/context.tsx";
import { changed } from "./parts/data.ts";
import { ChatFace, Face } from "./parts/Face.tsx";
import { Head } from "./parts/Head.tsx";
import { chatPath, useGo } from "./parts/nav.ts";
import { typingText } from "./parts/words.ts";

export interface CordProps {
  /** Must stay the same object while the workspace is the same. */
  host: Host;
  me: Me;
  spaces?: Space[];
  /** In the settings: choosing the workspace. */
  above?: ReactNode;
  /** In the settings, such as the way back to the hub. */
  links?: { id: string; label: string; icon: ReactNode; onSelect: () => void }[];
  /** For errors outside of a query: the session may be over. */
  ended?: (e: unknown) => void;
}

/** The stores of pages that are open, for the question whether something is not sent yet. */
const open = new Set<Store>();
export const hasUnsaved = () => [...open].some((s) => s.hasUnsaved());

/** All of Cord. It needs a router and a `QueryClientProvider` around it. For another workspace, give it another `key`. */
export function Cord({ host, me, above, links, ended }: CordProps) {
  const client = useQueryClient();
  const [cord, setCord] = useState<{ store: Store; calls: Calls }>();
  useEffect(() => {
    const store: Store = new Store({ host, me: me.user, onNews: (areas: Area[]) => void changed(client, ...areas), onCall: (n) => calls.heard(n), onError: ended });
    const calls = new Calls(host, me.user, store.device);
    open.add(store);
    store.start();
    const [online, visible] = [() => store.tryNow(), () => store.setVisible(document.visibilityState === "visible")];
    visible();
    window.addEventListener("online", online);
    window.addEventListener("offline", store.doubt);
    // Browsers keep a page that was left, with its connection, for the way back. There are only a few connections for each server, so
    // after some pages nothing would load any more.
    window.addEventListener("pagehide", store.doubt);
    window.addEventListener("pageshow", online);
    document.addEventListener("visibilitychange", visible);
    setCord({ store, calls });
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", store.doubt);
      window.removeEventListener("pagehide", store.doubt);
      window.removeEventListener("pageshow", online);
      document.removeEventListener("visibilitychange", visible);
      calls.close();
      store.end();
      open.delete(store);
    };
  }, [host, me.user, client, ended]);
  if (!cord) return null;
  return (
    <HostProvider host={host}>
      <ToastProvider>
        <CordProvider value={{ host, store: cord.store, me }}>
          <Begin above={above} links={links} calls={cord.calls} />
        </CordProvider>
      </ToastProvider>
    </HostProvider>
  );
}

function Begin(props: Pick<CordProps, "above" | "links"> & { calls: Calls }) {
  const { store } = useCord();
  const [ready, error] = useStore((s) => [!!s.overview, s.error] as const);
  if (ready) return <Frame {...props} />;
  return (
    <Page padding="lg" width="narrow">
      {error ? (
        <Stack gap="md">
          <Alert tone="danger" icon action={{ label: "Try again", onClick: store.tryNow }}>
            {error}
          </Alert>
          {props.above}
        </Stack>
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </Page>
  );
}

const ID = "([0-9A-Za-z]{26})";
/** What the address says. */
function read(path: string) {
  const m = path.match(new RegExp(`^/chat/${ID}(?:/(info)|/thread/${ID})?/?$`));
  if (m) return { page: "chat", id: undefined, chat: m[1]!.toUpperCase(), info: !!m[2], thread: m[3]?.toUpperCase() ?? null };
  const [, page = "", id] = path.split("/");
  return { page: page === "person" && !id ? "" : page, id: id?.toUpperCase(), chat: undefined, info: false, thread: null };
}

function Frame({ above, links = [], calls }: Pick<CordProps, "above" | "links"> & { calls: Calls }) {
  const { host, store, me } = useCord();
  const { toast } = useToasts();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const go = useGo();
  const large = useLargeViewport();
  const at = useMemo(() => read(pathname), [pathname]);
  const chat = useChat(at.chat);
  const threads = useStore((s) => s.overview?.threads ?? 0);
  const online = useStore((s) => s.online);
  const hasCalls = useStore((s) => !!s.overview?.calls);
  const chats = useStore((s) => s.chats);
  const unread = useStore((s) => [...s.chats.values()].filter((c) => !c.mine?.archived && !isMuted(c) && (store.unreadOf(c.chat.id) > 0 || c.mine?.unread_mark)).length);

  useEffect(() => {
    document.title = `${unread ? `(${unread}) ` : ""}Cord`;
    const app = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    void (unread ? app.setAppBadge?.(unread) : app.clearAppBadge?.())?.catch(() => {});
  }, [unread]);
  useEffect(() => {
    const leave = (e: BeforeUnloadEvent) => {
      if (store.hasUnsaved()) e.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, [store]);

  useEffect(() => host.onOpen?.((page) => go.to(page)), [host, go]);
  // Also if the settings are never opened: the server has to know the newest address of this browser.
  useEffect(() => void host.push?.state().catch(() => {}), [host]);

  // Which place the user sees, for notifications.
  const place: Place | null = useMemo(() => (at.chat ? { chat: at.chat, thread: at.thread } : null), [at.chat, at.thread]);
  useEffect(() => store.look(place), [store, place]);

  const beside = at.info || !!at.thread;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        return go.to("/search");
      }
      if (document.querySelector("[role=dialog][data-state=open], [role=menu][data-state=open]")) return;
      if (e.key === "Escape" && beside && at.chat) return go.chat(at.chat);
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const all = [...store.get().chats.values()].filter((c) => !c.mine?.archived).sort(inList);
        const i = all.findIndex((c) => c.chat.id === at.chat);
        const next = all[i < 0 ? 0 : i + (e.key === "ArrowUp" ? -1 : 1)];
        if (next) go.chat(next.chat.id);
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [go, store, beside, at.chat]);

  const call = useCallback((c: ChatInfo, video: boolean) => void calls.start(c.chat.id, video), [calls]);
  const current = at.chat;
  const callHere = useCallback(
    (video: boolean) => {
      const c = current && store.get().chats.get(current);
      if (c) call(c, video);
    },
    [store, current, call],
  );

  const place_ = (id: string, label: string, icon: ReactNode, path: string, badge?: number): BottomBarItem => ({ id, label, icon, badge: badge ? String(badge) : undefined, active: at.page === id || (id === "chat" && ["", "person"].includes(at.page)), onSelect: () => go.to(path) });
  const main = [place_("chat", "Chats", <MessageSquare />, "/", unread), place_("threads", "Threads", <MessagesSquare />, "/threads", threads), ...(hasCalls ? [place_("calls", "Calls", <Phone />, "/calls")] : [])];
  const more = [place_("starred", "Starred", <Star />, "/starred"), place_("search", "Search", <Search />, "/search")];
  const settings = place_("settings", "Settings", <Settings />, "/settings");

  const pages: Record<string, ReactNode> = {
    threads: <ThreadsPage />,
    starred: <StarredPage />,
    calls: <CallsPage onCall={call} />,
    search: <SearchPage />,
    person: <PersonPage key={at.id} id={at.id ?? ""} onCall={call} />,
    settings: <SettingsPage above={above} links={links.map((l) => <Button key={l.id} variant="secondary" onClick={l.onSelect}>{l.icon} {l.label}</Button>)} />,
  };
  if (at.page !== "" && at.page !== "chat" && !pages[at.page]) return <Navigate to="/" replace />;
  const gone = at.page === "chat" && !chat && chats.size >= 0;
  return (
    <>
      {online ? null : (
        <Banner tone="warning" icon={<WifiOff />} actions={<Button size="xs" variant="outline" onClick={() => (store.tryNow(), toast("Trying to connect…", { tone: "info" }))}>Try now</Button>}>
          No connection. Messages are sent as soon as there is one.
        </Banner>
      )}
      <Panes
        rail={<NavRail label="Main places" items={[...main, ...more]} bottom={<NavRailSettings me={me.user} item={settings} />} />}
        bar={at.page === "chat" ? null : <BottomBar label="Main places" items={[...main, settings]} />}
        on={at.page === "" ? "list" : beside && chat ? "side" : "main"}
        list={<ChatList open={at.chat} />}
        main={
          at.page === "" ? <NoConversation /> : at.page !== "chat" ? pages[at.page] : gone ? (
            <>
              <Head title="Chat" onBack={() => go.to("/")} />
              <GoneChat onBack={() => go.to("/")} />
            </>
          ) : (
            <ChatPane key={chat!.chat.id} chat={chat!} calls={hasCalls} onCall={callHere} shown={large || !beside} />
          )
        }
        side={
          !chat || !beside ? undefined : at.info ? (
            <InfoPane key={"info" + chat.chat.id} chat={chat} onCall={call} />
          ) : (
            <ThreadPane key={at.thread} chat={chat} thread={at.thread!} onClose={() => void navigate(chatPath(chat.chat.id))} />
          )
        }
      />
      <CallView calls={calls} />
    </>
  );
}
function NavRailSettings({ me, item }: { me: string; item: BottomBarItem }) {
  return (
    <IconButton label="Settings" size="xxl" shape="circle" active={item.active} aria-current={item.active ? "page" : undefined} onClick={item.onSelect}>
      <Face id={me} size="md" />
    </IconButton>
  );
}

function ChatPane({ chat, calls, onCall, shown }: { chat: ChatInfo; calls: boolean; onCall: (video: boolean) => void; shown: boolean }) {
  const { store, me } = useCord();
  const { all, nameOf } = usePeople();
  const run = useRun();
  const go = useGo();
  const show = useShows();
  const id = chat.chat.id;
  const place = useMemo<Place>(() => ({ chat: id, thread: null }), [id]);
  const { title, other } = describe(chat, me.user, all);
  const presence = useStore((s) => (other ? s.presence.get(other.id) : undefined));
  const here = useStore((s) => chat.members.filter((m) => m.user_id !== me.user && s.presence.get(m.user_id)?.online).length);
  const typing = useStore((s) => s.typing.get(id));
  const [clearing, setClearing] = useState(false);
  const muted = isMuted(chat);
  const group = chat.chat.kind === "group";
  const about = typing ? typingText([...typing.keys()].map((u) => nameOf(u).split(" ")[0]!)) : group ? (chat.members.length === 1 ? "Only you" : `${chat.members.length} members${here ? `, ${here} online` : ""}`) : seenLine(presence, show);
  const callable = calls && !group && other?.active && other.kind === "person";
  return (
    <>
      <Head level={shown ? 1 : 2} title={title} media={<ChatFace chat={chat} size="md" online />} about={about} onBack={() => go.to("/")} onTitle={{ label: "About this chat", run: () => go.to(`/chat/${id}/info`) }}>
        {callable ? (
          <>
            <IconButton label="Call" size="lg" onClick={() => onCall(false)}>
              <Phone />
            </IconButton>
            <IconButton label="Video call" size="lg" onClick={() => onCall(true)}>
              <Video />
            </IconButton>
          </>
        ) : null}
        {muted ? (
          <IconButton label="Muted. Unmute" size="lg" onClick={() => run(() => store.saveMine(id, { muted_until: null }), "Notifications are on again")}>
            <BellOff />
          </IconButton>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="Options of this chat" size="lg">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" collisionPadding={8}>
            <ChatMenu chat={chat} unread={0} onClear={() => setClearing(true)} />
          </DropdownMenuContent>
        </DropdownMenu>
      </Head>
      <Conversation place={place} chat={chat} onCall={onCall} />
      {clearing ? <ClearDialog chat={id} onClose={() => setClearing(false)} /> : null}
    </>
  );
}

function ThreadPane({ chat, thread, onClose }: { chat: ChatInfo; thread: string; onClose: () => void }) {
  const { store, me } = useCord();
  const { all } = usePeople();
  const run = useRun();
  const id = chat.chat.id;
  const place = useMemo<Place>(() => ({ chat: id, thread }), [id, thread]);
  const top = useStore((s) => s.parts.get(`${id}/${thread}`)?.top);
  const shown = useStore((s) => (top ? s.changes.reduce((x, c) => (c.info && c.message === thread ? c.info(x) : x), top) : undefined));
  const follows = !!shown?.thread?.follows;
  return (
    <>
      <Head title="Thread" about={describe(chat, me.user, all).title} onBack={onClose} onClose={onClose}>
        {top ? (
          <IconButton label={follows ? "Do not follow this thread" : "Follow this thread"} size="lg" onClick={() => run(() => store.follow(top, !follows), follows ? "You are not told about new replies any more" : "You are told about new replies")}>
            {follows ? <Bell /> : <BellOff />}
          </IconButton>
        ) : null}
      </Head>
      <Conversation place={place} chat={chat} onCall={() => {}} />
    </>
  );
}
