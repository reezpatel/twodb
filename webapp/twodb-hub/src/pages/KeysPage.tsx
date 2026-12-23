import { Button, CopyField, EmptyState, Field, FormDialog, Input, PageHeader, Row, Rows, Select, Text } from "@twodb/blocks";
import { KeyRound, Plus } from "lucide-react";
import { useState } from "react";
import { call, messageOf } from "../api/client.ts";
import type { ApiKey } from "../api/kernel.ts";
import { date, useAction, useHere, useRead, used } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";

export function KeysPage() {
  const { me } = useHere();
  const keys = useRead("kernel.api_keys", {}, me.workspace);
  const [open, setOpen] = useState<"new" | ApiKey>();
  const close = () => setOpen(undefined);
  const add = (
    <Button onClick={() => setOpen("new")}>
      <Plus /> New key
    </Button>
  );
  return (
    <>
      <PageHeader title="API keys" description="For scripts. Each acts as you, in this workspace only. Nobody else sees yours." actions={add} />
      <Loaded of={keys}>
        {(all) =>
          all.length ? (
            <Rows>
              {all.map((k) => (
                <Row
                  key={k.id}
                  media={<KeyRound />}
                  title={k.name}
                  description={`${used(k.used)} · ${k.expires === null ? "Does not end" : `Ends ${date(k.expires)}`}`}
                  actions={
                    <Button size="sm" variant="secondary" onClick={() => setOpen(k)}>
                      Revoke
                    </Button>
                  }
                />
              ))}
            </Rows>
          ) : (
            <EmptyState icon={<KeyRound />} title="No keys yet" action={add} />
          )
        }
      </Loaded>
      {open === "new" ? <NewKey onClose={close} /> : null}
      {typeof open === "object" ? (
        <AskDialog title={`Revoke “${open.name}”?`} submit="Revoke" onClose={close} run={() => call("kernel.api_key.revoke", { key: open.id }, me.workspace)}>
          Scripts that use it stop working right away.
        </AskDialog>
      ) : null}
    </>
  );
}

function NewKey({ onClose }: { onClose: () => void }) {
  const { me } = useHere();
  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const create = useAction<void, { key: string }>(() => call("kernel.api_key.create", { name: name.trim(), days: days ? Number(days) : null }, me.workspace));
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="New API key"
      submitLabel="Create"
      cancelLabel={create.data ? "Close" : "Cancel"}
      hideSubmit={!!create.data}
      busy={create.isPending}
      submitDisabled={!name.trim()}
      error={create.error && messageOf(create.error)}
      onSubmit={() => create.mutate()}
    >
      {create.data ? (
        <>
          <Text variant="muted">Copy it now. It is not shown again.</Text>
          <CopyField label="API key" value={create.data.key} />
        </>
      ) : (
        <>
          <Field label="Name" hint="Where you use it, e.g. “Backup script”">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
          </Field>
          <Field label="Ends after">
            <Select value={days} onValueChange={setDays} options={[["", "Never"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"]].map(([value, label]) => ({ value: value!, label }))} />
          </Field>
        </>
      )}
    </FormDialog>
  );
}
