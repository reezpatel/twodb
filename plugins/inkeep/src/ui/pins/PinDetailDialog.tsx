import { Dialog, DialogContent, DialogHeader, DialogTitle, PinDetail } from "@twodb/blocks";
import { toPinDetail } from "../lib/mappers";
import type { Pin } from "../lib/inkeep-client";

/** Read-only pin detail dialog. */
export function PinDetailDialog({ pin, onOpenChange }: { pin: Pin | null; onOpenChange: (open: boolean) => void }) {
  const data = pin ? toPinDetail(pin) : null;
  return (
    <Dialog open={pin !== null} onOpenChange={onOpenChange}>
      <DialogContent size="lg" className="max-h-[85vh] overflow-y-auto">
        {data && (
          <>
            <DialogHeader>
              <DialogTitle>{data.title}</DialogTitle>
            </DialogHeader>
            <PinDetail pin={{ ...data, title: data.title }} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
