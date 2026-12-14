import { Maximize, Minimize, Minus, Plus, Scan } from "lucide-react";
import { IconButton } from "../ui/icon-button/icon-button";
import { FloatingPanel } from "../ui/floating-panel/floating-panel";

export interface ZoomControlsProps {
  /** 1 = 100%. */
  zoom: number;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
  /** Present → a fullscreen toggle is shown as the last button. */
  onToggleFullscreen?(): void;
  /** True while the content is fullscreen (flips the toggle icon). */
  fullscreen?: boolean;
  /** Disabled at a zoom limit, so the button reads as unavailable instead of doing nothing. */
  canZoomIn?: boolean;
  canZoomOut?: boolean;
  /** Reset to 100% (the percentage itself becomes a button). */
  onReset?(): void;
}

/**
 * Vertical zoom out / percentage / zoom in / fit / fullscreen cluster for canvases
 * and diagrams. A flat row when `direction="row"`.
 */
export function ZoomControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onFit,
  onToggleFullscreen,
  fullscreen = false,
  canZoomIn = true,
  canZoomOut = true,
  onReset,
}: ZoomControlsProps) {
  return (
    <FloatingPanel direction="col" className="gap-1">
      <IconButton label="Zoom in" onClick={onZoomIn} disabled={!canZoomIn}>
        <Plus />
      </IconButton>
      {onReset ? (
        <button
          type="button"
          onClick={onReset}
          aria-label={`Reset zoom to 100% (now ${Math.round(zoom * 100)}%)`}
          title="Reset to 100%"
          className="rounded px-1 text-center font-mono text-[11px] tabular-nums text-ink-muted outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-ion-deep"
        >
          {Math.round(zoom * 100)}%
        </button>
      ) : (
        <div className="px-1 text-center font-mono text-[11px] tabular-nums text-ink-muted">{Math.round(zoom * 100)}%</div>
      )}
      <IconButton label="Zoom out" onClick={onZoomOut} disabled={!canZoomOut}>
        <Minus />
      </IconButton>
      <IconButton label="Fit to frame" onClick={onFit}>
        <Scan />
      </IconButton>
      {onToggleFullscreen ? (
        <IconButton label={fullscreen ? "Exit fullscreen" : "Fullscreen"} onClick={onToggleFullscreen} active={fullscreen}>
          {fullscreen ? <Minimize /> : <Maximize />}
        </IconButton>
      ) : null}
    </FloatingPanel>
  );
}
