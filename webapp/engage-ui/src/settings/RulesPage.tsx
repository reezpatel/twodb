import { Button, EmptyState, Field, FormDialog, IconButton, Input, PageHeader, Row, Rows, Select, Stack, Switch, Text } from "@twodb/blocks";
import { Filter, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import type { Action, Condition, Field as Where, LabelRow, RuleRow } from "../api/engage.ts";
import { messageOf } from "../host.ts";
import { newId } from "../lib/ids.ts";
import { tree } from "../lib/threads.ts";
import { useEngage } from "../parts/context.tsx";
import { useAction, useQuickAction, useRead } from "../parts/data.ts";
import { AskDialog } from "../parts/dialogs.tsx";
import { Loaded } from "../parts/Loaded.tsx";

const WHERE: Record<Where, string> = { From: "Sender", To: "Recipient", Subject: "Subject", Text: "Text", HasFile: "Has a file" };
const DO: Record<Exclude<Action, object>, string> = { Archive: "Archive", Trash: "Trash", Spam: "Spam", Star: "Star", MarkRead: "Mark as read", Mute: "Mute" };

function describe(r: RuleRow, labels: LabelRow[]) {
  const when = r.conditions.map((c) => (c.field === "HasFile" ? "it has a file" : `${WHERE[c.field].toLowerCase()} has “${c.has}”`)).join(" and ");
  const what = r.actions.map((a) => (typeof a === "string" ? DO[a].toLowerCase() : `label “${labels.find((l) => l.id === a.Label.label)?.name ?? "deleted"}”`)).join(", ");
  return `If ${when}: ${what}`;
}

export function RulesPage() {
  const { host, start } = useEngage();
  const rules = useRead("settings", "engage.rule.list", {});
  const [edit, setEdit] = useState<RuleRow | "new">();
  const [remove, setRemove] = useState<RuleRow>();
  const [run, setRun] = useState<RuleRow>();
  const toggle = useQuickAction((r: RuleRow) => host.call("engage.rule.save", { rule: { ...r, active: !r.active } }), ["settings"]);
  return (
    <>
      <PageHeader
        title="Rules"
        description="What happens with new mail by itself."
        actions={
          <Button onClick={() => setEdit("new")}>
            <Plus /> New rule
          </Button>
        }
      />
      <Loaded of={rules}>
        {(all) =>
          all.length ? (
            <Rows>
              {[...all].sort((a, b) => a.position - b.position).map((r) => (
                <Row
                  key={r.id}
                  title={r.name}
                  description={`${describe(r, start.labels)}${r.account_id ? ` · only ${start.accounts.find((a) => a.id === r.account_id)?.address ?? "a removed account"}` : ""}`}
                  actions={
                    <>
                      <IconButton label={`Run ${r.name} for old mail`} onClick={() => setRun(r)}>
                        <Play />
                      </IconButton>
                      <IconButton label={`Edit ${r.name}`} onClick={() => setEdit(r)}>
                        <Pencil />
                      </IconButton>
                      <IconButton label={`Delete ${r.name}`} variant="danger" onClick={() => setRemove(r)}>
                        <Trash2 />
                      </IconButton>
                      <Switch size="sm" aria-label={r.name} checked={r.active} onCheckedChange={() => toggle.run(r)} />
                    </>
                  }
                />
              ))}
            </Rows>
          ) : (
            <EmptyState icon={<Filter />} title="No rules yet" />
          )
        }
      </Loaded>
      {edit ? <EditRule of={edit === "new" ? undefined : edit} position={Math.max(0, ...(rules.data ?? []).map((r) => r.position)) + 1} onClose={() => setEdit(undefined)} /> : null}
      {run ? (
        <AskDialog title={`Run “${run.name}” for old mail?`} submit="Run" danger={false} areas={["mail"]} onClose={() => setRun(undefined)} run={() => host.call("engage.rule.run", { id: run.id })} done="It is running in the background.">
          {describe(run, start.labels)}. This changes all mail that fits, and cannot be undone at once.
        </AskDialog>
      ) : null}
      {remove ? (
        <AskDialog title={`Delete “${remove.name}”?`} submit="Delete" areas={["settings"]} onClose={() => setRemove(undefined)} run={() => host.call("engage.rule.delete", { id: remove.id })} done="The rule was deleted.">
          What it did stays as it is.
        </AskDialog>
      ) : null}
    </>
  );
}

const key = (a: Action) => (typeof a === "string" ? a : `label ${a.Label.label}`);
const action = (k: string): Action => (k.startsWith("label ") ? { Label: { label: k.slice(6) } } : (k as Exclude<Action, object>));

function EditRule({ of: r, position, onClose }: { of?: RuleRow; position: number; onClose: () => void }) {
  const { host, me, start } = useEngage();
  const [name, setName] = useState(r?.name ?? "");
  const [account, setAccount] = useState<string>(r?.account_id ?? "");
  const [conditions, setConditions] = useState<Condition[]>(r?.conditions ?? [{ field: "From", has: "" }]);
  const [actions, setActions] = useState<string[]>(r?.actions.map(key) ?? ["Archive"]);
  const save = useAction(
    () =>
      host.call("engage.rule.save", {
        rule: {
          id: r?.id ?? newId(), owner_id: me.user, account_id: account || null, name: name.trim(), active: r?.active ?? true, position: r?.position ?? position,
          conditions: conditions.map((c) => ({ field: c.field, has: c.field === "HasFile" ? "" : c.has.trim() })), actions: [...new Set(actions)].map(action),
        },
      }),
    ["settings"],
  );
  const set = <T,>(all: T[], i: number, v: T) => all.map((x, n) => (n === i ? v : x));
  const choices = [...Object.entries(DO).map(([value, label]) => ({ value, label })), ...tree(start.labels).map(({ label: l }) => ({ value: `label ${l.id}`, label: `Label “${l.name}”` }))];
  const ready = name.trim() && conditions.length && actions.length && conditions.every((c) => c.field === "HasFile" || c.has.trim());
  return (
    <FormDialog open onOpenChange={onClose} size="lg" title={r ? "Edit rule" : "New rule"} submitLabel={r ? "Save" : "Create"} busy={save.isPending} submitDisabled={!ready} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      <Field label="Name">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
      </Field>
      {start.accounts.length > 1 ? (
        <Field label="Account">
          <Select value={account} onValueChange={setAccount} options={[{ value: "", label: "All accounts" }, ...start.accounts.map((a) => ({ value: a.id, label: a.address }))]} />
        </Field>
      ) : null}
      <Text weight="medium">If all of this is true</Text>
      <Stack gap="sm">
        {conditions.map((c, i) => (
          <Stack key={i} direction="row" gap="sm" align="center">
            <Select aria-label={`Condition ${i + 1}`} span="sm" value={c.field} onValueChange={(f) => setConditions(set(conditions, i, { ...c, field: f as Where }))} options={Object.entries(WHERE).map(([value, label]) => ({ value, label }))} />
            {c.field === "HasFile" ? <Text variant="muted" grow>of any kind</Text> : <Input aria-label={`Text ${i + 1}`} placeholder="has this text" value={c.has} onChange={(e) => setConditions(set(conditions, i, { ...c, has: e.target.value }))} />}
            <IconButton label={`Remove condition ${i + 1}`} disabled={conditions.length === 1} onClick={() => setConditions(conditions.filter((_, n) => n !== i))}>
              <X />
            </IconButton>
          </Stack>
        ))}
        <Stack direction="row">
          <Button type="button" size="sm" variant="quiet" onClick={() => setConditions([...conditions, { field: "Subject", has: "" }])}>
            <Plus /> Condition
          </Button>
        </Stack>
      </Stack>
      <Text weight="medium">Then do this</Text>
      <Stack gap="sm">
        {actions.map((a, i) => (
          <Stack key={i} direction="row" gap="sm" align="center">
            <Select aria-label={`Action ${i + 1}`} value={a} onValueChange={(v) => setActions(set(actions, i, v))} options={choices} />
            <IconButton label={`Remove action ${i + 1}`} disabled={actions.length === 1} onClick={() => setActions(actions.filter((_, n) => n !== i))}>
              <X />
            </IconButton>
          </Stack>
        ))}
        <Stack direction="row">
          <Button type="button" size="sm" variant="quiet" onClick={() => setActions([...actions, choices.find((c) => !actions.includes(c.value))?.value ?? "Star"])}>
            <Plus /> Action
          </Button>
        </Stack>
      </Stack>
    </FormDialog>
  );
}
