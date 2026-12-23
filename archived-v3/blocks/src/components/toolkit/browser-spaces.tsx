import { Globe, MonitorUp, RotateCw } from "lucide-react";
import { Badge, type BadgeTone } from "../design-elements/atoms/badge/badge";
import { Button } from "../design-elements/atoms/button/button";
import { ItemList, ListItem } from "../ui/list/list";
import { EmptyState } from "../ui/empty-state/empty-state";

export interface BrowserSpaceRow {
  space: string;
  /** Display name of the Space (falls back to the id). */
  name?: string;
  /** Runner-reported state, e.g. starting, running, needs_pairing. */
  state: string;
  error?: string | null;
  /** How a person can take over: an embedded noVNC viewer (Linux) or the OS Screen Sharing app (macOS). */
  viewer: "novnc" | "screen-sharing";
  /** A Screen Sharing address on macOS, when the runner's host is known. */
  screenSharingUrl?: string;
}

export interface BrowserSpacesProps {
  rows: BrowserSpaceRow[];
  onOpenViewer: (row: BrowserSpaceRow) => void;
  onRestart: (row: BrowserSpaceRow) => void;
  busySpace?: string | null;
}

const STATE_TONE: Record<string, BadgeTone> = {
  running: "success",
  starting: "info",
  needs_pairing: "warning",
  pairing_mismatch: "warning",
  error: "danger",
};

/** One row per Space of a Chrome host: state plus take-over and restart actions. */
function BrowserSpaces({ rows, onOpenViewer, onRestart, busySpace }: BrowserSpacesProps) {
  if (rows.length === 0) {
    return <EmptyState size="fill" icon={<Globe />} title="No browsers yet" description="Pick a runner and Spaces in Settings, then save to start them." />;
  }
  return (
    <ItemList>
      {rows.map((row) => (
        <ListItem key={row.space} density="compact">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-ink">{row.name ?? row.space}</p>
              {row.error ? <p className="text-[12px] text-destructive">{row.error}</p> : null}
            </div>
            <Badge tone={STATE_TONE[row.state] ?? "neutral"} size="sm">
              {row.state.replace(/_/g, " ")}
            </Badge>
            {row.viewer === "novnc" ? (
              <Button variant="secondary" size="sm" disabled={row.state !== "running"} onClick={() => onOpenViewer(row)}>
                <MonitorUp /> Take over
              </Button>
            ) : row.screenSharingUrl ? (
              <Button variant="secondary" size="sm" asChild>
                <a href={row.screenSharingUrl}>
                  <MonitorUp /> Screen Sharing
                </a>
              </Button>
            ) : (
              <Badge tone="neutral" size="sm">
                use Screen Sharing on the Mac
              </Badge>
            )}
            <Button variant="ghost" size="sm" disabled={busySpace === row.space} onClick={() => onRestart(row)}>
              <RotateCw /> Restart
            </Button>
          </div>
        </ListItem>
      ))}
    </ItemList>
  );
}

export { BrowserSpaces };
