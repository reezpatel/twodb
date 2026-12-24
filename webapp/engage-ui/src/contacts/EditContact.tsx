import { Avatar, Button, Checkbox, Field, FilePicker, FormDialog, IconButton, Input, Label, Select, Stack, Text, Textarea } from "@twodb/blocks";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import type { Contact, ContactValueRow } from "../api/engage.ts";
import { HostError, messageOf } from "../host.ts";
import { newId } from "../lib/ids.ts";
import { useEngage } from "../parts/context.tsx";
import { useAction } from "../parts/data.ts";
import { usePhoto } from "../parts/names.ts";

const KINDS = [{ value: "email", label: "Mail" }, { value: "phone", label: "Phone" }, { value: "address", label: "Address" }, { value: "web", label: "Website" }];
const plain = (kind: string, v: string) => (kind === "phone" ? v.replace(/[^\d+]/g, "") : v.trim().toLowerCase());

export function EditContact({ of: c, onClose, onSaved }: { of?: Contact; onClose: () => void; onSaved?: (id: string) => void }) {
  const { host, me, start } = useEngage();
  const old = c?.contact;
  const [id] = useState(old?.id ?? newId<"ContactRow">());
  const [first, setFirst] = useState(old?.first_name ?? "");
  const [last, setLast] = useState(old?.last_name ?? (old && !old.first_name ? old.name : ""));
  const [company, setCompany] = useState(old?.company ?? "");
  const [job, setJob] = useState(old?.job ?? "");
  const [birthday, setBirthday] = useState(old?.birthday ?? "");
  const [notes, setNotes] = useState(old?.notes ?? "");
  const [account, setAccount] = useState<string>("");
  const [groups, setGroups] = useState<string[]>(c?.groups ?? []);
  const row = (kind: string): ContactValueRow => ({ contact_id: id, id: newId(), kind, label: "", value: "", plain: "" });
  const [values, setValues] = useState<ContactValueRow[]>(() => c?.values ?? [row("email"), row("phone")]);
  const [picture, setPicture] = useState<File | null>();
  const [wrongPicture, setWrongPicture] = useState(false);
  const photo = usePhoto(picture === null ? null : old);
  const name = `${first} ${last}`.trim() || company.trim();
  const put = (i: number, part: Partial<ContactValueRow>) => setValues(values.map((v, n) => (n === i ? { ...v, ...part } : v)));

  const save = useAction(async () => {
    const file = picture ? newId<"File">() : picture === null ? null : (old?.photo ?? null);
    const kept = values.filter((v) => v.value.trim()).map((v) => ({ ...v, value: v.value.trim(), label: v.label.trim(), plain: plain(v.kind, v.value) }));
    const contact: Contact = {
      contact: {
        id, owner_id: old?.owner_id ?? me.user, account_id: old ? old.account_id : account || null, source: old?.source ?? (account ? "account" : "twodb"), name, first_name: first.trim(), last_name: last.trim(),
        company: company.trim(), job: job.trim(), notes, birthday: birthday || null, photo: file, starred: old?.starred ?? false, edited_at: Date.now(),
      },
      values: kept,
      groups,
    };
    await host.call("engage.contact.save", { contact });
    if (!picture) return;
    const place = { table: "engage__contact", key: [id], file: file! };
    await host.sendFile(await host.call("kernel.file.upload_link", { ...place, size: picture.size, kind: picture.type }), picture, () => {});
    await host.call("kernel.file.finish", place);
  }, ["contacts"], c ? "Saved." : "The contact was added.");
  const choose = ([f]: File[]) => {
    const fits = !!f && /^image\/(png|jpeg|webp|gif)$/.test(f.type) && f.size <= 10_000_000;
    if (fits) setPicture(f);
    setWrongPicture(!fits);
  };
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      size="lg"
      title={c ? "Edit contact" : "New contact"}
      submitLabel={c ? "Save" : "Create"}
      busy={save.isPending}
      submitDisabled={!name}
      error={save.error && (save.error instanceof HostError ? messageOf(save.error) : "It could not be saved.")}
      onSubmit={() =>
        save.mutate(undefined, {
          onSuccess: () => {
            onClose();
            onSaved?.(id);
          },
        })
      }
    >
      <Stack direction="row" gap="md" align="center" wrap>
        <Avatar name={name || "?"} src={photo} size="lg" />
        <FilePicker onFiles={choose}>
          {(open) => (
            <Button type="button" size="sm" variant="secondary" onClick={open}>
              {picture ? picture.name : "Choose a photo"}
            </Button>
          )}
        </FilePicker>
        {picture || (old?.photo && picture !== null) ? (
          <Button type="button" size="sm" variant="quiet" onClick={() => setPicture(null)}>
            No photo
          </Button>
        ) : null}
        <Text variant={wrongPicture ? "danger" : "caption"}>JPEG, PNG, WebP or GIF, up to 10 MB</Text>
      </Stack>
      <Field label="First name">
        <Input value={first} onChange={(e) => setFirst(e.target.value)} autoFocus />
      </Field>
      <Field label="Last name">
        <Input value={last} onChange={(e) => setLast(e.target.value)} />
      </Field>
      <Field label="Company">
        <Input value={company} onChange={(e) => setCompany(e.target.value)} />
      </Field>
      <Field label="Job">
        <Input value={job} onChange={(e) => setJob(e.target.value)} />
      </Field>
      <Text>How to reach them</Text>
      <Stack gap="sm">
        {values.map((v, i) => (
          <Stack key={v.id} direction="row" gap="sm" align="center">
            <Select aria-label={`Kind ${i + 1}`} span="xs" value={v.kind} onValueChange={(kind) => put(i, { kind })} options={KINDS} />
            <Input aria-label={`Value ${i + 1}`} value={v.value} placeholder={KINDS.find((k) => k.value === v.kind)?.label} onChange={(e) => put(i, { value: e.target.value })} />
            <Input aria-label={`Label ${i + 1}`} span="xs" value={v.label} placeholder="Work" onChange={(e) => put(i, { label: e.target.value })} />
            <IconButton label={`Remove value ${i + 1}`} onClick={() => setValues(values.filter((_, n) => n !== i))}>
              <X />
            </IconButton>
          </Stack>
        ))}
        <Stack direction="row">
          <Button type="button" size="sm" variant="quiet" onClick={() => setValues([...values, row("email")])}>
            <Plus /> Another
          </Button>
        </Stack>
      </Stack>
      {start.groups.length ? (
        <Stack gap="sm">
          <Text>Groups</Text>
          {start.groups.map((g) => (
            <Stack key={g.id} direction="row" gap="sm" align="center">
              <Checkbox id={`group-${g.id}`} checked={groups.includes(g.id)} onCheckedChange={(on) => setGroups(on ? [...groups, g.id] : groups.filter((x) => x !== g.id))} />
              <Label htmlFor={`group-${g.id}`}>{g.name}</Label>
            </Stack>
          ))}
        </Stack>
      ) : null}
      <Field label="Birthday">
        <Input type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} />
      </Field>
      <Field label="Notes">
        <Textarea density="compact" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      {!c && start.accounts.some((a) => a.contacts) ? (
        <Field label="Keep it" hint="It cannot be moved later.">
          <Select value={account} onValueChange={setAccount} options={[{ value: "", label: "In TwoDB" }, ...start.accounts.filter((a) => a.contacts).map((a) => ({ value: a.id, label: `Also in ${a.address}` }))]} />
        </Field>
      ) : null}
    </FormDialog>
  );
}
