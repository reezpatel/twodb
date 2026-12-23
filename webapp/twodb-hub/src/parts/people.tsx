import { CopyField, Field, FormDialog, Input, Select, Text } from "@twodb/blocks";
import { useState } from "react";
import { call, messageOf, type WorkspaceId } from "../api/client.ts";
import { date, useAccount, useAction, useRead } from "./data.ts";

interface To {
  workspace: { id: WorkspaceId; name: string };
  onClose: () => void;
}

/** Makes a link for somebody, with or without an account. */
export function Invite({ workspace, onClose }: To) {
  const [days, setDays] = useState("7");
  const create = useAction<void, { link: string; expires: number }>(() => call("kernel.invite.create", { days: Number(days) }, workspace.id));
  const made = create.data;
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={`Invite to “${workspace.name}”`}
      submitLabel="Create link"
      cancelLabel={made ? "Close" : "Cancel"}
      hideSubmit={!!made}
      busy={create.isPending}
      error={create.error && messageOf(create.error)}
      onSubmit={() => create.mutate()}
    >
      {made ? (
        <>
          <Text variant="muted">Send this link to one person. It works once, until {date(made.expires)}, and is not shown again.</Text>
          <CopyField label="Invite link" value={made.link} />
        </>
      ) : (
        <Field label="Works for" hint="Whoever opens it becomes a member, and can create an account.">
          <Select value={days} onValueChange={setDays} options={[["1", "1 day"], ["7", "7 days"], ["30", "30 days"]].map(([value, label]) => ({ value: value!, label }))} />
        </Field>
      )}
    </FormDialog>
  );
}

/** For the owner: adds somebody who has an account, right away. Super admins choose from a list. */
export function AddPerson({ workspace, onClose }: To) {
  const pick = useAccount().user.super_admin;
  const [who, setWho] = useState("");
  const members = useRead("kernel.members", {}, workspace.id, pick);
  const users = useRead("kernel.admin.users", {}, undefined, pick);
  const free = members.data && users.data?.filter((u) => !u.disabled && !members.data.some((m) => m.user === u.id));
  const add = useAction<void>(() => call("kernel.member.add", { who }, workspace.id), "The person was added.");
  const error = add.error ?? members.error ?? users.error;
  const nobody = pick && free?.length === 0;
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title={`Add to “${workspace.name}”`}
      submitLabel="Add"
      cancelLabel={nobody ? "Close" : "Cancel"}
      hideSubmit={nobody}
      busy={add.isPending}
      submitDisabled={!who.trim()}
      error={error && messageOf(error)}
      onSubmit={() => add.mutate(undefined, { onSuccess: onClose })}
    >
      {nobody ? (
        <Text variant="muted">Everybody with an account on this server is a member already. Send an invite link to somebody new.</Text>
      ) : pick ? (
        <Field label="Person" hint="Everybody with an account on this server. Somebody new needs an invite link.">
          <Select value={who} onValueChange={setWho} placeholder="Choose somebody" searchable={(free?.length ?? 0) > 8} options={(free ?? []).map((u) => ({ value: u.id, label: u.email ? `${u.name} (${u.email})` : u.name }))} />
        </Field>
      ) : (
        <Field label="Email address" hint="Of somebody with an account on this server. Everybody else needs an invite link.">
          <Input type="email" value={who} onChange={(e) => setWho(e.target.value)} autoComplete="off" autoFocus />
        </Field>
      )}
    </FormDialog>
  );
}
