import type { Dispatch, SetStateAction } from "react";
import type { SidebarItem } from "../../index";

export interface ShowcaseSectionProps {
  activeId: string;
  onSelect: (item: SidebarItem) => void;
  query: string;
  noop: () => void;
}

export type ShowcaseNames = Record<"roadmap" | "launch" | "auth" | "editable", string>;
export type ShowcaseNameSetter = Dispatch<SetStateAction<ShowcaseNames>>;
