import * as React from "react";
import { Boxes, X } from "lucide-react";
import { cn } from "@twodb/blocks";

export function FeatureHeader({
  icon: Icon,
  title,
  description,
  badges,
  actions,
}: {
  icon: React.ElementType;
  title: string;
  description: React.ReactNode;
  badges?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex shrink-0 flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-outline/60 pb-5">
      <div className="flex min-w-0 items-start gap-3.5">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-[10px] border border-outline/70 bg-card text-ink-muted">
          <Icon size={22} strokeWidth={1.4} />
        </span>
        <div className="min-w-0">
          <div className="flex min-h-[27px] flex-wrap items-center gap-2.5">
            <h1 className="text-[25px] leading-none font-medium tracking-[-0.025em] text-ink">{title}</h1>
            {badges}
          </div>
          <p className="mt-2 max-w-[680px] text-[13px] leading-[1.55] text-muted-foreground">{description}</p>
        </div>
      </div>
      {actions ? <div className="flex flex-wrap justify-end gap-2">{actions}</div> : null}
    </header>
  );
}

export function FeatureError({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-[8px] border border-destructive/40 bg-destructive/[0.07] px-3 py-2 text-[13px] text-destructive">
      <span className="min-w-0 flex-1 break-words">{message}</span>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className={cn("-mr-1 -mt-0.5 shrink-0 rounded-sm p-1 outline-none hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-destructive")}
        >
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}

export function FeatureLoading({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-16 text-[13px] text-muted-foreground">
      <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-outline border-t-ion-deep" />
      {label}
    </div>
  );
}

export function FeatureEmpty({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[300px] flex-col items-center justify-center gap-2 rounded-[10px] border border-dashed border-outline px-8 py-12 text-center text-[13px] text-muted-foreground">
      <Icon size={22} strokeWidth={1.4} aria-hidden />
      <h2 className="mt-1 text-[16px] font-medium text-ink">{title}</h2>
      <p className="max-w-[520px] leading-[1.5]">{children}</p>
    </div>
  );
}

