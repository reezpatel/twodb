import { Maximize, Minus, Plus } from "lucide-react";
import { IconButton } from "../ui/icon-button/icon-button";
import { FloatingPanel } from "../ui/floating-panel/floating-panel";

export interface ZoomControlsProps {
  /** 1 = 100%. */
  zoom: number;
  onZoomIn(): void;
  onZoomOut(): void;
  onFit(): void;
}

/** Vertical zoom in / percentage / zoom out / fit cluster for canvases. */
export function ZoomControls({ zoom, onZoomIn, onZoomOut, onFit }: ZoomControlsProps) {
  return (
    <FloatingPanel direction="col" className="gap-1">
      <IconButton label="Zoom in" onClick={onZoomIn}>
        <Plus />
      </IconButton>
      <div className="px-1 text-center text-[11px] text-ink-muted">{Math.round(zoom * 100)}%</div>
      <IconButton label="Zoom out" onClick={onZoomOut}>
        <Minus />
      </IconButton>
      <IconButton label="Fit to screen" onClick={onFit}>
        <Maximize />
      </IconButton>
    </FloatingPanel>
  );
}
