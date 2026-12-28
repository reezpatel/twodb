import { AskDialog, messageOf, useAction } from "@twodb/app-kit";
import { Field, FormDialog, IconButton, Input, Row, Rows, Text } from "@twodb/blocks";
import { Trash2 } from "lucide-react";
import { useState } from "react";

/** Each `${NAME}` in these texts. */
export const namesIn = (texts: readonly string[]) => [...new Set([...texts.join("\n").matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]!))];

export interface SecretsProps {
  server: { name: string; secrets: readonly string[] };
  /** Used, but without a value. */
  missing: readonly string[];
  /** What is read again after a change. */
  area: string;
  about: string;
  /** Without a value, it is deleted. */
  save: (name: string, value: string | null) => Promise<unknown>;
  onClose: () => void;
}
/** Of an MCP server. */
export function Secrets({ server, missing, area, about, save, onClose }: SecretsProps) {
  const [name, setName] = useState(missing[0] ?? "");
  const [value, setValue] = useState("");
  const [remove, setRemove] = useState<string>();
  const saving = useAction(() => save(name.trim(), value), [area], () => (setName(""), setValue("")));
  if (remove)
    return (
      <AskDialog title={`Delete the secret ${remove}?`} submit="Delete" areas={[area]} run={() => save(remove, null)} onClose={() => setRemove(undefined)}>
        The server does not get it any more.
      </AskDialog>
    );
  return (
    <FormDialog open onOpenChange={onClose} title={`Secrets of ${server.name}`} description={`They are encrypted and can never be read here again. ${about}`} submitLabel="Save" cancelLabel="Close" busy={saving.isPending} submitDisabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim()) || !value} error={saving.error && messageOf(saving.error)} onSubmit={() => saving.mutate()}>
      {server.secrets.length ? (
        <Rows>
          {server.secrets.map((n) => (
            <Row key={n} title={n} actions={<IconButton label={`Delete ${n}`} variant="danger" type="button" onClick={() => setRemove(n)}><Trash2 /></IconButton>} />
          ))}
        </Rows>
      ) : null}
      {missing.length ? <Text variant="hint">Used, but without a value: {missing.join(", ")}</Text> : null}
      <Field label="Name" hint="An existing one gets the new value.">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="TOKEN" />
      </Field>
      <Field label="Value">
        <Input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
