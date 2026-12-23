import { Field, FormDialog, Input, Text } from "@twodb/blocks";
import { useState, type ReactNode } from "react";
import { messageOf } from "../api/client.ts";
import { useAction } from "./data.ts";

interface Common {
  title: string;
  onClose: () => void;
  submit: string;
}

/** Asks for one text. Shown while it is mounted. */
export function TextDialog({ title, onClose, submit, label, hint, start = "", run, done }: Common & { label: string; hint?: string; start?: string; run: (text: string) => Promise<unknown>; done?: string }) {
  const [text, setText] = useState(start);
  const action = useAction(run, done);
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={title}
      submitLabel={submit}
      busy={action.isPending}
      submitDisabled={!text.trim()}
      error={action.error && messageOf(action.error)}
      onSubmit={() => action.mutate(text.trim(), { onSuccess: onClose })}
    >
      <Field label={label} hint={hint}>
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={60} autoFocus />
      </Field>
    </FormDialog>
  );
}

/** Asks before something that is hard to undo. With `type`, that text has to be typed in. */
export function AskDialog({ title, onClose, submit, danger = true, ready = true, type, children, run, done }: Common & { danger?: boolean; ready?: boolean; type?: string; children: ReactNode; run: () => Promise<unknown>; done?: string }) {
  const [text, setText] = useState("");
  const action = useAction<void>(run, done);
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={title}
      submitLabel={submit}
      submitVariant={danger ? "danger" : "primary"}
      busy={action.isPending}
      submitDisabled={!ready || (type !== undefined && text.trim() !== type.trim())}
      error={action.error && messageOf(action.error)}
      onSubmit={() => action.mutate(undefined, { onSuccess: onClose })}
    >
      <Text as="div" variant="muted">
        {children}
      </Text>
      {type !== undefined ? (
        <Field label={`Type “${type}” to confirm`}>
          <Input value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        </Field>
      ) : null}
    </FormDialog>
  );
}
