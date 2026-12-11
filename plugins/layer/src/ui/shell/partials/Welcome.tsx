import { Button, IconButton } from "@twodb/blocks";
import { PanelLeftOpen, Plus, Shapes } from "lucide-react";

/** Home screen when no board is open. */
export function Welcome(props: { onNew(): void; sidebar?: { open: boolean; onToggle(): void } }) {
  return (
    <div className="relative flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      {props.sidebar && !props.sidebar.open && (
        <div className="absolute left-3 top-3">
          <IconButton label="Show sidebar (Ctrl+B)" onClick={props.sidebar.onToggle}>
            <PanelLeftOpen />
          </IconButton>
        </div>
      )}
      <div className="flex size-12 items-center justify-center rounded-full bg-surface-muted text-ink-muted">
        <Shapes className="size-6" />
      </div>
      <div className="flex flex-col gap-1">
        <p className="text-lg font-medium tracking-wide text-ink">Layer</p>
        <p className="max-w-md text-sm leading-relaxed text-ink-muted">
          Diagrams and markdown docs that you and your agents edit together, live. Pick a board from the sidebar, or create a new one.
        </p>
      </div>
      <Button variant="secondary" size="sm" onClick={props.onNew}>
        <Plus /> New board
      </Button>
    </div>
  );
}
