import { Alert, Button, CodeField, Disclosure, Field, FormDialog, IconButton, Input, SchemaForm, Select, Stack, Switch, Text, type JsonSchema } from "@twodb/blocks";
import { X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Does, Step } from "../api/kinetic.ts";
import { chosen, NO_ID } from "../lib/ids.ts";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useRead } from "../parts/data.ts";
import { AddOne, Check, Count, CredentialSelect, FieldsEditor, JsonValue, Model, One, PairList, Seconds, SecretList, Several, useAround, useWrong, Words } from "./fields.tsx";
import { PLUGINS } from "./looks.tsx";

type Of<K extends Does["kind"]> = Extract<Does, { kind: K }>;
interface Props<K extends Does["kind"] = Does["kind"]> {
  does: Of<K>;
  onChange: (does: Does) => void;
}
/** What the step does. Each kind has its own fields. */
export function StepSettings({ step, onChange }: { step: Step; onChange: (does: Does) => void }) {
  const d = step.does;
  switch (d.kind) {
    case "action":
      return <Action does={d} onChange={onChange} />;
    case "http":
      return <Http does={d} onChange={onChange} />;
    case "set":
      return <Values label="Values" field="values" value={d.values} onChange={(values) => onChange({ ...d, values: values as never })} hint="Later steps read them, such as {{ steps.name.field }}." />;
    case "if":
      return <Words label="Condition" field="test" required value={d.test} font="mono" placeholder="{{ trigger.amount > 100 }}" onChange={(test) => onChange({ ...d, test })} hint="True leads to one way, false to the other." />;
    case "switch":
      return <Switches does={d} onChange={onChange} />;
    case "for_each":
      return <ForEach does={d} onChange={onChange} />;
    case "merge":
      return (
        <Field label="Result" hint="It waits until all ways before it are over. Ways that were not taken do not count.">
          <Select value={d.how} disabled={useAround().readOnly} onValueChange={(how) => onChange({ ...d, how: how as "list" })} options={[{ value: "together", label: "An object with a field for each step" }, { value: "first", label: "That of the first way that was taken" }, { value: "list", label: "One list of all" }]} />
        </Field>
      );
    case "wait":
      return <Wait does={d} onChange={onChange} />;
    case "approval":
      return <Approval does={d} onChange={onChange} />;
    case "code":
      return <Code does={d} onChange={onChange} />;
    case "command":
      return <Command does={d} onChange={onChange} />;
    case "ask":
      return <Ask does={d} onChange={onChange} />;
    case "agent":
      return <Agent does={d} onChange={onChange} />;
    case "workflow":
      return <Another does={d} onChange={onChange} />;
    case "fail":
      return <Words label="Message" field="text" required value={d.text} onChange={(text) => onChange({ ...d, text })} hint="The run ends as failed, with this text." />;
  }
}

