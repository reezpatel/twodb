import { FloatingPanel, ToolButton } from "@twodb/blocks";
import { LayoutTemplate, Maximize, Redo2, Undo2 } from "lucide-react";

/** Top-centre tool strip: undo/redo (labelled with what they'll undo), tidy up, fit. */
export function Toolbar(props: {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  onUndo(): void;
  onRedo(): void;
  onTidy(): void;
  onFit(): void;
  disabled: boolean;
}) {
  return (
    <div className="absolute left-1/2 top-3 z-10 -translate-x-1/2">
    <FloatingPanel shape="pill">
      <ToolButton label={props.undoLabel ? `Undo: ${props.undoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"} disabled={!props.canUndo || props.disabled} onClick={props.onUndo}>
        <Undo2 />
      </ToolButton>
      <ToolButton
        label={props.redoLabel ? `Redo: ${props.redoLabel} (Ctrl+Shift+Z)` : "Redo (Ctrl+Shift+Z)"}
        disabled={!props.canRedo || props.disabled}
        onClick={props.onRedo}
      >
        <Redo2 />
      </ToolButton>
      <span className="mx-1 h-5 w-px bg-outline" />
      <ToolButton label="Tidy up — auto-layout (keeps items you placed by hand)" disabled={props.disabled} onClick={props.onTidy}>
        <LayoutTemplate />
      </ToolButton>
      <ToolButton label="Fit to screen (F)" onClick={props.onFit}>
        <Maximize />
      </ToolButton>
    </FloatingPanel>
    </div>
  );
}
