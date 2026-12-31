import {
  Brain,
  Keyboard,
  LayoutDashboard,
  MessageCircle,
  Pin,
  Settings,
  UsersRound,
  WifiOff,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  Badge,
  Banner,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Drawer,
  Kbd,
  Row,
  Rows,
  Section,
  SidebarShell,
  Stack,
  StateDot,
  useLargeViewport,
  type BottomBarItem,
  type BreadcrumbItem,
  type SidebarSectionData,
} from "../../src";
import { root } from "./mock";
import { statusMeta } from "./show";
import { niriPath, surfacePath, useMembrain } from "./store";

const SHORTCUTS: { group: string; keys: [string[], string][] }[] = [
  {
    group: "Navigate",
    keys: [
      [["g", "n"], "Nora"],
      [["g", "w"], "Niris"],
      [["g", "g"], "Glance"],
      [["g", "s"], "Settings"],
      [["?"], "Keyboard shortcuts"],
      [["Esc"], "Close side panel"],
    ],
  },
  {
    group: "While writing",
    keys: [
      [["Enter"], "Send message"],
      [["Shift", "Enter"], "New line"],
      [["/"], "Saved prompts"],
      [["@"], "Mention people, Niris, and Glance surfaces"],
    ],
  },
];

export interface ShellProps {
  active: string;
  way: BreadcrumbItem[];
  actions?: ReactNode;
  aside?: ReactNode;
  asideTitle?: string;
  contentScroll?: "auto" | "hidden";
  hideMobileBar?: boolean;
  children: ReactNode;
}

/**
 * Membrain shell built on SidebarShell (no second vertical rail next to the hub ribbon).
 * Surfaces Nora, active/waiting Niris, and pinned Glance screens directly in one collapsible sidebar.
 */
