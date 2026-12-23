import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Bookmark, Grid2X2, Plus, Settings } from "lucide-react";
import { Badge } from "../../atoms/badge/badge";
import { StorySection } from "../../story-section";
import { PinGrid, type PinCardData } from "../../../inkeep/pin-card";
import { MobileAppFab, MobileAppFrame, MobileAppShell, type MobileAppNavItem } from "./shell";

const image = (color: string, label: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="620"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" fill="white" font-family="sans-serif" font-size="34" text-anchor="middle">${label}</text></svg>`)}`;
const pins: PinCardData[] = [
  {
    id: "one",
    title: "Designing for focus",
    description: "A field guide to quieter interfaces.",
    tags: ["design"],
    assets: [{ id: "one-image", kind: "image", src: image("#52525b", "Focus"), alt: "Design reference" }],
    hostLabel: "example.com",
  },
  { id: "two", title: "Reading list", description: "Essays to revisit this weekend.", tags: ["reading"], assets: [], hostLabel: "example.com" },
  {
    id: "three",
    title: "Mobile references",
    tags: ["mobile", "ui"],
    assets: [{ id: "three-image", kind: "image", src: image("#71717a", "Mobile"), alt: "Mobile reference" }],
    hostLabel: "example.com",
  },
];
const navItems: MobileAppNavItem[] = [
  { id: "boards", label: "Boards", icon: <Grid2X2 /> },
  { id: "bookmarks", label: "Bookmarks", icon: <Bookmark />, badge: <Badge size="sm">12</Badge> },
  { id: "settings", label: "Settings", icon: <Settings /> },
];

const meta = {
  title: "Design Elements/Compounds/Mobile App",
  component: MobileAppShell,
  parameters: { layout: "padded" },
  args: { title: "Boards", navItems, activeNavId: "boards", onNavigate: () => {}, loading: false, toasts: [] },
  argTypes: {
    children: { control: false },
    navItems: { control: false },
    overlay: { control: false },
    signedOut: { control: false },
    headerAction: { control: false },
  },
} satisfies Meta<typeof MobileAppShell>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Generic shell and a loaded Inkeep example in one story. */
export const Shell: Story = {
  name: "Shell",
  render: function Render() {
    const [active, setActive] = useState("boards");
    return (
      <div className="grid gap-10 bg-paper-grid p-12">
        <StorySection title="Loaded · Inkeep" note="The generic shell composed with Inkeep navigation, content, actions and local feedback." code={false}>
          <MobileAppFrame>
            <MobileAppShell
              title={active === "boards" ? "Boards" : active === "bookmarks" ? "Bookmarks" : "Settings"}
              subtitle="Personal workspace"
              navItems={navItems}
              activeNavId={active}
              onNavigate={setActive}
              headerAction={
                <MobileAppFab label="Create new board">
                  <Plus />
                </MobileAppFab>
              }
              toasts={[{ id: "saved", message: "Pinned to Interface references", tone: "success", action: { label: "Open", onSelect: () => {} } }]}
              onDismissToast={() => {}}
            >
              {active === "boards" ? (
                <div className="p-4 pb-24">
                  <PinGrid pins={pins} emptyTitle="Nothing pinned" onOpen={() => {}} onEdit={() => {}} onDelete={() => {}} />
                </div>
              ) : null}
              {active === "bookmarks" ? <div className="p-6 text-sm text-ink-muted">Your synced bookmarks appear here.</div> : null}
              {active === "settings" ? <div className="p-6 text-sm text-ink-muted">Workspace and capture preferences appear here.</div> : null}
            </MobileAppShell>
          </MobileAppFrame>
        </StorySection>
      </div>
    );
  },
};
