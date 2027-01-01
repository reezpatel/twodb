import type { ComponentProps } from "react";
import type { VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";
import type { sidebarRowVariants } from "./SidebarRow";

/** Icon action displayed in a sidebar header or section heading. */
export interface SidebarAction {
  id?: string;
  label: string;
  icon: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  /** A notification indicator, as used by chat and agent sidebars. */
  dot?: boolean;
}

export type SidebarItemVariant = NonNullable<VariantProps<typeof sidebarRowVariants>["variant"]>;
export type SidebarDropPosition = NonNullable<VariantProps<typeof sidebarRowVariants>["drop"]>;

/** Data-driven row model. Rendering custom rows is also supported through children. */
export interface SidebarItem {
  id: string;
  label: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  /** Rich media such as a chat avatar; takes precedence over icon. */
  media?: ReactNode;
  /** Content before the disclosure and icon, e.g. a favorite or connection marker. */
  leading?: ReactNode;
  /** Content after the label, e.g. Decode's run status and marker pills. */
  meta?: ReactNode;
  /** Compact count or short text at the trailing edge. */
  badge?: ReactNode;
  /** Richer trailing content such as storage usage or an unread pill. */
  trailing?: ReactNode;
  shortcut?: string;
  href?: string;
  active?: boolean;
  disabled?: boolean;
  variant?: SidebarItemVariant;
  depth?: number;
  children?: SidebarItem[];
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onSelect?: (item: SidebarItem) => void;
  onDoubleClick?: (item: SidebarItem) => void;
  /** Optional hover/focus actions, usually a DropdownMenu containing an IconButton trigger. */
  actions?: ReactNode;
  actionsPinned?: boolean;
  /** Enables the row's built-in inline rename editor. */
  onRename?: (label: string, item: SidebarItem) => void;
  /** Open the inline rename editor on mount. */
  autoEdit?: boolean;
  onEditEnd?: () => void;
  /** Adds Delete to the row's built-in menu (alongside Rename when `onRename` is set). */
  onDelete?: (item: SidebarItem) => void;
  renameLabel?: string;
  dropPosition?: SidebarDropPosition;
  /** Drag/drop and other integration props are forwarded to the row container. */
  rowProps?: Omit<ComponentProps<"div">, "children" | "onClick" | "onDoubleClick">;
}

export interface SidebarSectionData {
  id: string;
  label?: ReactNode;
  icon?: ReactNode;
  active?: boolean;
  href?: string;
  badge?: ReactNode;
  actions?: SidebarAction[];
  /** The actions can always be seen, not only under the pointer. */
  actionsPinned?: boolean;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Expand on primary selection instead of toggling it closed. */
  expandOnSelect?: boolean;
  onSelect?: (section: SidebarSectionData) => void;
  items?: SidebarItem[];
  children?: ReactNode;
  empty?: ReactNode;
  loading?: boolean;
  loadingContent?: ReactNode;
  error?: ReactNode;
}

export interface SidebarTab {
  value: string;
  label: ReactNode;
  icon?: ReactNode;
  title?: string;
  badge?: ReactNode;
}

export interface SidebarSearchConfig {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  disabled?: boolean;
}

/** State displayed by a section or by the sidebar body. */
export interface SidebarStatusProps {
  loading?: boolean;
  loadingContent?: ReactNode;
  error?: ReactNode;
  empty?: ReactNode;
}
