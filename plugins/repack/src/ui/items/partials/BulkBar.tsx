import { Button, IconButton } from "@twodb/blocks";
import { MoveRight, Printer, X } from "lucide-react";

export function BulkBar({
  count,
  onMove,
  onPrint,
  onAll,
  onCancel,
}: {
  count: number;
  onMove: () => void;
  onPrint: () => void;
  onAll: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-x-3 bottom-24 z-40 mx-auto flex max-w-lg animate-in items-center gap-2 rounded-[6px] border border-outline bg-ink p-1.5 pl-4 text-sm text-paper shadow-2xl slide-in-from-bottom-4 md:bottom-6">
      <span className="font-semibold tabular-nums">{count} selected</span>
      <Button variant="overlay" size="xs" onClick={onAll} className="text-white/60 hover:text-white">
        all
      </Button>
      <div className="ml-auto flex gap-1">
        <Button variant="light" size="sm" disabled={!count} onClick={onMove}>
          <MoveRight className="size-4" /> Move
        </Button>
        <Button variant="overlay" size="sm" disabled={!count} onClick={onPrint}>
          <Printer className="size-4" /> Labels
        </Button>
        <IconButton label="Cancel selection" variant="overlay" size="lg" onClick={onCancel}>
          <X className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}
