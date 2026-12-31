import { messageOf } from "@twodb/app-kit";
import { Alert, CopyField, Field, FormDialog, IconButton, Input, Label, Select, Stack, Switch, Text } from "@twodb/blocks";
import { Trash2 } from "lucide-react";
import { useId, useState } from "react";
import type { BoardInfo, LinkInfo } from "../api/layers.ts";
import { useLayers } from "../parts/context.tsx";
import { useAction, useHost, useQuickAction, useRead } from "../parts/data.ts";

/** Links with which people without an account look at the board. */
export function ShareDialog({ board, onClose }: { board: BoardInfo; onClose: () => void }) {
  const host = useHost();
  const { me, nameOf, shows } = useLayers();
  const [name, setName] = useState("");
  const [days, setDays] = useState("30");
  const box = useId();
  const links = useRead("links", "layers.link.list", { board: board.id });
  const sharing = useRead("links", "layers.sharing.get", {});
  const make = useAction(() => host.call("layers.link.create", { board: board.id, name, days: days ? Number(days) : null }), ["links", "board", "found"], () => setName(""));
  const remove = useQuickAction((id: LinkInfo["id"]) => host.call("layers.link.remove", { id }), ["links", "board", "found"], "The link does not work any more.");
  const allow = useQuickAction((allowed: boolean) => host.call("layers.sharing.change", { allowed }), ["links", "board", "found"]);
  const off = sharing.data?.allowed === false;
  const problem = make.error ?? links.error ?? sharing.error;
  return (
    <FormDialog
      open
      onOpenChange={onClose}
      title="Share with a link"
      description="Whoever has the link sees this board without an account, also what is added later. They see no comments, changes or names of members, and cannot change anything."
      submitLabel="Make a link"
      cancelLabel="Close"
      busy={make.isPending}
      submitDisabled={off || !sharing.data}
      error={problem && messageOf(problem)}
      onSubmit={() => make.mutate()}
    >
      {off ? <Alert tone="warning">{sharing.data?.can_change ? "Links are switched off for this workspace, so none of them works." : "The owner of this workspace has switched off links."}</Alert> : null}
      {make.data && links.data?.some((l) => l.id === make.data.link.id) ? (
        <Alert tone="success" title="Copy it now, it is shown only once">
          <CopyField label="Link" value={host.addressOf(`shared#${me.workspace}.${make.data.secret}`)} />
        </Alert>
      ) : null}
      {off ? null : (
        <>
          <Stack direction="row" gap="sm" wrap>
            <Stack grow="wide">
              <Field label="For whom">
                <Input placeholder="Only members see this" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
              </Field>
            </Stack>
            <Field label="Ends">
              <Select aria-label="Ends" value={days} onValueChange={setDays} options={[{ value: "7", label: "In a week" }, { value: "30", label: "In 30 days" }, { value: "", label: "Never" }]} />
            </Field>
          </Stack>
        </>
      )}
      {links.data?.length ? (
        <Stack gap="sm" role="list" aria-label="Links that work">
          {links.data.map((l) => (
            <Stack key={l.id} direction="row" gap="sm" align="center" role="listitem">
              <Text grow truncate>
                {l.name || "Without a name"}
              </Text>
              <Text variant="caption">
                {nameOf(l.by)}, {l.until ? `ends ${shows.short(l.until)}` : "never ends"}
              </Text>
              <IconButton label={`Remove the link ${l.name || "without a name"}`} disabled={remove.busy} onClick={() => remove.run(l.id)}>
                <Trash2 />
              </IconButton>
            </Stack>
          ))}
        </Stack>
      ) : null}
      {sharing.data?.can_change ? (
        <Stack direction="row" gap="sm" align="center">
          <Switch id={box} size="sm" checked={sharing.data.allowed} disabled={allow.busy} onCheckedChange={allow.run} />
          <Label htmlFor={box}>Links are allowed in this workspace</Label>
        </Stack>
      ) : null}
    </FormDialog>
  );
}
