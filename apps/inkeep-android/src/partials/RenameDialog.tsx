import { useEffect, useState } from "react";
import { FormDialog, Input } from "@twodb/blocks";

interface Props {
  open: boolean;
  title: string;
  initial: string;
  onOpenChange: (open: boolean) => void;
  onSubmit: (value: string) => Promise<void>;
  label?: string;
}

/** Small prompt-style dialog for a single text value (rename board / folder / bookmark title). */
export function RenameDialog({ open, title, initial, onOpenChange, onSubmit, label = "Name" }: Props) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setValue(initial);
      setError(null);
    }
  }, [open, initial]);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      submitLabel="Save"
      busy={busy}
      error={error}
      submitDisabled={!value.trim()}
      onSubmit={() => {
        setBusy(true);
        setError(null);
        onSubmit(value.trim())
          .then(() => onOpenChange(false))
          .catch((e) => setError(e instanceof Error ? e.message : "Could not save"))
          .finally(() => setBusy(false));
      }}
    >
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-ink-muted">{label}</span>
        <Input value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
      </label>
    </FormDialog>
  );
}

