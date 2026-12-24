import { Field, FormDialog, Input, Text } from "@twodb/blocks";
import { useState, type ReactNode } from "react";
import { useAction } from "./data.ts";
import { messageOf } from "./lib/host.ts";
import { useToasts } from "./toasts.tsx";

/** Asks before something that is hard to undo. */
export function AskDialog({ title, submit, danger = true, areas, children, run, done, leave, onDone, onClose }: { title: string; submit: string; danger?: boolean; areas: string[]; children: ReactNode; run: () => Promise<unknown>; done?: string; /** Before anything is read again: away from a page about what is gone now, which would take the dialog with it. */ leave?: () => void; onDone?: () => void; onClose: () => void }) {
  const { toast } = useToasts();
  const action = useAction(run, areas, () => {
    if (done) toast(done);
    leave?.();
  });
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={title}
      submitLabel={submit}
      submitVariant={danger ? "danger" : "primary"}
      busy={action.isPending}
      error={action.error && messageOf(action.error)}
      onSubmit={() =>
        action.mutate(undefined, {
          onSuccess: () => {
            onClose();
            onDone?.();
          },
        })
      }
    >
      <Text as="div" variant="muted">
        {children}
      </Text>
    </FormDialog>
  );
}

/** Asks for one text. */
export function TextDialog({ title, label, submit, start = "", areas, run, onClose }: { title: string; label: string; submit: string; start?: string; areas: string[]; run: (text: string) => Promise<unknown>; onClose: () => void }) {
  const [text, setText] = useState(start);
  const action = useAction(run, areas);
  return (
    <FormDialog open onOpenChange={onClose} title={title} submitLabel={submit} busy={action.isPending} submitDisabled={!text.trim()} error={action.error && messageOf(action.error)} onSubmit={() => action.mutate(text.trim(), { onSuccess: onClose })}>
      <Field label={label}>
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={100} autoFocus />
      </Field>
    </FormDialog>
  );
}
