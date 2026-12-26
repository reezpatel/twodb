import { FormDialog } from "@twodb/blocks";
import { useState, type ReactNode } from "react";
import { messageOf } from "@twodb/app-kit";

export function ActionForm({ title, description, submit, danger = false, busyLabel, onRun, onClose, children, disabled = false, size = "md" }: {
  title: string;
  description?: ReactNode;
  submit: string;
  danger?: boolean;
  busyLabel?: string;
  onRun(): Promise<void>;
  onClose(): void;
  children?: ReactNode;
  disabled?: boolean;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>();
  const run = async () => {
    setBusy(true); setError(undefined);
    try { await onRun(); onClose(); }
    catch (cause) { setError(messageOf(cause)); }
    finally { setBusy(false); }
  };
  return <FormDialog open onOpenChange={(open) => !open && !busy && onClose()} title={title} description={description} submitLabel={busy && busyLabel ? busyLabel : submit} submitVariant={danger ? "danger" : "primary"} busy={busy} submitDisabled={disabled} error={error} size={size} onSubmit={() => void run()}>{children}</FormDialog>;
}
