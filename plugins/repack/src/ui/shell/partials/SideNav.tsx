import { NavSidebar, useLargeViewport, type NavGroupData } from "@twodb/blocks";
import type { ComponentProps } from "react";
import { Layers } from "lucide-react";
import { CATEGORIES } from "../../lib/catalog";
import { navigate } from "../../lib/router";
import { NAV } from "../nav";

const CAT = "cat:";

/** Category icons tinted with the category color (built once so they don't remount). */
const CATEGORY_ITEMS = [
  { id: CAT + "all", title: "All", icon: Layers },
  ...CATEGORIES.map((c) => ({
    id: CAT + c.id,
    title: c.short,
    icon: (props: ComponentProps<typeof c.icon>) => <c.icon {...props} style={{ color: c.color }} />,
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
  const groups: NavGroupData[] = [
    { items: NAV.filter((n) => n.id !== "items").map((n) => ({ id: n.id || "home", title: n.label, icon: n.icon })) },
    { heading: "Categories", items: CATEGORY_ITEMS },
  ];
  const activeId = activeCategory ? CAT + activeCategory : section === "items" ? CAT + "all" : section || "home";

  return (
    <NavSidebar
      variant="responsive"
      open={open}
      onOpenChange={onOpenChange}
      resizable={false}
      defaultWidth={240}
      groups={groups}
      activeId={activeId}
      onSelect={(id) => {
        // floating sheet below lg: close it once something is picked
        if (!large) onOpenChange(false);
        if (id === CAT + "all") return navigate("/items");
        if (id.startsWith(CAT)) return navigate(`/items?category=${id.slice(CAT.length)}`);
        navigate(NAV.find((n) => (n.id || "home") === id)?.to ?? "/");
      }}
    />
  );
}
