// Screenshots captured offline / signed out are kept on device until they reach the server. Shown
// on Settings whenever something is waiting, with "Retry now" and per-item "Discard".
import { ArrowUpFromLine, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardContent } from "@twodb/blocks";
import { ago, outboxDiscard, outboxFlush, type OutboxStatus } from "../lib/outbox";
import { useApp } from "../state/AppProvider";

export function PendingUploadsCard({ status }: { status: OutboxStatus }) {
  const { toast } = useApp();
  if (status.pending === 0) return null;

  const retry = async () => {
    try {
      const after = await outboxFlush();
      if (after.pending === 0) toast("Pending screenshots sent", "success");
      else toast(`${after.pending} still waiting — check your connection`, "info");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not retry", "error");
    }
  };

  const discard = async (id: string) => {
    try {
      await outboxDiscard(id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not discard", "error");
    }
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium text-ink">
            <ArrowUpFromLine className="size-4" /> Waiting to send
          </div>
          <Badge tone="warning">{status.pending} pending</Badge>
        </div>
        <p className="text-xs leading-relaxed text-ink-muted">
          Captured while offline or signed out. Kept on this device and sent automatically when you are back online.
        </p>
        <ul className="flex flex-col divide-y divide-paper-grid">
          {status.items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <div className="truncate text-sm text-ink">{item.title}</div>
                <div className="truncate text-xs text-ink-muted">
                  {ago(item.createdAt)}
                  {item.lastError ? ` · ${item.lastError}` : ""}
                  {item.attempts > 1 ? ` · tried ${item.attempts}×` : ""}
                </div>
              </div>
              <Button variant="ghost" size="sm" aria-label="Discard" onClick={() => void discard(item.id)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button size="sm" onClick={() => void retry()}>Retry now</Button>
        </div>
      </CardContent>
    </Card>
  );
}
