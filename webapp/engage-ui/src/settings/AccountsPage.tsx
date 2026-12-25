import { AskDialog, codeOf, messageOf, newId } from "@twodb/app-kit";
import { Alert, Badge, Button, ColorDot, ColorPicker, Field, FormDialog, IconButton, Input, Meter, PageHeader, RichEditor, Row, Rows, Select, Stack, Switch, Text } from "@twodb/blocks";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { AccountRow, IdentityRow } from "../api/engage.ts";
import { isAddress } from "../lib/people.ts";
import { useEngage } from "../parts/context.tsx";
import { useAction, useQuickAction } from "../parts/data.ts";
import { AccountWarnings, AddAccount, PartWarnings, useGoogle } from "./connect.tsx";

const missing = (a: AccountRow) => (a.calendars ? "contacts" : a.contacts ? "calendars" : "calendars and contacts");
const states: Record<string, string> = { connecting: "Connecting", importing: "Reading old mail", needs_sign_in: "Not connected", failed: "Problem", removing: "Being removed" };

export function AccountsPage() {
  const { host, start } = useEngage();
  const [add, setAdd] = useState(false);
  const [edit, setEdit] = useState<AccountRow>();
  const [remove, setRemove] = useState<AccountRow>();
  const [identity, setIdentity] = useState<{ account: AccountRow; of?: IdentityRow }>();
  const google = useGoogle();
  const drop = useQuickAction((i: IdentityRow) => host.call("engage.account.delete_identity", { account: i.account_id, id: i.id }), ["settings"], "The address was removed.");
  return (
    <>
      <PageHeader
        title="Accounts"
        description="Your mail accounts. Nobody else sees them."
        actions={
          <Button onClick={() => setAdd(true)}>
            <Plus /> Add
          </Button>
        }
      />
      <Stack gap="lg">
        <AccountWarnings accounts={start.accounts} />
        <PartWarnings accounts={start.accounts} part="calendars" />
        <PartWarnings accounts={start.accounts} part="contacts" />
        {start.accounts.length === 0 ? <Text variant="muted">No accounts yet.</Text> : null}
        {start.accounts.map((a) => (
          <Rows key={a.id}>
            <Row
              media={<ColorDot color={a.color} />}
              title={a.name}
              badges={states[a.state] ? <Badge size="sm" tone={a.state === "failed" || a.state === "needs_sign_in" ? "danger" : "info"}>{states[a.state]}</Badge> : null}
              description={
                <Stack gap="sm">
                  <Text variant="hint">{a.address}</Text>
                  {a.state === "importing" ? (
                    <Meter label="Old mail" part={a.to_import ? a.imported / a.to_import : undefined} value={a.to_import ? `${a.imported.toLocaleString()} of ${a.to_import.toLocaleString()}` : a.imported.toLocaleString()} hint="The newest comes first, so you can start already." />
                  ) : null}
                </Stack>
              }
              actions={
                <>
                  <IconButton label={`Edit ${a.address}`} onClick={() => setEdit(a)}>
                    <Pencil />
                  </IconButton>
                  <IconButton label={`Remove ${a.address}`} variant="danger" onClick={() => setRemove(a)}>
                    <Trash2 />
                  </IconButton>
                </>
              }
            />
            {start.identities.filter((i) => i.account_id === a.id).map((i) => (
              <Row
                key={i.id}
                title={i.name}
                description={`${i.address} · also sends as this`}
                actions={
                  <>
                    <IconButton label={`Edit ${i.address}`} onClick={() => setIdentity({ account: a, of: i })}>
                      <Pencil />
                    </IconButton>
                    <IconButton label={`Remove ${i.address}`} variant="danger" onClick={() => drop.run(i)}>
                      <Trash2 />
                    </IconButton>
                  </>
                }
              />
            ))}
            <Row
              title={
                <Button size="xs" variant="quiet" aria-label={`Another address for ${a.address}`} onClick={() => setIdentity({ account: a })}>
                  <Plus /> Another address to send as
                </Button>
              }
            />
            {a.provider === "gmail" && a.state !== "removing" && !(a.calendars && a.contacts) ? (
              <Row
                title={
                  <Button size="xs" variant="quiet" aria-label={`Also use ${missing(a)} of ${a.address}`} disabled={google.busy} onClick={() => google.run({ account: a, calendars: true, contacts: true })}>
                    <Plus /> Also use its {missing(a)}
                  </Button>
                }
                description="Google asks you to allow it. They are then kept the same here and there."
              />
            ) : null}
          </Rows>
        ))}
      </Stack>
      {add ? <AddAccount onClose={() => setAdd(false)} /> : null}
      {edit ? <EditAccount of={edit} onClose={() => setEdit(undefined)} /> : null}
      {identity ? <EditIdentity {...identity} onClose={() => setIdentity(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Remove ${remove.address}?`} submit="Remove" areas={["mail", "calendar", "contacts", "settings"]} onClose={() => setRemove(undefined)} run={() => host.call("engage.account.remove", { id: remove.id })} done="The account is being removed.">
          Its mail, calendars and contacts are deleted here. Nothing changes at the provider.
        </AskDialog>
      ) : null}
    </>
  );
}

function EditAccount({ of: a, onClose }: { of: AccountRow; onClose: () => void }) {
  const { host } = useEngage();
  const [name, setName] = useState(a.name);
  const [color, setColor] = useState(a.color);
  const [signature, setSignature] = useState(a.signature);
  const [calendars, setCalendars] = useState(a.calendars);
  const [contacts, setContacts] = useState(a.contacts);
  const google = useGoogle();
  const save = useAction(() => host.call("engage.account.save", { id: a.id, name: name.trim(), color, signature, calendars, contacts, notify: null }), ["settings", "calendar", "contacts"]);
  const ask = codeOf(save.error) === "engage.needs_permission";
  return (
    <FormDialog open onOpenChange={onClose} size="lg" title={a.address} submitLabel="Save" busy={save.isPending} submitDisabled={!name.trim()} error={save.error && !ask && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Name" hint="People you write to see it.">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
      </Field>
      <Field label="Color">
        <ColorPicker value={color} onChange={setColor} />
      </Field>
      <Field label="Signature">
        <RichEditor label="Signature" layout="box" start={signature} onChange={setSignature} />
      </Field>
      {a.provider === "gmail" ? (
        <>
          <Toggle label="Calendars" hint="Kept the same here and at Google." on={calendars} onChange={setCalendars} />
          <Toggle label="Contacts" hint="Kept the same here and at Google." on={contacts} onChange={setContacts} />
          {ask ? (
            <Alert tone="warning" icon action={{ label: "Allow at Google", onClick: () => google.run({ account: a, calendars, contacts }) }}>
              You have not allowed this at Google yet. Nothing of this account was changed.
            </Alert>
          ) : null}
        </>
      ) : null}
    </FormDialog>
  );
}

export function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <Stack direction="row" gap="md" align="center">
      <Stack grow>
        <Text>{label}</Text>
        {hint ? <Text variant="hint">{hint}</Text> : null}
      </Stack>
      <Switch size="sm" aria-label={label} checked={on} onCheckedChange={onChange} />
    </Stack>
  );
}

function EditIdentity({ account, of: i, onClose }: { account: AccountRow; of?: IdentityRow; onClose: () => void }) {
  const { host } = useEngage();
  const [address, setAddress] = useState(i?.address ?? "");
  const [name, setName] = useState(i?.name ?? account.name);
  const [kind, setKind] = useState(i?.signature ? "own" : "same");
  const [signature, setSignature] = useState(i?.signature ?? "");
  const save = useAction(
    () => host.call("engage.account.save_identity", { identity: { account_id: account.id, id: i?.id ?? newId(), address: address.trim(), name: name.trim(), signature: kind === "own" ? signature : null } }),
    ["settings"],
  );
  return (
    <FormDialog open onOpenChange={onClose} title={i ? i.address : "Another address"} submitLabel="Save" busy={save.isPending} submitDisabled={!isAddress(address.trim()) || !name.trim()} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Address" hint={`The provider of ${account.address} has to allow it.`}>
        <Input type="email" value={address} onChange={(e) => setAddress(e.target.value)} autoFocus />
      </Field>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Signature">
        <Select value={kind} onValueChange={setKind} options={[{ value: "same", label: "That of the account" }, { value: "own", label: "Its own" }]} />
      </Field>
      {kind === "own" ? <RichEditor label="Text of the signature" layout="box" start={signature} onChange={setSignature} /> : null}
    </FormDialog>
  );
}
