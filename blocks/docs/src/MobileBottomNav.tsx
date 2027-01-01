import { useState } from "react";
import { Button, MobileBottomNav, Stack, type MobileBottomNavItem } from "@twodb/blocks/atoms";
import { Bell, Compass, Home, Inbox, Plus, Search, Settings, User } from "lucide-react";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const defaultDestination = { title: "Home", summary: "Recent activity, pinned items, and quick updates." };
const destinationCopy: Record<string, { title: string; summary: string }> = {
  home: defaultDestination,
  inbox: { title: "Inbox", summary: "4 unread threads waiting for a reply." },
  search: { title: "Search", summary: "Find conversations, files, and teammates." },
  profile: { title: "Profile", summary: "Preferences, status, and account security." },
  explore: { title: "Explore", summary: "Browse spaces and shared collections." },
  alerts: { title: "Alerts", summary: "Mentions, assignments, and reminders." },
  settings: { title: "Settings", summary: "Workspace configuration and notifications." },
};

export function MobileBottomNavExample() {
  const [docked, setDocked] = useState("home");
  const [floating, setFloating] = useState("home");
  const [size, setSize] = useState<"sm" | "md">("md");
  const [actionDocked, setActionDocked] = useState("home");
  const [actionFloating, setActionFloating] = useState("home");
  const [lastAction, setLastAction] = useState("None yet");

  const dockedItems: MobileBottomNavItem[] = [
    { id: "home", label: "Home", icon: <Home /> },
    { id: "inbox", label: "Inbox", icon: <Inbox />, badge: 4, badgeLabel: "4 unread messages" },
    { id: "search", label: "Search", icon: <Search /> },
    { id: "profile", label: "Profile", icon: <User />, badge: true, badgeTone: "success", badgeLabel: "profile update" },
  ];

  const floatingItems: MobileBottomNavItem[] = [
    { id: "home", label: "Home", icon: <Home /> },
    { id: "explore", label: "Explore", icon: <Compass /> },
    { id: "inbox", label: "Inbox", icon: <Inbox />, badge: 12 },
    { id: "profile", label: "Profile", icon: <User /> },
  ];

  const actionItems = (source: string): MobileBottomNavItem[] => [
    { id: "home", label: "Home", icon: <Home /> },
    { id: "inbox", label: "Inbox", icon: <Inbox />, badge: 128, badgeTone: "warning" },
    {
      id: "create",
      label: "Create",
      icon: <Plus />,
      action: true,
      prominent: true,
      onSelect: () => setLastAction(`Create (${source})`),
    },
    { id: "alerts", label: "Alerts", icon: <Bell />, badge: true, badgeTone: "success" },
    { id: "settings", label: "Settings", icon: <Settings />, disabled: true },
  ];

  const activeDocked = destinationCopy[docked] ?? defaultDestination;
  const activeFloating = destinationCopy[floating] ?? defaultDestination;

  return (
    <AtomShowcase
      title="Mobile bottom nav"
      description="Compact, icon-only bottom navigation for phones with a gliding active indicator. Designed for low vertical height and crisp touch ergonomics."
    >
      <AtomSection
        id="mobile-bottom-nav-variants"
        title="Docked and floating"
        description="Switch sizes to compare the 44px default height (md) and 40px ultra-compact bar (sm). Click icons to see the gliding indicator."
      >
        <Stack direction="row" gap="xs" wrap className="border-b border-outline px-4 py-3">
          {(["md", "sm"] as const).map((option) => (
            <Button key={option} size="sm" variant={size === option ? "selected" : "ghost"} onClick={() => setSize(option)}>
              size=&quot;{option}&quot; ({option === "md" ? "44px" : "40px"})
            </Button>
          ))}
        </Stack>
        <div className="grid gap-6 bg-stone p-4 sm:p-6 lg:grid-cols-2">
          <div className="mx-auto flex h-64 w-full max-w-sm flex-col overflow-hidden rounded-lg border border-outline bg-paper shadow-sm">
            <div className="flex items-center justify-between border-b border-outline px-4 py-2.5">
              <span className="typ-body-bold">{activeDocked.title}</span>
              <span className="typ-micro">docked</span>
            </div>
            <div className="flex-1 p-4">
              <p className="typ-body-muted">{activeDocked.summary}</p>
            </div>
            <MobileBottomNav
              label="Docked mobile navigation"
              variant="docked"
              size={size}
              items={dockedItems}
              value={docked}
              onValueChange={setDocked}
            />
          </div>

          <div className="relative mx-auto flex h-64 w-full max-w-sm flex-col overflow-hidden rounded-lg border border-outline bg-paper shadow-sm">
            <div className="flex items-center justify-between border-b border-outline px-4 py-2.5">
              <span className="typ-body-bold">{activeFloating.title}</span>
              <span className="typ-micro">floating</span>
            </div>
            <div className="flex-1 p-4 pb-16">
              <p className="typ-body-muted">{activeFloating.summary}</p>
            </div>
            <MobileBottomNav
              label="Floating mobile navigation"
              variant="floating"
              size={size}
              placement="container"
              items={floatingItems}
              value={floating}
              onValueChange={setFloating}
            />
          </div>
        </div>
      </AtomSection>

      <AtomSection
        id="mobile-bottom-nav-actions"
        title="Prominent center action, badges, and disabled state"
        description="Mark a one-off action with action=true and prominent=true so it stays circular and never replaces the active destination."
      >
        <div className="grid items-center gap-6 bg-stone p-4 sm:p-6 lg:grid-cols-2">
          <div className="mx-auto w-full max-w-sm overflow-hidden rounded-lg border border-outline bg-paper shadow-sm">
            <MobileBottomNav
              label="Docked navigation with action"
              variant="docked"
              size={size}
              items={actionItems("docked")}
              value={actionDocked}
              onValueChange={setActionDocked}
            />
          </div>
          <div className="flex justify-center">
            <MobileBottomNav
              label="Floating navigation with action"
              variant="floating"
              size={size}
              items={actionItems("floating")}
              value={actionFloating}
              onValueChange={setActionFloating}
            />
          </div>
        </div>
        <p className="typ-caption border-t border-outline px-4 py-3">
          Docked: {actionDocked} · Floating: {actionFloating} · Last action: {lastAction}
        </p>
      </AtomSection>

      <AtomUsage
        label="MobileBottomNav"
        code={`<MobileBottomNav\n  label="Primary navigation"\n  value={tab}\n  onValueChange={setTab}\n  items={[\n    { id: "home", label: "Home", icon: <Home /> },\n    { id: "inbox", label: "Inbox", icon: <Inbox />, badge: 4 },\n    { id: "create", label: "Create", icon: <Plus />, action: true, prominent: true, onSelect: openComposer },\n    { id: "profile", label: "Profile", icon: <User />, badge: true, badgeTone: "info" },\n  ]}\n/>\n\n// Compact floating pill dock pinned to the viewport:\n<MobileBottomNav\n  label="Primary navigation"\n  variant="floating"\n  size="sm"\n  placement="viewport"\n  value={tab}\n  onValueChange={setTab}\n  items={items}\n/>`}
      />
    </AtomShowcase>
  );
}
