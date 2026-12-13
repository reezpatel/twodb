import { Sidebar, useLargeViewport, type SidebarItem, type SidebarSectionData } from "@twodb/blocks";
import { Layers } from "lucide-react";
import { CATEGORIES } from "../../lib/catalog";
import { navigate } from "../../lib/router";
import { NAV } from "../nav";

const CAT = "cat:";

/** Category icons tinted with the category color (built once so they don't remount). */
const CATEGORY_ITEMS: SidebarItem[] = [
  { id: CAT + "all", label: "All", icon: <Layers /> },
  ...CATEGORIES.map((c) => ({
    id: CAT + c.id,
    label: c.short,
    icon: <c.icon style={{ color: c.color }} />,
  })),
];

export function SideNav({
  section,
  activeCategory,
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  section: string;
  activeCategory: string | null;
}) {
  const large = useLargeViewport();
  const sections: SidebarSectionData[] = [
    { id: "navigation", items: NAV.filter((n) => n.id !== "items").map((n) => ({ id: n.id || "home", label: n.label, icon: <n.icon /> })) },
    { id: "categories", label: "Categories", items: CATEGORY_ITEMS },
  ];
  const activeId = activeCategory ? CAT + activeCategory : section === "items" ? CAT + "all" : section || "home";

  return (
    <Sidebar
      title="Repack"
      variant="responsive"
      open={open}
      onOpenChange={onOpenChange}
      resizable={false}
      defaultWidth={240}
      sections={sections}
      activeId={activeId}
      onSelect={(item) => {
        // floating sheet below lg: close it once something is picked
        if (!large) onOpenChange(false);
        if (item.id === CAT + "all") return navigate("/items");
        if (item.id.startsWith(CAT)) return navigate(`/items?category=${item.id.slice(CAT.length)}`);
        navigate(NAV.find((n) => (n.id || "home") === item.id)?.to ?? "/");
      }}
    />
  );
}
