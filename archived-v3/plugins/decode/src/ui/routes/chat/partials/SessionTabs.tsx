import { ChevronDown, MessageSquare, Braces, Terminal, GitBranch, FileDiff, ScanSearch, type LucideIcon } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, IconButton, useLargeViewport } from "@twodb/blocks";

export type SessionTabId = "chat" | "editor" | "terminal" | "changes" | "checkpoints" | "inspector";

export const SESSION_TABS: Array<{ id: SessionTabId; label: string; icon: LucideIcon }> = [
  { id: "chat", label: "Chat", icon: MessageSquare },
  { id: "editor", label: "Editor", icon: Braces },
  { id: "terminal", label: "Terminal", icon: Terminal },
  { id: "changes", label: "Changes", icon: FileDiff },
  { id: "checkpoints", label: "Checkpoints", icon: GitBranch },
  { id: "inspector", label: "Inspector", icon: ScanSearch },
];

/** Tab strip (icon buttons) on lg+; on mobile one button showing the active tab that opens the list. */
export function SessionTabs(props: { active: SessionTabId; onChange: (id: SessionTabId) => void }) {
  const isLarge = useLargeViewport();
  if (!isLarge) {
    const current = SESSION_TABS.find((t) => t.id === props.active) ?? SESSION_TABS[0];
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="soft" size="compact" data-slot="session-tabs-menu" aria-label={`View: ${current.label}`}>
            <current.icon />
            {current.label}
            <ChevronDown className="size-3.5 text-ink-muted" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {SESSION_TABS.map((tab) => (
            <DropdownMenuItem key={tab.id} onSelect={() => props.onChange(tab.id)}>
              <tab.icon className="size-4" /> {tab.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  return (
    <div data-slot="session-tabs" className="flex items-center gap-0.5">
      {SESSION_TABS.map((tab) => {
        const active = props.active === tab.id;
        return (
          <IconButton key={tab.id} label={tab.label} active={active} aria-pressed={active} onClick={() => props.onChange(tab.id)}>
            <tab.icon />
          </IconButton>
        );
      })}
    </div>
  );
}
