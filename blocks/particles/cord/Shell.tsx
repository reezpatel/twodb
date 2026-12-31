import { MessageSquare, MessageSquarePlus, MessagesSquare, Phone, Search, Settings, Star, WifiOff } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { Banner, BottomBar, Button, ButtonGroup, IconButton, PaneHead, Panes, Spacer, Stack, useLargeViewport } from "../../src";
import { CallList, ChatList, ThreadList } from "./Lists";
import { ME, root } from "./mock";
import { Face, pinnedFirst } from "./show";
import { useCord } from "./store";

export type Area = "chats" | "threads" | "calls";
const AREAS: { id: Area; label: string; icon: ReactNode; path: string }[] = [
  { id: "chats", label: "Chats", icon: <MessageSquare />, path: root },
  { id: "threads", label: "Threads", icon: <MessagesSquare />, path: `${root}/threads` },
  { id: "calls", label: "Calls", icon: <Phone />, path: `${root}/calls` },
];

export interface ShellProps {
  area: Area;
  /** What a phone shows. */
  on: "list" | "main" | "side";
  chat?: string;
  thread?: string;
  main: ReactNode;
  side?: ReactNode;
}
/** A list with the three places of Cord above it, as the ribbon with the apps at the very left is the hub's. On a phone, a bar at the bottom. */
export function Shell({ area, on, chat, thread, main, side }: ShellProps) {
  const { page, chats, state, go, setQuery, toChat, offline, toast } = useCord();
  const large = useLargeViewport();
  const known = state === "empty" ? [] : chats;
  const news: Record<Area, number> = {
    chats: known.filter((c) => !c.archived && !c.muted && (c.unread || c.marked)).length,
    threads: known.reduce((n, c) => n + Object.values(c.threadNews ?? {}).filter(Boolean).length, 0),
    calls: 0,
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        return go(`${root}/search`);
      }
      if (document.querySelector("[role=dialog], [role=alertdialog], [role=menu]")) return;
      if (e.key === "Escape" && on === "side" && chat) return toChat(chat);
      if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const all = chats.filter((c) => !c.archived).toSorted(pinnedFirst);
        const i = all.findIndex((c) => c.id === chat);
        const next = all[i < 0 ? 0 : i + (e.key === "ArrowUp" ? -1 : 1)];
        if (next) toChat(next.id);
      }
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  });

  const settings = page === `${root}/settings`;
  const network = offline ? (
    <Banner tone="warning" icon={<WifiOff />} actions={<Button size="xs" variant="outline" onClick={() => toast("Trying to connect…", "info")}>Try now</Button>}>No connection. Messages wait here.</Banner>
  ) : null;
  const list = (
    <>
      <PaneHead title={large ? "Cord" : AREAS.find((a) => a.id === area)!.label} level={on === "list" ? 1 : 2}>
        {large ? null : <IconButton label="Starred messages" size="lg" onClick={() => go(`${root}/starred`)}><Star /></IconButton>}
        <IconButton label="Search messages" size="lg" active={page === `${root}/search`} onClick={() => go(`${root}/search`)}><Search /></IconButton>
        <IconButton label="New chat" size="lg" onClick={() => setQuery({ dialog: "new-chat" })}><MessageSquarePlus /></IconButton>
      </PaneHead>
      {network}
      {large ? (
        <Stack padding="sm">
          <ButtonGroup aria-label="Places" width="full" size="sm">
            {AREAS.map(({ id, label, path }) => (
              <Button key={id} variant="secondary" active={id === area} aria-pressed={id === area} aria-label={news[id] ? `${label}, ${news[id]} new` : label} onClick={() => go(path)}>
                {label}{news[id] ? ` ${news[id]}` : ""}
              </Button>
            ))}
          </ButtonGroup>
        </Stack>
      ) : null}
      {area === "threads" ? <ThreadList open={thread} /> : area === "calls" ? <CallList open={chat} /> : <ChatList open={chat} />}
      {large ? (
        <Stack direction="row" align="center" gap="xs" padding="sm" divider="top">
          <Button variant="ghost" active={page === `${root}/starred`} onClick={() => go(`${root}/starred`)}><Star /> Starred</Button>
          <Spacer />
          <IconButton label="You and your settings" size="xxl" shape="circle" active={settings} onClick={() => go(`${root}/settings`)}><Face id={ME} size="sm" online={!offline} /></IconButton>
        </Stack>
      ) : null}
    </>
  );
  const items = [
    ...AREAS.map(({ id, label, icon, path }) => ({ id, label, icon, badge: news[id] ? String(news[id]) : undefined, active: !settings && id === area, onSelect: () => go(path) })),
    { id: "settings", label: "Settings", icon: <Settings />, active: settings, onSelect: () => go(`${root}/settings`) },
  ];
  return (
    <Panes
      rail={null}
      list={list}
      main={<>{large ? null : network}{main}</>}
      side={side}
      on={on}
      bar={page.startsWith(`${root}/chat/`) ? null : <BottomBar label="Places" items={items} />}
    />
  );
}

