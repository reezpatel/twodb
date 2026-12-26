import { useToasts } from "@twodb/app-kit";
import { Button } from "@twodb/blocks";
import { Copy } from "lucide-react";
import type { BoardInfo } from "../api/layers.ts";

/** The sentence with which an agent knows what to do and where. */
export function CopyForAgent({ board, work, label }: { board: BoardInfo; work: string; label: string }) {
  const { toast } = useToasts();
  const text = `${work} the board "${board.name}" in Layers (id ${board.id}). Begin with the method layers.guide.`;
  return (
    <Button variant="secondary" size="sm" onClick={() => void navigator.clipboard.writeText(text).then(() => toast("Copied. Give it to your agent."), () => toast("The browser does not allow copying.", { tone: "error" }))}>
      <Copy /> {label}
    </Button>
  );
}