export function Shell({
  active,
  way,
  actions,
  aside,
  asideTitle = "Inspector",
  contentScroll = "auto",
  hideMobileBar = false,
  children,
}: ShellProps) {
  const { page, state, offline, beside, openBeside, go, niris, surfaces, noraStatus, toast } = useMembrain();
  const large = useLargeViewport();
  const [nirisOpen, setNirisOpen] = useState(true);
  const [glanceOpen, setGlanceOpen] = useState(true);
  const [help, setHelp] = useState(false);

  const effectiveNoraStatus =
    state === "working"
      ? "working"
      : state === "question-simple" || state === "question-multi"
        ? "waiting"
        : noraStatus;

  const activeNiris = state === "empty" ? [] : niris.filter((n) => !n.archived);
  const waitingNiris = activeNiris.filter((n) => n.status === "waiting" || n.unread).length;
  const pinnedSurfaces = state === "empty" ? [] : surfaces.filter((s) => !s.archived && s.pinned);

  useEffect(() => {
    let prefix = false;
    let timer: number | undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape" && beside) {
        e.preventDefault();
        openBeside(undefined);
        return;
      }
      const typing = e.target instanceof Element && !!e.target.closest("input, textarea, select, [contenteditable=true]");
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
        return;
      }
      const key = e.key.toLowerCase();
      if (prefix) {
        prefix = false;
        window.clearTimeout(timer);
        if (key === "n") { e.preventDefault(); go(root); }
        else if (key === "w") { e.preventDefault(); go(`${root}/niris`); }
        else if (key === "g") { e.preventDefault(); go(`${root}/glance`); }
        else if (key === "s") { e.preventDefault(); go(`${root}/settings`); }
        return;
      }
      if (key === "g") {
        prefix = true;
        timer = window.setTimeout(() => { prefix = false; }, 900);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.clearTimeout(timer);
    };
  }, [beside, openBeside, go]);

  const sections: SidebarSectionData[] = [
    {
      id: "niris-section",
      label: "Niris",
      collapsible: true,
      expanded: nirisOpen,
      onExpandedChange: setNirisOpen,
      onSelect: () => go(`${root}/niris`),
      items: [
        {
          id: `${root}/niris`,
          label: "All Niris",
          icon: <UsersRound />,
          badge: waitingNiris ? <Badge size="sm" tone="warning">{waitingNiris}</Badge> : undefined,
        },
        ...activeNiris.slice(0, 4).map((n) => {
          const meta = statusMeta(n.status);
          return {
            id: niriPath(n.id),
            label: n.name,
            media: <StateDot state={meta.dot} label={meta.label} />,
            badge: n.status === "waiting" ? <Badge size="sm" tone="warning">Asks</Badge> : n.unread ? <Badge size="sm" tone="info">New</Badge> : undefined,
          };
        }),
      ],
    },
    {
      id: "glance-section",
      label: "Glance",
      collapsible: true,
      expanded: glanceOpen,
      onExpandedChange: setGlanceOpen,
      onSelect: () => go(`${root}/glance`),
      items: [
        { id: `${root}/glance`, label: "All surfaces", icon: <LayoutDashboard /> },
        ...pinnedSurfaces.map((s) => ({
          id: surfacePath(s.id),
          label: s.title,
          icon: <Pin />,
        })),
      ],
    },
  ];

  const isNora = page === root || page === `${root}/`;
  const isNiris = page.startsWith(`${root}/niris`);
  const isGlance = page.startsWith(`${root}/glance`);
  const isSettings = page.startsWith(`${root}/settings`);

  const mobileItems: BottomBarItem[] = [
    { id: root, label: "Nora", icon: <MessageCircle />, active: isNora, onSelect: () => go(root) },
    { id: `${root}/niris`, label: "Niris", icon: <UsersRound />, badge: waitingNiris ? String(waitingNiris) : undefined, active: isNiris, onSelect: () => go(`${root}/niris`) },
    { id: `${root}/glance`, label: "Glance", icon: <LayoutDashboard />, active: isGlance, onSelect: () => go(`${root}/glance`) },
    { id: `${root}/settings`, label: "Settings", icon: <Settings />, active: isSettings, onSelect: () => go(`${root}/settings`) },
  ];

  const noraDot =
    effectiveNoraStatus === "working" ? (
      <StateDot state="working" label="Nora is working" />
    ) : effectiveNoraStatus === "waiting" ? (
      <StateDot state="input" label="Nora waits for your answer" />
    ) : undefined;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {offline ? (
        <Banner
          tone="warning"
          icon={<WifiOff />}
          actions={
            <Button size="xs" variant="outline" onClick={() => toast("Reconnecting in mock preview…", "info")}>
              Retry
            </Button>
          }
        >
          Connection lost. Changes wait here until Membrain reconnects.
        </Banner>
      ) : null}
      <SidebarShell
        contentScroll={contentScroll}
        sidebar={{
          title: "Membrain",
          logo: <Brain className="size-4" />,
          defaultWidth: 268,
          minWidth: 232,
          maxWidth: 340,
          resizable: true,
          items: [
            {
              id: root,
              label: "Nora",
              icon: <MessageCircle />,
              badge: noraDot,
            },
          ],
          sections,
          activeId: active,
          onSelect: (item) => {
            if (item.id === "shortcuts") setHelp(true);
            else go(item.id);
          },
          footerItems: [
            { id: `${root}/settings`, label: "Settings", icon: <Settings /> },
            { id: "shortcuts", label: "Shortcuts", icon: <Keyboard /> },
          ],
        }}
        way={way}
        actions={actions}
        bottomBar={hideMobileBar || aside ? undefined : { label: "Membrain", items: mobileItems }}
        aside={
          <Drawer
            open={!!aside}
            onOpenChange={(open) => !open && openBeside(undefined)}
            title={asideTitle}
            mode={large ? "push" : "overlay"}
            side="right"
            variant="flush"
            contained
            resizable
            size={460}
            minSize={340}
            maxSize={640}
            resizeLabel="Resize side panel"
          >
            <Stack fill grow>
              {aside}
            </Stack>
          </Drawer>
        }
      >
        {children}
      </SidebarShell>

      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent size="md" scroll="body">
          <DialogHeader>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>Jump across Nora, Niris, Glance, and Settings without lifting your hands.</DialogDescription>
          </DialogHeader>
          <Stack gap="lg">
            {SHORTCUTS.map((group) => (
              <Section key={group.group} level={3} title={group.group}>
                <Rows>
                  {group.keys.map(([keys, label]) => (
                    <Row
                      key={label}
                      title={label}
                      actions={
                        <Stack direction="row" gap="xs" align="center">
                          {keys.map((k) => (
                            <Kbd key={k}>{k}</Kbd>
                          ))}
                        </Stack>
                      }
                    />
                  ))}
                </Rows>
              </Section>
            ))}
          </Stack>
        </DialogContent>
      </Dialog>
    </div>
  );
}