const NO = {};
function Values({ label, field, value, onChange, hint }: { label: string; field: string; value: unknown; onChange: (value: unknown) => void; hint?: string }) {
  const { suggestions, problems, previews, readOnly } = useAround();
  const errors = useMemo(() => problems.filter((p) => p.field?.startsWith(field)).map((p) => ({ path: p.field!, text: p.text, hint: !p.stops })), [problems, field]);
  const plain = typeof value === "object" && value !== null && !Array.isArray(value);
  return (
    <Field label={label} hint={hint} role="group" aria-label={label}>
      <SchemaForm schema={plain ? { type: "object", additionalProperties: {} } : {}} value={value} onChange={(v) => onChange(v ?? NO)} path={field} errors={errors} previews={previews} suggestions={suggestions} disabled={readOnly} />
    </Field>
  );
}
function Action({ does: d, onChange }: Props<"action">) {
  const { catalog } = useKinetic();
  const host = useHost();
  const { suggestions, problems, previews, readOnly } = useAround();
  const action = catalog.actions.find((a) => a.name === d.action);
  const errors = useMemo(() => problems.filter((p) => p.field?.startsWith("input")).map((p) => ({ path: p.field!, text: p.text, hint: !p.stops })), [problems]);
  const groups = [...new Set(catalog.actions.map((a) => a.plugin))].map((p) => ({ label: PLUGINS[p]?.label ?? p, options: catalog.actions.filter((a) => a.plugin === p && (a.enabled || a.name === d.action)).map((a) => ({ value: a.name, label: a.title, text: `${a.title} ${PLUGINS[p]?.label ?? p}`, icon: PLUGINS[p]?.icon })) }));
  return (
    <>
      <Field label="Action" error={useWrong("action").error} hint={action?.about}>
        <Select searchable value={d.action} disabled={readOnly} placeholder="Choose an action" onValueChange={(a) => onChange({ ...d, action: a })} options={groups.filter((g) => g.options.length)} />
      </Field>
      {action && !action.enabled ? <Alert tone="warning">This part of TwoDB is not on this server.</Alert> : null}
      {action ? (
        <SchemaForm
          key={action.name}
          schema={action.input as JsonSchema}
          value={d.input}
          onChange={(input) => onChange({ ...d, input: input as never })}
          path="input"
          errors={errors}
          previews={previews}
          suggestions={suggestions}
          optional="folded"
          disabled={readOnly}
          choices={{ fields: action.choices, load: (field, search) => host.call("kinetic.choices", { action: action.name, field, input: d.input, search }) as Promise<{ value: unknown; name: string }[]> }}
        />
      ) : null}
      {action && !action.safe ? <Text type="caption">If the server stops in the middle of this step, it is done again. So it can happen twice.</Text> : null}
    </>
  );
}
const BODIES = ["POST", "PUT", "PATCH", "DELETE"];
function Http({ does: d, onChange }: Props<"http">) {
  const { readOnly } = useAround();
  const [raw, setRaw] = useState(typeof d.body === "string");
  return (
    <>
      <Stack direction="row" gap="sm" align="start">
        <Field label="Method" error={useWrong("method").error}>
          <Select span="xs" value={d.method} disabled={readOnly} onValueChange={(method) => onChange({ ...d, method })} options={["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((m) => ({ value: m, label: m }))} />
        </Field>
        <Stack grow>
          <Words label="Address" field="url" required font="mono" value={d.url} placeholder="https://api.example.com/things" onChange={(url) => onChange({ ...d, url })} />
        </Stack>
      </Stack>
      <CredentialSelect label="Credential" value={d.credential} onChange={(credential) => onChange({ ...d, credential: credential as never })} hint="It is only sent to the servers that it is for." />
      <PairList label="In the address" field="query" add="Add a parameter" value={d.query} onChange={(query) => onChange({ ...d, query })} />
      <PairList label="Headers" field="headers" add="Add a header" value={d.headers} onChange={(headers) => onChange({ ...d, headers })} />
      {BODIES.includes(d.method) ? (
        <>
          <Field label="Body">
            <Select
              value={d.body === null ? "none" : raw ? "text" : "json"}
              disabled={readOnly}
              onValueChange={(v) => (setRaw(v === "text"), onChange({ ...d, body: (v === "none" ? null : v === "text" ? "" : {}) as never }))}
              options={[{ value: "none", label: "None" }, { value: "json", label: "JSON" }, { value: "text", label: "Text" }]}
            />
          </Field>
          {d.body === null ? null : raw ? <Words label="Text of the body" field="body" lines="several" value={typeof d.body === "string" ? d.body : ""} onChange={(body) => onChange({ ...d, body: body as never })} /> : <JsonValue label="JSON of the body" field="body" value={d.body} onChange={(body) => onChange({ ...d, body: (body ?? {}) as never })} />}
        </>
      ) : null}
      <Check label="Other answers than 2xx are fine too" on={d.any_status} onChange={(any_status) => onChange({ ...d, any_status })} />
    </>
  );
}
function Switches({ does: d, onChange }: Props<"switch">) {
  const { readOnly } = useAround();
  const wrong = useWrong("cases");
  const set = (i: number, c: Partial<(typeof d.cases)[number]>) => onChange({ ...d, cases: d.cases.map((o, n) => (n === i ? { ...o, ...c } : o)) });
  return (
    <Field label="Cases" role="group" aria-label="Cases" error={wrong.error} hint="The first one that is true is taken, otherwise the way “otherwise”.">
      <Stack gap="md">
        {d.cases.map((c, i) => (
          <Stack key={i} direction="row" gap="xs" align="start">
            <Stack grow gap="xs">
              <Input aria-label={`Name of case ${i + 1}`} value={c.name} disabled={readOnly} onChange={(e) => set(i, { name: e.target.value })} />
              <Words label={`Condition of ${c.name || `case ${i + 1}`}`} field={`cases.${i}`} font="mono" value={c.test} placeholder="{{ trigger.kind == 'bug' }}" onChange={(test) => set(i, { test })} />
            </Stack>
            <IconButton label={`Remove ${c.name || "this case"}`} disabled={readOnly || d.cases.length < 2} onClick={() => onChange({ ...d, cases: d.cases.filter((_, n) => n !== i) })}>
              <X />
            </IconButton>
          </Stack>
        ))}
        <AddOne disabled={readOnly} onClick={() => onChange({ ...d, cases: [...d.cases, { name: `case ${d.cases.length + 1}`, test: "" }] })}>
          Add a case
        </AddOne>
      </Stack>
    </Field>
  );
}
function ForEach({ does: d, onChange }: Props<"for_each">) {
  const around = useAround();
  return (
    <>
      <Words label="List" field="list" required value={d.list} placeholder="{{ steps.find.items }}" onChange={(list) => onChange({ ...d, list })} hint="The steps inside are done for each entry. They read it as {{ entry }}, and its number as {{ round }}." />
      <Count label="At the same time" field="at_once" value={d.at_once} least={1} most={10} onChange={(at_once) => onChange({ ...d, at_once })} hint="So many rounds can run at once." />
      <Words label="Result of each round" field="result" value={d.result ?? ""} onChange={(r) => onChange({ ...d, result: r || null })} hint="The loop gives a list of these. If it is empty, it is what the last steps in it give." />
      {around.readOnly ? null : <Text type="caption">Drag a step without lines into the frame, or drop a new one there.</Text>}
    </>
  );
}
function Wait({ does: d, onChange }: Props<"wait">) {
  const { readOnly } = useAround();
  const { catalog } = useKinetic();
  const u = d.until;
  return (
    <>
      <Field label="Until">
        <Select
          value={u.kind}
          disabled={readOnly}
          onValueChange={(k) => onChange({ ...d, until: k === "seconds" ? { kind: "seconds", seconds: "60" } : k === "time" ? { kind: "time", at: "" } : { kind: "event", event: "", when: null, seconds: 86400 as never } })}
          options={[{ value: "seconds", label: "Some time is over" }, { value: "time", label: "A date and time" }, { value: "event", label: "Something happens" }]}
        />
      </Field>
      {u.kind === "seconds" ? <Words label="Seconds" field="seconds" required value={u.seconds} onChange={(seconds) => onChange({ ...d, until: { ...u, seconds } })} hint="An hour is 3600, a day 86400." /> : null}
      {u.kind === "time" ? <Words label="Time" field="at" required value={u.at} placeholder="2026-12-31T18:00:00+05:30" onChange={(at) => onChange({ ...d, until: { ...u, at } })} /> : null}
      {u.kind === "event" ? (
        <>
          <Field label="Event" error={useEventWrong()} hint={catalog.events.find((e) => e.name === u.event)?.about}>
            <Select searchable value={u.event} placeholder="Choose an event" disabled={readOnly} onValueChange={(event) => onChange({ ...d, until: { ...u, event } })} options={catalog.events.filter((e) => e.enabled || e.name === u.event).map((e) => ({ value: e.name, label: e.title, text: `${e.title} ${PLUGINS[e.plugin]?.label ?? e.plugin}`, icon: PLUGINS[e.plugin]?.icon }))} />
          </Field>
          <Words label="Only if" field="when" font="mono" value={u.when ?? ""} placeholder="{{ event.ticket.id == steps.create.id }}" onChange={(w) => onChange({ ...d, until: { ...u, when: w || null } })} hint="Without it, any such event counts. What happened is called event here." />
          <Seconds label="At most" field="seconds" value={Number(u.seconds)} onChange={(s) => s && onChange({ ...d, until: { ...u, seconds: s as never } })} units={["min", "h", "d"]} hint="Then it goes on with the way “no answer”." />
        </>
      ) : null}
    </>
  );
}
const useEventWrong = () => useWrong("event").error;
function Approval({ does: d, onChange }: Props<"approval">) {
  const { people } = useKinetic();
  const { readOnly } = useAround();
  const [ends, setEnds] = useState(d.seconds !== null);
  return (
    <>
      <Words label="Question" field="text" required lines="several" value={d.text} onChange={(text) => onChange({ ...d, text })} hint="Markdown works. Everybody in the workspace may answer, and the first answer counts." />
      <Field label="Who gets a notice" role="group" aria-label="Who gets a notice">
        <Stack gap="xs">
          {people.map((p) => (
            <Check key={p.user} label={p.name} on={d.tell.includes(p.user)} onChange={(on) => onChange({ ...d, tell: on ? [...d.tell, p.user] : d.tell.filter((u) => u !== p.user) })} />
          ))}
        </Stack>
      </Field>
      <Stack direction="row" gap="sm" align="center">
        <Switch aria-label="Stop waiting after some time" checked={ends} disabled={readOnly} onCheckedChange={(on) => (setEnds(on), onChange({ ...d, seconds: (on ? 86400 : null) as never }))} />
        <Text>Stop waiting after some time</Text>
      </Stack>
      {ends ? <Seconds label="At most" value={d.seconds === null ? 86400 : Number(d.seconds)} onChange={(s) => s && onChange({ ...d, seconds: s as never })} units={["min", "h", "d"]} hint="Then it goes on with the way “no answer”." /> : null}
    </>
  );
}
function Machine({ value, onChange, field = "machine" }: { value: string | null; onChange: (id: string | null) => void; field?: string }) {
  return <One label="Machine" field={field} what="kinetic.machines" optional value={value} onChange={onChange} hint="Without one, the machine in the settings of the workflow." />;
}
function Code({ does: d, onChange }: Props<"code">) {
  const { readOnly } = useAround();
  const wrong = useWrong("code");
  const [large, setLarge] = useState(false);
  const editor = (height: "md" | "lg") => <CodeField label="Code" language="javascript" height={height} readOnly={readOnly} value={d.code} onChange={(code) => onChange({ ...d, code })} error={wrong.error} hint="JavaScript on Node. It gets input, and what it returns is the result. console.log is kept too." />;
  return (
    <>
      {large ? null : editor("md")}
      <Button variant="secondary" size="sm" onClick={() => setLarge(true)}>
        Write in a large window
      </Button>
      {large ? (
        <FormDialog open size="xl" title="Code" submitLabel="Done" onSubmit={() => setLarge(false)} onOpenChange={() => setLarge(false)}>
          {editor("lg")}
        </FormDialog>
      ) : null}
      <Values label="Input" field="input" value={d.input} onChange={(input) => onChange({ ...d, input: input as never })} hint="What the code gets as input." />
      <SecretList value={d.secrets} onChange={(secrets) => onChange({ ...d, secrets: secrets as never })} />
      <Machine value={d.machine} onChange={(machine) => onChange({ ...d, machine: machine as never })} />
    </>
  );
}
function Command({ does: d, onChange }: Props<"command">) {
  const { readOnly } = useAround();
  const wrong = useWrong("command");
  return (
    <>
      <CodeField label="Command" language="shell" height="auto" readOnly={readOnly} value={d.command} onChange={(command) => onChange({ ...d, command })} error={wrong.error} hint={wrong.hint ?? 'Bash. Write values as variables, such as "$TITLE". The result has code and output.'} />
      <PairList label="Variables" field="env" add="Add a variable" value={d.env} onChange={(env) => onChange({ ...d, env })} />
      <SecretList value={d.secrets} onChange={(secrets) => onChange({ ...d, secrets: secrets as never })} />
      <Words label="Folder" field="folder" font="mono" value={d.folder} placeholder="~" onChange={(folder) => onChange({ ...d, folder })} />
      <Machine value={d.machine} onChange={(machine) => onChange({ ...d, machine: machine as never })} />
    </>
  );
}
const ANSWER = "With fields, later steps can use each of them. Without, the result is a text.";
function Ask({ does: d, onChange }: Props<"ask">) {
  return (
    <>
      <Model value={d.model} onChange={(model) => onChange({ ...d, model })} />
      <Words label="Question" field="prompt" required lines="several" value={d.prompt} onChange={(prompt) => onChange({ ...d, prompt })} />
      <FieldsEditor label="Answer" hint={ANSWER} value={d.answer} onChange={(answer) => onChange({ ...d, answer: answer as never })} />
    </>
  );
}
function Agent({ does: d, onChange }: Props<"agent">) {
  const { catalog } = useKinetic();
  const { readOnly } = useAround();
  const t = d.tools;
  const tools = (c: Partial<typeof t>) => onChange({ ...d, tools: { ...t, ...c } });
  return (
    <>
      <Model value={d.model} onChange={(model) => onChange({ ...d, model })} />
      <Words label="Task" field="prompt" required lines="several" value={d.prompt} onChange={(prompt) => onChange({ ...d, prompt })} />
      <Words label="Instructions" field="instructions" lines="several" value={d.instructions} onChange={(instructions) => onChange({ ...d, instructions })} hint="How it should work. Nobody can answer questions while it does." />
      <Disclosure label="Tools" defaultOpen>
        <Field label="Actions it may use" role="group" aria-label="Actions it may use" error={useWrong("tools.actions").error} hint="They have the access of whoever publishes the workflow.">
          <Stack gap="xs">
            {catalog.actions
              .filter((a) => a.enabled || t.actions.includes(a.name))
              .map((a) => (
                <Check key={a.name} label={`${PLUGINS[a.plugin]?.label ?? a.plugin}: ${a.title}`} on={t.actions.includes(a.name)} onChange={(on) => tools({ actions: on ? [...t.actions, a.name] : t.actions.filter((x) => x !== a.name) })} />
              ))}
          </Stack>
        </Field>
        <Several label="MCP servers" field="tools.mcp_servers" what="kinetic.mcp_servers" values={t.mcp_servers} onChange={(v) => tools({ mcp_servers: v as never })} hint="From the list in Decode. Only those with an address." />
        <Several label="Skills" field="tools.skills" what="kinetic.skills" values={t.skills} onChange={(v) => tools({ skills: v as never })} hint="From the list in Decode." />
        <Stack direction="row" gap="sm" align="center">
          <Switch aria-label="Commands on a machine" checked={t.commands} disabled={readOnly} onCheckedChange={(commands) => tools({ commands })} />
          <Text>Commands on a machine, which also reach its files</Text>
        </Stack>
        {t.commands ? (
          <>
            <Machine value={t.machine} onChange={(machine) => tools({ machine: machine as never })} field="tools.machine" />
            <Words label="Folder" field="tools.folder" font="mono" value={t.folder} placeholder="~" onChange={(folder) => tools({ folder })} />
          </>
        ) : null}
      </Disclosure>
      <FieldsEditor label="Result" hint={ANSWER} value={d.answer} onChange={(answer) => onChange({ ...d, answer: answer as never })} />
      <Count label="Most rounds" field="rounds" value={d.rounds} least={1} most={100} onChange={(rounds) => onChange({ ...d, rounds })} hint="Each round is a question to the model, and costs." />
    </>
  );
}
function Another({ does: d, onChange }: Props<"workflow">) {
  const { readOnly, problems, suggestions, previews } = useAround();
  const target = useRead("workflow", "kinetic.workflow.get", { id: d.workflow }, !!chosen(d.workflow));
  const on = target.data?.graph.triggers.find((t) => t.on.kind === "call")?.on;
  const wants = on?.kind === "call" ? on.input : null;
  return (
    <>
      <One label="Workflow" field="workflow" what="kinetic.workflows" value={d.workflow} onChange={(w) => onChange({ ...d, workflow: (w ?? NO_ID) as never })} hint="Only published ones." />
      {wants ? (
        <SchemaForm schema={wants as JsonSchema} value={d.input} onChange={(input) => onChange({ ...d, input: input as never })} path="input" errors={problems.filter((p) => p.field?.startsWith("input")).map((p) => ({ path: p.field!, text: p.text, hint: !p.stops }))} suggestions={suggestions} previews={previews} disabled={readOnly} />
      ) : (
        <Values label="Input" field="input" value={d.input} onChange={(input) => onChange({ ...d, input: input as never })} hint="The other workflow reads it as {{ trigger }}." />
      )}
      <Check label="Wait until it is done, and take its result" on={d.wait} onChange={(wait) => onChange({ ...d, wait })} />
    </>
  );
}

/** What all steps have: time, tries, and what happens after an error. */
export function StepRules({ step, onChange }: { step: Step; onChange: (change: Partial<Step>) => void }) {
  const { readOnly } = useAround();
  const failed = step.if_failed;
  return (
    <Disclosure label="Errors and time" defaultOpen={failed !== "stop" || step.tries > 0 || step.time_limit !== null}>
      <Count label="Try again" field="tries" value={step.tries} most={20} onChange={(tries) => onChange({ tries })} hint="So often after an error, each time after a longer wait." />
      <Field label="If it fails">
        <Select value={failed} disabled={readOnly} onValueChange={(v) => onChange({ if_failed: v as Step["if_failed"] })} options={[{ value: "stop", label: "End the run" }, { value: "go_on", label: "Go on as if nothing happened" }, { value: "other_way", label: "Go another way" }]} />
      </Field>
      <Seconds label="Time limit" field="time_limit" optional value={step.time_limit} onChange={(time_limit) => onChange({ time_limit })} />
    </Disclosure>
  );
}
