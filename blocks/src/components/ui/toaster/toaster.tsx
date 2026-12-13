import { cva } from "class-variance-authority";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import * as React from "react";
import { Button } from "../../design-elements/atoms/button/button";
import { IconButton } from "../icon-button/icon-button";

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
  variants: { tone: { success: "text-success", error: "text-destructive", info: "text-info" } },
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
            role={t.tone === "error" ? "alert" : "status"}
            data-tone={t.tone}
            className="pointer-events-auto flex w-full max-w-md animate-in items-center gap-3 rounded-lg border border-outline bg-popover px-4 py-3 text-sm text-popover-foreground shadow-xl fade-in-0 slide-in-from-bottom-4"
          >
            <Icon className={toastIconVariants({ tone: t.tone })} />
            <span className="min-w-0 flex-1">{t.message}</span>
            {t.action ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="font-semibold text-warning hover:bg-warning/10 hover:text-warning"
                onClick={() => {
                  t.action!.run();
                  onDismiss(t.id);
                }}
              >
                {t.action.label}
              </Button>
            ) : null}
            <IconButton label="Dismiss" size="sm" className="-mr-1" onClick={() => onDismiss(t.id)}>
              <X />
            </IconButton>
          </div>
        );
      })}
    </div>
  );
}

export { Toaster };
