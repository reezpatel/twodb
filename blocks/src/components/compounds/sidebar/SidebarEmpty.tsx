import { EmptyState, type EmptyStateProps } from "../../ui/empty-state/empty-state";

/** Consistent sidebar-sized empty state; accepts a custom action for creation flows. */
function SidebarEmpty({ size = "sm", ...props }: EmptyStateProps) {
  return <EmptyState data-slot="business-sidebar-empty" size={size} {...props} />;
}

export { SidebarEmpty };
