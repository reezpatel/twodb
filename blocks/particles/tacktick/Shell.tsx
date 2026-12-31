import { Archive, ArchiveRestore, ArrowUp, Bell, CalendarDays, ChevronDown, CircleDot, CloudOff, Copy, Ellipsis, Folder, Keyboard, Link, ListChecks, Plus, Repeat2, Search, Settings, Sun, Sunrise, Trash2, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Chip, ColorDot, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Fab, IconButton, SidebarShell, Spacer } from "../../src";
import { open } from "../particle";
import { useToast } from "../parts/toasts";
import { Toasts } from "../parts/toasts";
import { boards, lists } from "./mock";
import type { ScreenProps, Ticket } from "./types";

export const root = "/tacktick";
const icons: Record<string, ReactNode> = { today: <Sun />, tomorrow: <Sunrise />, week: <CalendarDays />, month: <CalendarDays />, open: <CircleDot /> };

export function titleOf(page: string) {
  if (page.includes("/tickets/")) return "Ticket";
  if (page.startsWith(`${root}/boards/`)) return boards.find((b) => page.split("/")[3] === b.id)?.name ?? "Unknown board";
  if (page.startsWith(`${root}/habits`)) return "Habits";
  const part = page.split("/")[2] ?? "today";
  return { calendar: "Calendar", notices: "Notices", settings: "Settings", search: "Search", today: "Today", tomorrow: "Tomorrow", week: "This week", month: "This month", open: "All open" }[part] ?? "Tacktick";
}

export function Shell({ page, offline, children, ticket, aside }: { page: string; offline: boolean; children: ReactNode; ticket?: Ticket; aside?: ReactNode }) {
  const toast = useToast();
  const add = () => open(`${page}${page.includes("?") ? "&" : "?"}dialog=quick-add`);
  const main = [
    { id: `${root}/calendar`, label: "Calendar", icon: <CalendarDays /> },
    { id: `${root}/habits`, label: "Habits", icon: <Repeat2 /> },
    { id: `${root}/notices`, label: "Notices", icon: <Bell />, badge: "2" },
  ];
  const boardId = page.split("/")[3];
  const ticketBoard = ticket && boards.find((board) => board.id === ticket.board);
  const ticketId = ticketBoard && `${ticketBoard.prefix}-${ticket.number}`;
  const ticketMenu = ticket && ticketId ? <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Copy ticket information" size="sm"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => { void navigator.clipboard?.writeText(location.href); toast("Ticket URL copied."); }}><Link />Copy URL</DropdownMenuItem><DropdownMenuItem onSelect={() => { void navigator.clipboard?.writeText(ticketId); toast(`${ticketId} copied.`); }}><Copy />Copy ID</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : null;
  const active = page.startsWith(`${root}/boards/`) ? `${root}/boards/${boardId}/list` : page.startsWith(`${root}/habits/`) ? `${root}/habits` : page;
  return <Toasts><SidebarShell
    sidebar={{
      title: "Tacktick", defaultWidth: 248,
      actions: [{ label: "New ticket", icon: <Plus />, onClick: add }],
      items: main,
      sections: [
        { id: "lists", label: "Smart lists", items: lists.map((item) => ({ id: `${root}/${item.id}`, label: item.name, icon: icons[item.id], badge: item.count })) },
        { id: "boards", label: "Boards", items: [...boards.filter((b) => !b.archived).map((b) => ({ id: `${root}/boards/${b.id}/list`, label: b.name, icon: <ColorDot color={b.color} />, badge: b.id === "product" ? 9 : b.id === "home" ? 3 : 2 })), { id: `${root}/boards/product/settings/general`, label: "Board settings", icon: <Settings /> }] },
      ],
      footerItems: [
        { id: `${root}/search`, label: "Search", icon: <Search /> },
        { id: `${root}/settings`, label: "Settings", icon: <Settings /> },
        { id: `${root}?dialog=shortcuts`, label: "Keyboard shortcuts", icon: <Keyboard /> },
      ],
      activeId: active, onSelect: (item) => open(item.id),
    }}
    way={ticket && ticketBoard && ticketId ? [{ label: "Tacktick", href: `#${root}/today` }, { label: ticketBoard.name, href: `#${root}/boards/${ticket.board}/list` }, { label: ticketId }, { label: ticket.title, actions: ticketMenu }] : [{ label: "Tacktick", href: `#${root}/today` }, ...(page.startsWith(`${root}/boards/`) ? [{ label: "Boards" }, { label: titleOf(page) }] : [{ label: titleOf(page) }])]}
    aside={aside}
    actions={ticket ? null : <>{offline ? <Chip readOnly dot size="sm" tone="warning" icon={<CloudOff />}>Offline</Chip> : <Chip readOnly dot size="sm" tone="success">Synced</Chip>}<IconButton label="Search all tickets" onClick={() => open(`${root}/search`)}><Search /></IconButton><IconButton label="New ticket" onClick={add}><Plus /></IconButton></>}
  >{children}</SidebarShell></Toasts>;
}

