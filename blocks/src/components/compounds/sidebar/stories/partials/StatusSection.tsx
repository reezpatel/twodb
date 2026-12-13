import { AlertCircle, LoaderCircle, Shapes } from "lucide-react";
import { SidebarEmpty, SidebarHint, SidebarSection } from "../../index";
import { Button } from "../../../../design-elements/atoms/button/button";
import type { ShowcaseSectionProps } from "./types";

/** Shared loading, error and rich empty states used by Layer and resource lists. */
export function StatusSection({ query, noop }: ShowcaseSectionProps) {
  if (query) return null;
  return (
    <SidebarSection label="Loading, error, and empty states">
      <SidebarHint>
        <span className="inline-flex items-center gap-1.5">
          <LoaderCircle className="size-3.5 animate-spin" /> Loading resources…
        </span>
      </SidebarHint>
      <div role="alert" className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-destructive">
        <AlertCircle className="size-3.5" /> Could not load archived boards
      </div>
      <SidebarEmpty
        icon={<Shapes />}
        title="No diagrams yet"
        description="Create a board to map systems and ideas."
        action={
          <Button size="sm" onClick={noop}>
            New diagram
          </Button>
        }
      />
    </SidebarSection>
  );
}
