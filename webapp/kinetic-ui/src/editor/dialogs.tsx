import { Loaded, messageOf } from "@twodb/app-kit";
import { Alert, Badge, Button, Field, FormDialog, JsonView, OpenRow, OpenRows, SchemaForm, Select, Stack, Text, Textarea, type JsonSchema } from "@twodb/blocks";
import { useState } from "react";
import type { Graph, Problem, Rules, Trigger, WorkflowInfo } from "../api/kinetic.ts";
import { changesOf } from "../lib/diff.ts";
import type { Content } from "../lib/draft.ts";
import { useKinetic } from "../parts/context.tsx";
import { useAction, useHost, useRead } from "../parts/data.ts";
import { Check, Count, JsonValue, One, Seconds } from "./fields.tsx";
import { nameOfTrigger } from "./looks.tsx";

const TONES = { new: "success", changed: "info", gone: "danger" } as const;
const WORDS = { new: "New", changed: "Changed", gone: "Deleted" } as const;

/** What changes, and whose access it uses from now on. */
export function PublishDialog({ info, content, revision, problems, onShow, onDone, onClose }: { info: WorkflowInfo; content: Content; revision: number; problems: Problem[]; onShow: (step: string) => void; onDone: (info: WorkflowInfo) => void; onClose: () => void }) {
  const host = useHost();
  const { me, nameOf, catalog } = useKinetic();
  const [note, setNote] = useState("");
  const versions = useRead("workflow", "kinetic.version.list", { workflow: info.id }, info.version !== null);
  const last = versions.data?.[0];
  const before = useRead("value", "kinetic.version.get", { id: last?.id as never }, !!last);
  const publish = useAction(() => host.call("kinetic.workflow.publish", { id: info.id, revision, note: note.trim() }), ["start"], (r) => onDone(r));
  const ready = info.version === null || !!before.data;
  const changes = ready ? changesOf(before.data, content, (t) => nameOfTrigger(t, catalog)) : [];
  const stops = problems.filter((p) => p.stops);
  const nameOfPart = (id: string) => content.graph.steps.find((s) => s.id === id)?.name ?? "Trigger";
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={info.version ? `Publish version ${info.version + 1}` : "Publish"} submitLabel="Publish" busy={publish.isPending} submitDisabled={stops.length > 0 || !ready} error={publish.error && messageOf(publish.error)} onSubmit={() => publish.mutate()}>
      {stops.length ? (
        <Alert tone="danger" icon title="This has to be solved first">
          <Stack gap="xs">
            {stops.map((p, i) => (
              <Stack key={i} direction="row" gap="xs" align="center" wrap>
                {p.step ? (
                  <Button variant="link" size="xs" onClick={() => onShow(p.step!)}>
                    {nameOfPart(p.step)}
                  </Button>
                ) : null}
                <Text as="span">{p.text}</Text>
              </Stack>
            ))}
          </Stack>
        </Alert>
      ) : null}
      <Alert tone={info.runs_as && info.runs_as !== me.user ? "warning" : "info"} icon title="From now on it runs with your access">
        {info.runs_as && info.runs_as !== me.user ? `Until now it had the access of ${nameOf(info.runs_as)}, who gets a notice. ` : ""}
        It can do what you can do, and see what you can see. All members can look at its runs with all their data.
      </Alert>
      <Field label="What changes" role="group" aria-label="What changes">
        {!ready ? (
          <Text type="body-muted">Loading…</Text>
        ) : changes.length ? (
          <Stack gap="xs">
            {changes.map((c, i) => (
              <Stack key={i} direction="row" gap="sm" align="center" wrap>
                <Badge size="sm" tone={TONES[c.what]}>
                  {WORDS[c.what]}
                </Badge>
                <Text as="span">{c.name}</Text>
                {c.about ? <Text as="span" type="caption">{c.about}</Text> : null}
              </Stack>
            ))}
          </Stack>
        ) : (
          <Text type="body-muted">Nothing but places on the canvas.</Text>
        )}
      </Field>
      <Field label="Note" hint="Optional. It is shown in the list of versions.">
        <Textarea rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export function VersionsDialog({ info, readOnly, onRestore, onClose }: { info: WorkflowInfo; readOnly: boolean; onRestore: (id: string, number: number) => Promise<void>; onClose: () => void }) {
  const { nameOf, shows } = useKinetic();
  const all = useRead("workflow", "kinetic.version.list", { workflow: info.id });
  const [chosen, setChosen] = useState<string>();
  const version = all.data?.find((v) => v.id === chosen);
  const restore = useAction(() => onRestore(version!.id, version!.number), [], onClose);
  const details = useRead("value", "kinetic.version.get", { id: chosen as never }, !!chosen);
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title="Versions" description="Bringing one back changes the draft. It has to be published again." submitLabel={version ? `Bring back version ${version.number}` : "Bring back"} submitDisabled={!version} hideSubmit={readOnly} busy={restore.isPending} error={restore.error && messageOf(restore.error)} onSubmit={() => restore.mutate()}>
      <Loaded of={all}>
        {(list) =>
          list.length ? (
            <OpenRows label="Versions">
              {list.map((v) => (
                <OpenRow key={v.id} title={`Version ${v.number}`} description={[nameOf(v.by), v.note].filter(Boolean).join(" \u00b7 ")} time={shows.full(Number(v.at))} active={v.id === chosen} actions={v.number === info.version ? <Badge size="sm" tone="success">Published</Badge> : undefined} onOpen={() => setChosen(v.id)} />
              ))}
            </OpenRows>
          ) : (
            <Text type="body-muted">It was never published.</Text>
          )
        }
      </Loaded>
      {version && details.data ? <JsonView label={`Version ${version.number}`} value={{ steps: Object.fromEntries(details.data.graph.steps.map((s) => [s.name, s.does])), triggers: details.data.graph.triggers.map((t) => t.on), settings: details.data.rules }} height="limited" levels={2} /> : null}
    </FormDialog>
  );
}

