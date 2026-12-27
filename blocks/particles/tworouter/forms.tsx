import { ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Alert, Button, Field, FormDialog, Input, Select, Stack, Text } from "../../src";
import { useToast } from "../parts/toasts";
import { useMockCall } from "../parts/loaded";
import { signInUrl } from "./mock";
import { ProviderIcon } from "./show";
import type { Connection, ProviderInfo } from "./types";

const nameHint = "Stands before the model, e.g. name/model. Letters, digits, dots, - and _.";
const free = (id: string, taken: string[]) => {
  for (let i = 1; ; i++) {
    const name = i === 1 ? id : `${id}-${i}`;
    if (!taken.includes(name)) return name;
  }
};
/** Ends a dialog. The plugin has no such message; without it a mock looks broken. */
function useMockSave(onClose: () => void) {
  const toast = useToast();
  return useMockCall(() => {
    toast("This is a mock, so nothing was changed.", "info");
    onClose();
  });
}

export interface AddConnectionProps {
  providers: ProviderInfo[];
  taken: string[];
  /** The provider that is chosen at first. */
  start?: string;
  /** Begins where the user has to paste the address. */
  paste?: boolean;
  /** As if the server had refused it. */
  error?: string;
  onClose: () => void;
}

/** Adds an account. What is asked depends on the provider. */
export function AddConnection({ providers, taken, start = "", paste, error, onClose }: AddConnectionProps) {
  const [id, setId] = useState(start);
  const p = providers.find((p) => p.id === id);
  const option = (p: ProviderInfo) => ({ value: p.id, label: p.label, icon: <ProviderIcon id={p.id} /> });
  const groups = [
    { label: "With a subscription", options: providers.filter((p) => p.signs_in).map(option) },
    { label: "With an API key", options: providers.filter((p) => !p.signs_in).map(option) },
  ];
  const provider = (
    <Field label="Provider">
      <Select options={groups} value={id} onValueChange={setId} placeholder="Choose a provider" />
    </Field>
  );
  const name = free(id, taken);
  if (!p)
    return (
      <FormDialog open onOpenChange={onClose} title="Add a connection" submitLabel="Add" submitDisabled onSubmit={() => {}}>
        {provider}
      </FormDialog>
    );
  if (p.signs_in) return <SignIn key={id} {...{ onClose, provider: p, name, paste, error }} choose={provider} />;
  return <KeyForm key={id} {...{ onClose, provider: p, name, error }} choose={provider} />;
}

/** For a new account with a key, or to change an old one. */
export function KeyForm({ provider: p, choose, name: start, old, error, onClose }: { provider: ProviderInfo; choose?: ReactNode; name: string; old?: Connection; error?: string; onClose: () => void }) {
  const [name, setName] = useState(old?.name ?? start);
  const [url, setUrl] = useState(old?.base_url ?? "");
  const [fields, setFields] = useState<Record<string, string>>(old ? { ...old.fields } : {});
  const save = useMockSave(onClose);
  const moved = !!old && url.trim().replace(/\/+$/, "") !== old.base_url;
  const isSet = (key: string) => !!old?.secrets.includes(key) && !moved;
  const missing = p.fields.some((f) => f.required && !fields[f.key]?.trim() && !(f.secret && isSet(f.key)));
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={old ? `Edit ${old.name}` : "Add a connection"}
      submitLabel={old ? "Save" : "Add"}
      busy={save.busy}
      submitDisabled={!name.trim() || missing || (!p.signs_in && !p.base_url && !url.trim())}
      error={error}
      onSubmit={save.run}
    >
      {choose}
      <Field label="Name" hint={nameHint}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
      </Field>
      {p.fields.map((f) => (
        <Field key={f.key} label={f.required ? f.label : `${f.label} (optional)`} hint={f.secret && isSet(f.key) ? "Leave it empty to keep the saved one." : f.hint}>
          <Input type={f.secret ? "password" : "text"} autoComplete="off" value={fields[f.key] ?? ""} onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })} />
        </Field>
      ))}
      {p.signs_in ? null : (
        <Field label={p.base_url ? "Address (optional)" : "Address"} hint={old ? "A new one needs the keys again." : p.base_url ? "Only if it is another one than usual." : "Such as https://api.example.com/v1"}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder={p.base_url ?? ""} />
        </Field>
      )}
    </FormDialog>
  );
}

/** Signs in with a subscription. It ends on a page that does not load, and its address is pasted here. */
export function SignIn({ provider: p, choose, name: start, old, paste = false, error, onClose }: { provider: ProviderInfo; choose?: ReactNode; name?: string; old?: Connection; paste?: boolean; error?: string; onClose: () => void }) {
  const [name, setName] = useState(start ?? "");
  const [address, setAddress] = useState("");
  const [flow, setFlow] = useState(paste);
  const begin = useMockCall(() => setFlow(true));
  const finish = useMockSave(onClose);
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={old ? `Sign in to ${old.name} again` : "Add a connection"}
      submitLabel={flow ? "Finish" : "Next"}
      busy={begin.busy || finish.busy}
      submitDisabled={flow ? !address.trim() : !old && !name.trim()}
      error={error}
      onSubmit={flow ? finish.run : begin.run}
    >
      {flow ? null : choose}
      {old || flow ? null : (
        <Field label="Name" hint={nameHint}>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        </Field>
      )}
      {flow ? (
        <>
          <Stack gap="sm" align="start">
            <Text variant="muted">1. Open the page of {p.label} and allow the access.</Text>
            <Button asChild variant="secondary">
              <a href={signInUrl} target="_blank" rel="noreferrer">
                <ExternalLink /> Open the page
              </a>
            </Button>
            <Text variant="muted">2. You end on a page that does not load. That is right. Copy its address, it starts with http://localhost.</Text>
          </Stack>
          <Field label="3. Paste the address here">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="off" />
          </Field>
        </>
      ) : (
        <Alert tone="warning" icon>
          All members of the workspace can use this subscription. The provider may not allow that and could limit the account.
        </Alert>
      )}
    </FormDialog>
  );
}

export function DeleteConnection({ of, onClose }: { of: Connection; onClose: () => void }) {
  const remove = useMockSave(onClose);
  return (
    <FormDialog open onOpenChange={onClose} title={`Delete ${of.name}?`} submitLabel="Delete" submitVariant="danger" busy={remove.busy} onSubmit={remove.run}>
      <Text as="div" variant="muted">
        Requests to it fail from now on.
      </Text>
    </FormDialog>
  );
}
