import { FloatingPanel, IconButton } from "@twodb/blocks";
import { Sparkles, X } from "lucide-react";

export function Toast(props: { message: string | null; onDismiss(): void }) {
  if (!props.message) return null;
  return (
    <div role="status" className="absolute bottom-4 left-1/2 z-20 max-w-md -translate-x-1/2">
      <FloatingPanel shape="pill" tone="dark" className="gap-2 px-4 py-2 text-[13px]">
        <Sparkles className="size-4 shrink-0" />
        <span className="truncate">{props.message}</span>
        <IconButton label="Dismiss" size="sm" onClick={props.onDismiss}>
          <X />
        </IconButton>
      </FloatingPanel>
    </div>
  );
}
