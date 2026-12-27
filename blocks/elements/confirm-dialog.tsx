import { FormDialog } from "../src/form-dialog";
import { Text } from "../src/text";

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Use danger for a destructive or irreversible action. */
  tone?: "primary" | "danger";
  onConfirm: () => void;
  busy?: boolean;
  children?: React.ReactNode;
}

/** A focused FormDialog for decisions that need an explicit confirmation. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", cancelLabel, tone = "primary", onConfirm, busy, children }: ConfirmDialogProps) {
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      submitLabel={confirmLabel}
      submitVariant={tone}
      cancelLabel={cancelLabel}
      onSubmit={onConfirm}
      busy={busy}
    >
      <Text variant="muted">{description}</Text>
      {children}
    </FormDialog>
  );
}

