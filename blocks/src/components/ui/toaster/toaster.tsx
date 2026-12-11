import { cva } from "class-variance-authority";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import * as React from "react";

export type ToastTone = "info" | "success" | "error";

export interface ToastData {
  id: number | string;
  message: React.ReactNode;
  tone: ToastTone;
  action?: { label: string; run: () => void };
}

export interface ToasterProps {
  toasts: ToastData[];
  onDismiss: (id: ToastData["id"]) => void;
}

const toastIconVariants = cva("size-4 shrink-0", {
  variants: { tone: { success: "text-emerald-400", error: "text-rose-400", info: "text-sky-300" } },
  defaultVariants: { tone: "info" },
});

/** Bottom-centered toast stack. State lives in the caller (data in, `onDismiss` out). */
function Toaster({ toasts, onDismiss }: ToasterProps) {
  return (
    <div data-slot="toaster" className="pointer-events-none fixed inset-x-0 bottom-24 z-[80] flex flex-col items-center gap-2 px-3 md:bottom-6">
      {toasts.map((t) => {
        const Icon = t.tone === "success" ? CircleCheck : t.tone === "error" ? CircleAlert : Info;
        return (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex w-full max-w-md animate-in items-center gap-3 rounded-lg border border-white/10 bg-[#1d1c1a] px-4 py-3 text-sm text-white shadow-2xl fade-in-0 slide-in-from-bottom-4"
          >
            <Icon className={toastIconVariants({ tone: t.tone })} />
            <span className="min-w-0 flex-1">{t.message}</span>
            {t.action ? (
              <button
                type="button"
                className="rounded-[6px] px-2 py-1 font-semibold text-amber-300 hover:bg-white/10"
                onClick={() => {
                  t.action!.run();
                  onDismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            ) : null}
            <button type="button" aria-label="Dismiss" className="rounded-[6px] p-1 text-white/50 hover:bg-white/10 hover:text-white" onClick={() => onDismiss(t.id)}>
              <X className="size-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export { Toaster };
