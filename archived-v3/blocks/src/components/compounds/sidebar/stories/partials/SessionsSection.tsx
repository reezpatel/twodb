import { Bot, MessageCircle, MoreHorizontal, Plus } from "lucide-react";
import { SidebarSection, type SidebarItem } from "../../index";
import { SessionMarkerBadge, SessionStatusBadge, type SessionRunStatus, type SessionMarkerId } from "../../../../decode/session-badges";
import type { ShowcaseNames, ShowcaseNameSetter, ShowcaseSectionProps } from "./types";

interface SessionsSectionProps extends ShowcaseSectionProps {
  tab: string;
  names: ShowcaseNames;
  setNames: ShowcaseNameSetter;
}

/** Decode / Layer-style icon tabs, grouped sessions, status metadata and actions. */
export function SessionsSection({ activeId, onSelect, query, noop, tab, names, setNames }: SessionsSectionProps) {
  const session = (id: string, label: string, status: SessionRunStatus, marker: SessionMarkerId): SidebarItem => ({
    id,
    label,
    variant: "status",
    leading: (
      <span className="ps-2.5">
        <SessionStatusBadge status={status} />
      </span>
    ),
    meta: <SessionMarkerBadge marker={marker} />,
    onRename: id === "auth" ? (next) => setNames((current) => ({ ...current, auth: next })) : undefined,
  });
  const sessions = [
    session("auth", names.auth, "running", "ip"),
    session("flaky", "Fix flaky integration test", "attention", "at"),
    session("sidebar", "Consolidate plugin sidebars", "waiting", "re"),
  ].filter((item) => String(item.label).toLowerCase().includes(query));
  if (tab === "agents") {
    return (
      <SidebarSection
        label="Custom agents"
        items={
          query && !"reviewer".includes(query)
            ? []
            : [{ id: "reviewer", label: "Reviewer", icon: <Bot />, trailing: <span className="text-[11px] text-ink-muted/60">twodb</span> }]
        }
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching agents"
      />
    );
  }
  if (tab === "chat") {
    return (
      <SidebarSection
        label="General"
        actions={[{ label: "New chat", icon: <Plus />, onClick: noop }]}
        items={query && !"welcome".includes(query) ? [] : [{ id: "welcome", label: "Welcome", icon: <MessageCircle /> }]}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching chats"
      />
    );
  }
  return (
    <>
      <SidebarSection
        label="twodb sessions"
        collapsible
        actions={[
          { label: "New session", icon: <Plus />, onClick: noop },
          { label: "Directory options", icon: <MoreHorizontal />, onClick: noop },
        ]}
        items={sessions}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching sessions"
      />
      <SidebarSection
        label="console sessions"
        collapsible
        items={query && !"prepare release".includes(query) ? [] : [session("release", "Prepare release", "waiting", "do")]}
        activeId={activeId}
        onSelectItem={onSelect}
        empty="No matching sessions"
      />
    </>
  );
}