interface SelectionProps extends Pick<ScreenProps, "selected" | "setQuery" | "openDialog" | "toast"> { all: string[] }
export function SelectionBar({ selected, all, setQuery, openDialog, toast }: SelectionProps) {
  return <>
    <IconButton label="End selecting" onClick={() => setQuery({ select: null })}><X /></IconButton>
    <span className="typ-caption whitespace-nowrap" aria-live="polite">{selected.length} selected</span>
    <Button variant="quiet" size="compact" onClick={() => setQuery({ select: selected.length === all.length ? (all[0] ?? "") : all.join(",") })}>{selected.length === all.length ? "None" : "All"}</Button>
    <SelectAction label="Priority" options={["Urgent", "High", "Medium", "Low"]} onSelect={() => toast("Priority changed in this preview.")} />
    <SelectAction label="Assignee" options={["Asha Rao", "Dev Mehta", "Mira Sen", "Nobody"]} onSelect={() => toast("Assignee changed in this preview.")} />
    <SelectAction label="Due" options={["Today", "Tomorrow", "Next week", "No due day"]} onSelect={() => toast("Due day changed in this preview.")} />
    <Spacer />
    <IconButton label="Archive selected tickets" onClick={() => toast("Tickets archived in this preview.")}><Archive /></IconButton>
    <IconButton label="Move selected tickets" onClick={() => openDialog("move")}><Folder /></IconButton>
    <IconButton label="Delete selected tickets" onClick={() => openDialog("delete")}><Trash2 /></IconButton>
  </>;
}

export function SelectAction({ label, options, onSelect }: { label: string; options: string[]; onSelect: () => void }) {
  return <DropdownMenu><DropdownMenuTrigger asChild><Button variant="quiet" size="compact">{label}<ChevronDown /></Button></DropdownMenuTrigger><DropdownMenuContent>{options.map((option) => <DropdownMenuItem key={option} onSelect={onSelect}>{option}</DropdownMenuItem>)}</DropdownMenuContent></DropdownMenu>;
}

export function TicketMenu({ onArchive, onDelete, onMove }: { onArchive: () => void; onDelete: () => void; onMove: () => void }) {
  return <DropdownMenu><DropdownMenuTrigger asChild><IconButton label="Ticket actions"><Ellipsis /></IconButton></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={onArchive}><Archive />Archive</DropdownMenuItem><DropdownMenuItem onSelect={onMove}><Folder />Move to another board</DropdownMenuItem><DropdownMenuItem onSelect={onArchive}><ArchiveRestore />Restore archived ticket</DropdownMenuItem><DropdownMenuItem variant="destructive" onSelect={onDelete}><Trash2 />Delete ticket</DropdownMenuItem></DropdownMenuContent></DropdownMenu>;
}

export function AddButton({ onClick }: { onClick: () => void }) {
  return <Fab label="New ticket" icon={<Plus />} placement="container" onClick={onClick} />;
}

export const TinyAdd = () => <Plus />;
export const TinyList = () => <ListChecks />;
export const TinyArrowUp = () => <ArrowUp />;
