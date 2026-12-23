import { LayoutDashboard } from "lucide-react";
import { EmptyState, Stack } from "@twodb/blocks";

/** Widgets tab: placeholder — widgets for Zia's workspace will live here. */
export function WidgetsView() {
  return (
    <Stack fill>
      <EmptyState
        size="fill"
        icon={<LayoutDashboard />}
        title="Widgets"
        description="Widgets for this workspace will show up here."
      />
    </Stack>
  );
}