/** Settings of the whole workflow. They belong to the draft too. */
export function RulesDialog({ rules, readOnly, onChange, onClose }: { rules: Rules; readOnly: boolean; onChange: (rules: Rules) => void; onClose: () => void }) {
  const { people } = useKinetic();
  const [r, setR] = useState(rules);
  const set = (c: Partial<Rules>) => setR((old) => ({ ...old, ...c }));
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title="Settings of this workflow" description="They count as soon as it is published." submitLabel="Done" hideSubmit={readOnly} onSubmit={() => (onChange(r), onClose())}>
      <One label="Machine" field="" optional what="kinetic.machines" value={r.machine} onChange={(m) => set({ machine: m as never })} hint="For code and commands, unless a step has its own." />
      <Seconds label="Wait for a machine that is offline" value={r.machine_wait || null} onChange={(s) => set({ machine_wait: s ?? 0 })} units={["min", "h", "d"]} hint="At most 7 days. Then the step fails." />
      <Count label="Runs at the same time" value={r.at_once} least={1} most={20} onChange={(at_once) => set({ at_once })} />
      <Field label="If there are more">
        <Select value={r.too_many} onValueChange={(v) => set({ too_many: v as Rules["too_many"] })} options={[{ value: "wait", label: "They wait in line" }, { value: "leave_out", label: "They are left out" }]} />
      </Field>
      <Seconds label="Time limit of a run" value={Number(r.time_limit)} onChange={(s) => s && set({ time_limit: s as never })} units={["min", "h", "d"]} hint="Waiting counts too. At most 90 days." />
      <Count label="Keep runs for" value={r.keep} least={1} most={365} onChange={(keep) => set({ keep })} hint="Days." />
      <Field label="Who gets a notice if a run fails" role="group" aria-label="Who gets a notice if a run fails">
        <Stack gap="xs">
          {people.map((p) => (
            <Check key={p.user} label={p.name} on={r.if_failed.push.includes(p.user)} onChange={(on) => set({ if_failed: { ...r.if_failed, push: on ? [...r.if_failed.push, p.user] : r.if_failed.push.filter((u) => u !== p.user) } })} />
          ))}
        </Stack>
      </Field>
      <One label="Chat for failed runs" field="" optional what="kinetic.chats" value={r.if_failed.chat} onChange={(chat) => set({ if_failed: { ...r.if_failed, chat: chat as never } })} hint="A message in Cord." />
    </FormDialog>
  );
}

/** What a run gets as `trigger`. */
export function InputDialog({ trigger, draft, start, onStart, onClose }: { trigger: Trigger; draft: boolean; start?: unknown; onStart: (input: unknown) => Promise<unknown>; onClose: () => void }) {
  const wants = trigger.on.kind === "call" ? trigger.on.input : null;
  const [value, setValue] = useState<unknown>(start ?? (wants ? {} : null));
  const run = useAction(() => onStart(value), [], onClose);
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={draft ? "Run the draft" : "Run"} description={draft ? "It really does everything, with your access. Only you see this run." : "It runs with the access of whoever published it."} submitLabel="Run" busy={run.isPending} error={run.error && messageOf(run.error)} onSubmit={() => run.mutate()}>
      {wants ? <SchemaForm schema={wants as JsonSchema} value={value} onChange={setValue} /> : <JsonValue label="What started it" value={value} onChange={setValue} hint="JSON. Steps read it as {{ trigger }}. It can be empty." />}
    </FormDialog>
  );
}
/** Data that a step gives in tests, instead of being done. */
export function PinDialog({ name, value, onSave, onClose }: { name: string; value: unknown; onSave: (value: unknown) => Promise<unknown>; onClose: () => void }) {
  const [now, setNow] = useState(value);
  const save = useAction(() => onSave(now), [], onClose);
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={`Pinned data of ${name}`} description="Runs of the draft take this instead of doing the step. Published runs never do. All members can see it." submitLabel="Pin" busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate()}>
      <JsonValue label="Data" value={now} onChange={setNow} height="md" />
    </FormDialog>
  );
}
export const triggerForHand = (g: Graph) => g.triggers.find((t) => t.on.kind === "call") ?? g.triggers[0];
