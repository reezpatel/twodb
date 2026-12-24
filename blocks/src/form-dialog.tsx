import * as React from "react";
import { Loader2 } from "lucide-react";
import { Alert } from "./alert";
import { Button } from "./button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./dialog";

export interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  children: React.ReactNode;
  /** Primary action label, e.g. "Save". */
  submitLabel: string;
  /** `danger` for what cannot be undone. */
  submitVariant?: "primary" | "danger";
  cancelLabel?: string;
  onSubmit: () => void;
  busy?: boolean;
  submitDisabled?: boolean;
  error?: React.ReactNode;
  /** Extra content under the error (e.g. a "save anyway" checkbox). */
  errorExtra?: React.ReactNode;
  /** Hide the primary button (info-only dialogs). */
  hideSubmit?: boolean;
  /** Left-aligned footer action (e.g. a destructive "Delete"). */
  footerStart?: React.ReactNode;
}

/** Modal with a scrolling body, inline error, and Cancel / primary actions. */
function FormDialog({ open, onOpenChange, title, description, size, children, submitLabel, submitVariant, cancelLabel = "Cancel", onSubmit, busy, submitDisabled, error, errorExtra, hideSubmit, footerStart }: FormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size={size} scroll="body">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
        >
          {children}
          {error ? (
            <Alert tone="danger">
              {error}
              {errorExtra}
            </Alert>
          ) : null}
          <DialogFooter>
            {footerStart ? <div className="mr-auto">{footerStart}</div> : null}
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {cancelLabel}
            </Button>
            {hideSubmit ? null : (
              <Button type="submit" variant={submitVariant} disabled={busy || submitDisabled}>
                {busy ? <Loader2 className="animate-spin" /> : null} {submitLabel}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export { FormDialog };
