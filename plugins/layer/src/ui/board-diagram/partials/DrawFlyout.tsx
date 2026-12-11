import { Button } from "@twodb/blocks";
import { Check, Eraser, Highlighter, PenLine } from "lucide-react";
import type { Tool } from "../hooks/useBoardDiagram";

const TOOLS = [
  ["pen", "Pen", PenLine],
  ["highlighter", "Highlighter", Highlighter],
  ["eraser", "Eraser", Eraser],
] as const;

/** Draw flyout: pick the active drawing tool (stays active until you switch back to select). */
export function DrawFlyout(props: { tool: Tool; onPick(t: "pen" | "highlighter" | "eraser"): void }) {
  return (
    <div className="flex flex-col gap-0.5">
      {TOOLS.map(([id, label, Icon]) => (
        <Button key={id} variant={props.tool === id ? "secondary" : "ghost"} size="sm" width="full" align="start" onClick={() => props.onPick(id)}>
          <Icon />
          <span className="flex-1">{label}</span>
          {props.tool === id && <Check />}
        </Button>
      ))}
    </div>
  );
}
