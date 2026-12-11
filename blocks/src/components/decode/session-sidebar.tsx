import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Archive, Check, ChevronRight, Loader2, MoreHorizontal, Minus, Pencil, Trash2 } from "lucide-react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui/dropdown-menu/dropdown-menu";
import { EmptyState } from "../ui/empty-state/empty-state";
import { IconButton } from "../ui/icon-button/icon-button";
import { Input } from "../ui/form/input";
import { SegmentedControl, type SegmentedOption } from "../ui/segmented-control/segmented-control";

export type SessionMarkerId = "ip" | "do" | "at" | "re" | "ho";
export type SessionRunStatus = "attention" | "waiting" | "running";

export interface SessionMarkerDef {
  id: SessionMarkerId;
  label: string;
  hint: string;
}

/** Marker order shown in the row menu. */
export const SESSION_MARKERS: SessionMarkerDef[] = [
  { id: "ip", label: "IP", hint: "In progress" },
  { id: "re", label: "RE", hint: "Review" },
  { id: "ho", label: "HO", hint: "Hold" },
  { id: "do", label: "DO", hint: "Done" },
  { id: "at", label: "AT", hint: "Attention" },
];

const pillVariants = cva("shrink-0 rounded px-1 py-px text-[9px] leading-tight font-semibold tracking-wide", {
  variants: {
    tone: {
      info: "bg-info/15 text-info",
      review: "bg-ion-deep/15 text-ion-deep",
      hold: "bg-ink-muted/15 text-ink-muted",
      success: "bg-success/15 text-success",
      warning: "bg-warning/15 text-warning",
    },
    withIcon: { true: "flex items-center gap-1", false: "" },
  },
  defaultVariants: { tone: "info", withIcon: false },
});
type PillTone = NonNullable<VariantProps<typeof pillVariants>["tone"]>;

const dotVariants = cva("size-2.5 shrink-0 rounded-full", {
  variants: { tone: { info: "bg-info", review: "bg-ion-deep", hold: "bg-ink-muted", success: "bg-success", warning: "bg-warning" } },
  defaultVariants: { tone: "info" },
});

const MARKER_TONE: Record<SessionMarkerId, PillTone> = { ip: "info", re: "review", ho: "hold", do: "success", at: "warning" };
const STATUS_DEF: Record<SessionRunStatus, { label: string; hint: string; tone: PillTone }> = {
  attention: { label: "Needs attention", hint: "The agent is waiting for your answer", tone: "warning" },
  waiting: { label: "Waiting", hint: "Finished — you haven't looked at it yet", tone: "review" },
  running: { label: "Running", hint: "The agent is working", tone: "info" },
};

/** Tiny colored 2-letter marker pill (IP / RE / HO / DO / AT). */
function SessionMarkerBadge({ marker }: { marker: SessionMarkerId }) {
  const def = SESSION_MARKERS.find((m) => m.id === marker);
  if (!def) return null;
  return (
    <span title={def.hint} className={pillVariants({ tone: MARKER_TONE[marker] })}>
      {def.label}
    </span>
  );
}

