import { LayoutGrid, List, Loader2, Search } from "lucide-react";
import { Input } from "../design-elements/atoms/input/input";
import { SegmentedControl } from "../ui/segmented-control/segmented-control";

export type DriveViewMode = "list" | "grid";

export interface DriveToolbarProps {
  typeOptions: { value: string; label: string }[];
  type: string;
  onTypeChange: (type: string) => void;
  query: string;
  onQueryChange: (q: string) => void;
  searching?: boolean;
  viewMode: DriveViewMode;
  onViewModeChange: (mode: DriveViewMode) => void;
}

/** Type filter tabs, search box and list/grid switch. */
function DriveToolbar({ typeOptions, type, onTypeChange, query, onQueryChange, searching, viewMode, onViewModeChange }: DriveToolbarProps) {
  return (
    <div data-slot="drive-toolbar" className="mb-3 flex flex-wrap items-center gap-2">
      <h3 className="mr-2 font-sans text-sm font-medium text-ink-muted">All files</h3>
      <SegmentedControl aria-label="File type" options={typeOptions} value={type} onChange={onTypeChange} />
      <div className="relative ml-auto">
        <Search aria-hidden className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-ink-muted" />
        <Input className="h-8 w-56 pl-7" placeholder="Search (2+ chars)" value={query} onChange={(e) => onQueryChange(e.target.value)} />
        {searching ? <Loader2 aria-hidden className="absolute top-1/2 right-2 size-3 -translate-y-1/2 animate-spin text-ink-muted" /> : null}
      </div>
      <SegmentedControl
        aria-label="View mode"
        iconOnly
        options={[
          { value: "list", label: "List view", icon: <List className="size-3.5" /> },
          { value: "grid", label: "Grid view", icon: <LayoutGrid className="size-3.5" /> },
        ]}
        value={viewMode}
        onChange={onViewModeChange}
      />
    </div>
  );
}

export { DriveToolbar };
