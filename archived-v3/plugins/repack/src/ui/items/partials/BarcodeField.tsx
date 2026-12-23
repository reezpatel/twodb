import { Button, IconButton, Input } from "@twodb/blocks";
import { Barcode, ScanBarcode, X } from "lucide-react";

/** Manufacturer barcodes / product QR payloads. Enter adds (USB scanners type + Enter too). */
export function BarcodeField({
  barcodes,
  onAdd,
  onRemove,
  onScan,
  size = "md",
}: {
  barcodes: string[];
  onAdd: (b: string) => void;
  onRemove: (b: string) => void;
  onScan: () => void;
  size?: "compact" | "md";
}) {
  const compact = size === "compact";
  return (
    <div className="space-y-2">
      {barcodes.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {barcodes.map((b) => (
            <span
              key={b}
              className={
                compact
                  ? "inline-flex max-w-full items-center gap-1.5 rounded-md border border-ink/20 py-0.5 pr-1 pl-2 font-mono text-[11px]"
                  : "inline-flex max-w-full items-center gap-1.5 rounded-lg border border-outline bg-paper py-1 pr-1 pl-2 font-mono text-xs"
              }
            >
              {!compact ? <Barcode className="size-3.5 shrink-0 text-ink-muted" /> : null}
              <span className="truncate" title={b}>
                {b}
              </span>
              <IconButton label="Remove barcode" size="sm" onClick={() => onRemove(b)} className="size-5">
                <X className="size-3" />
              </IconButton>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          size={size}
          font="mono"
          placeholder="Type or scan EAN / UPC / QR, Enter to add"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAdd(e.currentTarget.value);
              e.currentTarget.value = "";
            }
          }}
          className="placeholder:font-sans"
        />
        <Button type="button" variant={compact ? "control" : "outline"} size={size} onClick={onScan}>
          <ScanBarcode className={compact ? "size-3.5" : "size-4"} /> Scan
        </Button>
      </div>
    </div>
  );
}