/** Run-status pill: needs attention > waiting > running. */
function SessionStatusBadge({ status }: { status: SessionRunStatus }) {
  const s = STATUS_DEF[status];
  return (
    <span title={s.hint} className={pillVariants({ tone: s.tone, withIcon: true })}>
      {status === "running" ? <Loader2 className="size-2.5 animate-spin" aria-hidden /> : <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {s.label}
    </span>
  );
}

export interface SessionRowData {
  id: string;
  title: string;
  status?: SessionRunStatus | null;
  marker?: SessionMarkerId | string | null;
  archived?: boolean;
}

export interface SessionRowProps {
  session: SessionRowData;
  active?: boolean;
  onOpen: () => void;
  onRename: (title: string) => void;
  /** null clears the marker. */
  onMark: (marker: SessionMarkerId | null) => void;
  onArchive: (archived: boolean) => void;
  onDelete: () => void;
}

const rowVariants = cva("group flex items-center gap-2 rounded-[8px] pr-1 pl-2.5 font-sans text-[13px] font-light transition-colors", {
  variants: { active: { true: "bg-stone text-ink", false: "text-ink-muted hover:bg-paper-grid hover:text-ink" } },
  defaultVariants: { active: false },
});

/** Sidebar session row: title, status/marker pills, hover menu (rename, marker, archive, delete). */
function SessionRow({ session: s, active, onOpen, onRename, onMark, onArchive, onDelete }: SessionRowProps) {
  const [editing, setEditing] = React.useState(false);
  const [title, setTitle] = React.useState(s.title);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const marker = SESSION_MARKERS.find((m) => m.id === s.marker) ?? null;

  const commit = () => {
    setEditing(false);
    const t = title.trim();
    if (t && t !== s.title) onRename(t);
    else setTitle(s.title);
  };

  if (editing) {
    return (
      <Input
        autoFocus
        size="sm"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            setTitle(s.title);
            setEditing(false);
          }
        }}
      />
    );
  }

  return (
    <div className={rowVariants({ active: !!active })}>
      <Button type="button" variant="ghost" size="compact" align="start" onClick={onOpen} title={s.title}>
        <span className="min-w-0 flex-1 truncate">{s.title}</span>
        {s.status ? <SessionStatusBadge status={s.status} /> : null}
        {marker ? <SessionMarkerBadge marker={marker.id} /> : null}
      </Button>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <IconButton label="Session options" size="sm" active={menuOpen}>
            <MoreHorizontal />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem
            onSelect={() => {
              setTitle(s.title);
              setEditing(true);
            }}
          >
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Marker</DropdownMenuLabel>
          {SESSION_MARKERS.map((m) => (
            <DropdownMenuItem key={m.id} onSelect={() => onMark(s.marker === m.id ? null : m.id)}>
              <span className={dotVariants({ tone: MARKER_TONE[m.id] })} />
              <span className="flex-1">
                {m.label} — {m.hint}
              </span>
              {s.marker === m.id ? <Check className="size-3 text-info" /> : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => onMark(null)}>
            <Minus /> <span className="flex-1">None</span>
            {!s.marker ? <Check className="size-3 text-info" /> : null}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onArchive(!s.archived)}>
            <Archive /> {s.archived ? "Unarchive" : "Archive"}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={onDelete}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export interface SessionGroupAction {
  label: string;
  title?: string;
  icon: React.ReactNode;
  onClick: () => void;
}

/** Collapsible small-caps section heading (directory / space) with hover-revealed actions. */
function SessionGroup({
  label,
  tooltip,
  collapsed,
  onToggle,
  actions,
  alwaysShowActions,
  children,
}: {
  label: string;
  tooltip?: string;
  collapsed?: boolean;
  onToggle?: () => void;
  actions?: SessionGroupAction[];
  /** Show actions without hover (touch / always-on). */
  alwaysShowActions?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col">
      <div className="group/header flex items-center pr-1">
        <Button type="button" variant="ghost" size="xs" align="start" aria-expanded={!collapsed} onClick={onToggle} title={tooltip ?? label}>
          <span className="min-w-0 truncate font-sans text-[11px] font-semibold tracking-wider text-ink-muted/50 uppercase">{label}</span>
          <ChevronRight className={cn("size-3 shrink-0 text-ink-muted/40", !collapsed && "rotate-90")} strokeWidth={2} />
        </Button>
        {actions?.length ? (
          <span className={cn("flex shrink-0 items-center transition-opacity focus-within:opacity-100 group-hover/header:opacity-100", alwaysShowActions ? "" : "opacity-0")}>
            {actions.map((a) => (
              <IconButton key={a.label} label={a.title ?? a.label} aria-label={a.label} size="sm" onClick={a.onClick}>
                {a.icon}
              </IconButton>
            ))}
          </span>
        ) : null}
      </div>
      {collapsed ? null : <div className="flex flex-col gap-0.5">{children}</div>}
    </div>
  );
}

/** Quiet one-line hint under a section ("no sessions yet"). */
function SidebarHint({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 py-1 text-[11px] text-ink-muted/60">{children}</p>;
}

/** Scrolling body of a sidebar tab (hidden scrollbar, grouped sections). */
function SidebarScroll({ hidden, children }: { hidden?: boolean; children: React.ReactNode }) {
  return <div className={cn("mt-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", hidden && "hidden")}>{children}</div>;
}

export interface SidebarEmptyProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

function SidebarEmpty({ icon, title, description, actionLabel, onAction }: SidebarEmptyProps) {
  return (
    <EmptyState
      icon={icon}
      title={title}
      description={description}
      action={
        actionLabel ? (
          <Button size="sm" variant="secondary" onClick={onAction}>
            {actionLabel}
          </Button>
        ) : undefined
      }
    />
  );
}

export interface AgentRowData {
  id: string;
  name: string;
  description?: string;
  /** Short trailing hint (e.g. directory name). */
  hint?: string;
  deletable?: boolean;
}

/** Agent group: small-caps type heading + rows with hover delete. */
function AgentGroup({ heading, agents, activeId, onOpen, onDelete, deleteLabel = "Delete agent" }: { deleteLabel?: string; heading: string; agents: AgentRowData[]; activeId?: string | null; onOpen: (id: string) => void; onDelete: (id: string) => void }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="px-2.5 pb-1 font-sans text-[11px] font-semibold tracking-wider text-ink-muted/50 uppercase">{heading}</span>
      {agents.map((a) => (
        <div key={a.id} className={cn(rowVariants({ active: activeId === a.id }), "pl-0")}>
          <Button type="button" variant="ghost" size="compact" align="start" onClick={() => onOpen(a.id)} title={a.description || a.name}>
            <span className="min-w-0 flex-1 truncate">{a.name}</span>
            {a.hint ? <span className="ml-2 max-w-[40%] shrink-0 truncate text-[11px] text-ink-muted/50">{a.hint}</span> : null}
          </Button>
          {a.deletable ? (
            <IconButton label={deleteLabel} aria-label={`Delete ${a.name}`} size="sm" variant="danger" onClick={() => onDelete(a.id)}>
              <Trash2 />
            </IconButton>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export interface SidebarFrameProps {
  title: string;
  /** Header icon buttons. */
  actions?: SessionGroupAction[];
  tabs: Array<SegmentedOption<string>>;
  tab: string;
  onTabChange: (tab: string) => void;
  /** Fixed-width inline panel (default) or slide-over sheet. */
  overlay?: boolean;
  width?: number;
  onClose?: () => void;
  footer?: React.ReactNode;
  /** Extra content rendered between tabs and the body (dialogs). */
  children: React.ReactNode;
}

/** Decode left sidebar chrome: title + header actions, icon tabs, scrolling body, footer nav. */
function SidebarFrame({ title, actions, tabs, tab, onTabChange, overlay, width = 256, onClose, footer, children }: SidebarFrameProps) {
  return (
    <>
      {overlay ? <div aria-hidden className="fixed inset-0 z-40 bg-black/50" onClick={onClose} /> : null}
      <div className={overlay ? "fixed inset-y-0 left-0 z-50 flex min-h-0 bg-paper shadow-xl" : "flex h-full min-h-0 shrink-0"} style={{ width: overlay ? "min(85vw, 320px)" : width }}>
        <div className="flex h-full min-h-0 w-full flex-col border-r border-outline/50 bg-card/50 p-3">
          <div className="flex shrink-0 items-center justify-between gap-2 px-1 pb-2">
            <span className="min-w-0 flex-1 truncate px-1.5 font-sans text-[13px] font-medium text-ink">{title}</span>
            {actions?.map((a) => (
              <IconButton key={a.label} label={a.label} onClick={a.onClick}>
                {a.icon}
              </IconButton>
            ))}
          </div>
          <div className="mb-2 flex shrink-0">
            <SegmentedControl options={tabs} value={tab} onChange={onTabChange} iconOnly aria-label="Sidebar" />
          </div>
          {children}
          {footer ? <div className="mt-auto flex shrink-0 flex-col gap-0.5 border-t border-outline/50 pt-3">{footer}</div> : null}
        </div>
      </div>
    </>
  );
}

export { SessionMarkerBadge, SessionStatusBadge, SessionRow, SessionGroup, SidebarHint, SidebarScroll, SidebarEmpty, AgentGroup, SidebarFrame };
