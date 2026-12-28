import { Archive, Ellipsis, Folder, FolderOpen, Plus, Settings, Settings2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, IconButton, SidebarShell, Stack, Text, useLargeViewport, useTouch, type BreadcrumbItem, type SidebarItem } from "../../src";
import { open } from "../particle";
import { Toasts } from "../parts/toasts";
import { FolderDialog, FolderMenu, type FolderAsk } from "./folder-menu";
import { folders, sessions } from "./mock";
import { SessionDialog, SessionMenu } from "./session-menu";
import { isGone, markerOf } from "./show";
import { byTag, TagBadge, useTags } from "./tags";
import type { Folder as Place, Session } from "./types";

/** One for each directory. The same name on another machine is another one. The one used last comes first. */
function directories(all: Session[]) {
  const by = new Map<string, Session[]>();
  for (const s of [...all].sort((a, b) => b.used - a.used)) {
    const key = `${s.worker}/${s.folder}`;
    by.set(key, [...(by.get(key) ?? []), s]);
  }
  return [...by];
}

export interface ShellProps {
  /** The path of the entry in the menu. */
  active: string;
  way: BreadcrumbItem[];
  actions?: ReactNode;
  /** Nothing was started yet. */
  empty?: boolean;
  children: ReactNode;
}
/** Decode as an app of its own, with its own menu. The hub is around it and has the choice of the workspace. */
export function Shell({ active, way, actions, empty = false, children }: ShellProps) {
  const listed = empty ? [] : sessions.filter((s) => !s.parent && !s.archived && s.status !== "new");
  const large = useLargeViewport();
  /** A new one is closed on a small screen, so the menu does not stay in front of the page. */
  const [shell, setShell] = useState(0);
  const tags = useTags();
  const [closed, setClosed] = useState<string[]>([]);
  const toggle = (id: string) => setClosed(closed.includes(id) ? closed.filter((c) => c !== id) : [...closed, id]);
  /** The session or folder whose menu is open, and the one with a dialog. */
  const [menu, setMenu] = useState<string>();
  const [folder, setFolder] = useState<{ of: Place; dialog: FolderAsk }>();
  const touch = useTouch();
  const start = (of?: Place) => {
    open(of ? `/decode?item=${of.id}` : "/decode");
    if (!large) setShell((n) => n + 1);
  };
  const [asked, setAsked] = useState<{ of: Session; dialog: "rename" | "delete" }>();
  const items = directories(listed).map(([id, all]): SidebarItem => {
    const isOpen = !closed.includes(id);
    const of = folders.find((f) => f.worker === all[0]!.worker && f.name === all[0]!.folder);
    const gone = isGone(all[0]!);
    // Nothing that waits is hidden in a closed one.
    const marker = isOpen ? undefined : (markerOf(...all) ?? undefined);
    return {
      id,
      label: all[0]!.folder,
      icon: isOpen ? <FolderOpen /> : <Folder />,
      meta: gone ? <Text as="span" variant="caption">Not reachable</Text> : undefined,
      // Under the pointer, the buttons take the place of the marker. Without one, both are always there.
      badge: touch ? undefined : marker,
      trailing: touch ? marker : undefined,
      actionsPinned: touch || menu === id,
      actions: of ? (
        <>
          <IconButton label={`Configure ${of.name}`} size="sm" onClick={() => setFolder({ of, dialog: "configure" })}>
            <Settings2 />
          </IconButton>
          <IconButton label={`New session in ${of.name}`} size="sm" disabled={gone} onClick={() => start(of)}>
            <Plus />
          </IconButton>
          <DropdownMenu open={menu === id} onOpenChange={(on) => setMenu(on ? id : undefined)}>
            <DropdownMenuTrigger asChild>
              <IconButton label={`Menu of ${of.name}`} size="sm">
                <Ellipsis />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <FolderMenu onDialog={(dialog) => setFolder({ of, dialog })} />
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : undefined,
      expanded: isOpen,
      onExpandedChange: () => toggle(id),
      children: [...all].sort(byTag(tags)).map((s) => {
        const marker = markerOf(s);
        const tag = tags[s.id];
        return {
          id: `/decode/s/${s.id}`,
          label: s.title,
          media: tag ? <TagBadge tag={tag} /> : undefined,
          // Under the pointer, the menu takes the place of it.
          badge: marker || s.queue?.length ? (
            <Stack direction="row" gap="xs" align="center" justify="end">
              {s.queue?.length}
              {marker}
            </Stack>
          ) : undefined,
          // It stays while its menu is open, also if the pointer is in the menu.
          actionsPinned: menu === s.id,
          actions: (
            <DropdownMenu open={menu === s.id} onOpenChange={(on) => setMenu(on ? s.id : undefined)}>
              <DropdownMenuTrigger asChild>
                <IconButton label={`Menu of ${s.title}`} size="sm">
                  <Ellipsis />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <SessionMenu of={s} onDialog={(dialog) => setAsked({ of: s, dialog })} />
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        };
      }),
    };
  });
  return (
    <Toasts>
      <SidebarShell
        key={shell}
        sidebar={{
          title: "Decode",
          defaultWidth: 280,
          actions: [{ label: "New session", icon: <Plus />, onClick: () => start() }],
          items,
          empty: "No sessions yet",
          footerItems: [
            { id: "/decode/archive", label: "Archive", icon: <Archive /> },
            { id: "/decode/settings", label: "Settings", icon: <Settings /> },
          ],
          activeId: active,
          onSelect: (item) => (item.children ? toggle(item.id) : open(item.id)),
        }}
        way={[{ label: "Decode", href: "#/decode" }, ...way]}
        actions={actions}
      >
        {children}
      </SidebarShell>
      {folder ? <FolderDialog {...folder} onClose={() => setFolder(undefined)} /> : null}
      {asked ? <SessionDialog {...asked} onClose={() => setAsked(undefined)} /> : null}
    </Toasts>
  );
}
