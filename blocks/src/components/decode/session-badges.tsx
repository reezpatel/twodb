import { Loader2 } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";

export type SessionMarkerId = "ip" | "do" | "at" | "re" | "ho";
export type SessionRunStatus = "attention" | "waiting" | "running";

export interface SessionMarkerDef {
  id: SessionMarkerId;
  label: string;
  hint: string;
}

/** Marker order shown in the row menu. */
export const SESSION_MARKERS: SessionMarkerDef[] = [
  { id: "ip", label: "IP", hint: "In progress" },
  { id: "re", label: "RE", hint: "Review" },
  { id: "ho", label: "HO", hint: "Hold" },
  { id: "do", label: "DO", hint: "Done" },
  { id: "at", label: "AT", hint: "Attention" },
];

const pillVariants = cva("shrink-0 rounded px-1 py-px text-[9px] leading-tight font-semibold tracking-wide", {
  variants: {
    tone: {
      info: "bg-info/15 text-info",
      review: "bg-ion-deep/15 text-ion-deep",
      hold: "bg-ink-muted/15 text-ink-muted",
      success: "bg-success/15 text-success",
      warning: "bg-warning/15 text-warning",
    },
    withIcon: { true: "flex items-center gap-1", false: "" },
  },
  defaultVariants: { tone: "info", withIcon: false },
});
type PillTone = NonNullable<VariantProps<typeof pillVariants>["tone"]>;

const MARKER_TONE: Record<SessionMarkerId, PillTone> = { ip: "info", re: "review", ho: "hold", do: "success", at: "warning" };
const STATUS_DEF: Record<SessionRunStatus, { label: string; hint: string; tone: PillTone }> = {
  attention: { label: "Needs attention", hint: "The agent is waiting for your answer", tone: "warning" },
  waiting: { label: "Waiting", hint: "Finished — you haven't looked at it yet", tone: "review" },
  running: { label: "Running", hint: "The agent is working", tone: "info" },
};

/** Tiny colored 2-letter marker pill (IP / RE / HO / DO / AT). */
function SessionMarkerBadge({ marker }: { marker: SessionMarkerId }) {
  const def = SESSION_MARKERS.find((m) => m.id === marker);
  if (!def) return null;
  return (
    <span title={def.hint} className={pillVariants({ tone: MARKER_TONE[marker] })}>
      {def.label}
    </span>
  );
}

const statusIconVariants = cva("inline-flex shrink-0 items-center justify-center", {
  variants: { tone: { info: "text-info", review: "text-ion-deep", hold: "text-ink-muted", success: "text-success", warning: "text-warning" } },
  defaultVariants: { tone: "info" },
});

/** Run-status indicator (icon only; label is the tooltip): needs attention > waiting > running. */
function SessionStatusBadge({ status }: { status: SessionRunStatus }) {
  const s = STATUS_DEF[status];
  return (
    <span title={`${s.label} — ${s.hint}`} role="img" aria-label={s.label} className={statusIconVariants({ tone: s.tone })}>
      {status === "running" ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <span aria-hidden className="size-2 rounded-full bg-current" />}
    </span>
  );
}

export { SessionMarkerBadge, SessionStatusBadge };
