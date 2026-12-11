import { Button, Checkbox, Input, cn } from "@twodb/blocks";
import { CircleCheck, CircleX, Loader2, QrCode, ScanLine, Sparkles } from "lucide-react";
import type { LabelStatus } from "../hooks/useItemEditor";

/** Printed label input shared by item/place editors; compact preserves the current form density. */
export function LabelField({
  code,
  status,
  autoCode,
  onChange,
  onScan,
  onAuto,
  entity = "item",
  compact = false,
  autoCodeControl = "inline",
}: {
  code: string;
  status: LabelStatus;
  autoCode: boolean;
  onChange: (v: string) => void;
  onScan: () => void;
  onAuto: (on: boolean) => void;
  entity?: "item" | "place";
  compact?: boolean;
  /** `external` leaves the generate-on-save switch to the parent form. */
  autoCodeControl?: "inline" | "external";
}) {
  const size = compact ? "compact" : "lg";
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <div className="relative flex-1">
          {!compact ? <QrCode className="pointer-events-none absolute top-3 left-3 size-4 text-ink-muted" /> : null}
          <Input
            size={size}
            font="mono"
            value={code}
            onChange={(e) => onChange(e.target.value)}
            placeholder={autoCode ? (compact ? "Generated on save" : "Will be generated on save") : "e.g. K7Q-M2X"}
            disabled={compact && autoCode}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            className={cn(
              compact
                ? "tracking-[0.12em] uppercase placeholder:font-sans placeholder:tracking-normal placeholder:normal-case"
                : "pr-3 pl-9 font-semibold tracking-[0.15em] uppercase placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:normal-case",
              status.state === "taken" && "border-destructive",
              (status.state === "free" || status.state === "mine") && "border-success/60",
            )}
          />
        </div>
        <Button type="button" variant={compact ? "control" : "primary"} size={size} disabled={compact && autoCode} onClick={onScan}>
          <ScanLine className={compact ? "size-3.5" : "size-4"} /> Scan
        </Button>
      </div>
      <div
        className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-muted", compact ? "min-h-4 text-[12px]" : "min-h-5 text-xs")}
        hidden={compact && autoCode}
      >
        {status.state === "checking" && (
          <span className="inline-flex items-center gap-1">
            <Loader2 className="size-3 animate-spin" /> Checking…
          </span>
        )}
        {status.state === "free" && (
          <span className="inline-flex items-center gap-1 text-success">
            <CircleCheck className="size-3.5" /> Free label{status.inPool ? " from your printed batch" : ""}
          </span>
        )}
        {status.state === "mine" && (
          <span className="inline-flex items-center gap-1 text-success">
            <CircleCheck className="size-3.5" /> Current label
          </span>
        )}
        {status.state === "taken" && (
          <span className="inline-flex items-center gap-1 text-destructive">
            <CircleX className="size-3.5" /> Already on {status.by}
          </span>
        )}
        {status.state === "custom" && <span>Custom code (not a Repack label format)</span>}
        {status.state === "empty" && autoCodeControl === "inline" && (
          <label className="inline-flex cursor-pointer items-center gap-1.5 select-none hover:text-ink">
            <Checkbox checked={autoCode} onCheckedChange={(v) => onAuto(v === true)} />
            <Sparkles className="size-3.5" /> Generate a fresh label for this {entity} on save
          </label>
        )}
      </div>
    </div>
  );
}
