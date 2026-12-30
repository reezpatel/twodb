import { X } from "lucide-react";
import { useContext } from "react";
import { Button, ButtonGroup, CopyField, Disclosure, Field, FormDialog, IconButton, Input, SchemaForm, Select, Stack, Text } from "../../src";
import { AddOne, Around, Check, Code, CredentialSelect, FieldsEditor, Json, Lasts, loadChoices, Model, One, PairList, Several, Toggle, useWrong, Words } from "./fields";
import { actions, events, people, previews, suggestions } from "./mock";
import { pluginOf } from "./show";
import type { Does, On, ScreenProps, Step } from "./types";

type Of<K extends Does["kind"]> = Extract<Does, { kind: K }>;
interface Props<K extends Does["kind"]> {
  does: Of<K>;
  set: (change: Partial<Of<K>>) => void;
}
type Dialog = Pick<ScreenProps, "dialog" | "go">;
const ANSWER = "With fields, later steps can use each of them. Without, the result is a text.";

/** What the step does. Each kind has its own fields. */
export function StepSettings({ step, onChange, ...dialog }: { step: Step; onChange: (does: Does) => void } & Dialog) {
  const { readOnly } = useContext(Around);
  const d = step.does;
  const set = (change: object) => onChange({ ...d, ...change } as Does);
  switch (d.kind) {
    case "action":
      return <Action does={d} set={set} />;
    case "http":
      return <Http does={d} set={set} />;
    case "code":
      return <CodeStep does={d} set={set} {...dialog} />;
    case "command":
      return (
        <>
          <Code label="Command" language="shell" value={d.command} onChange={(command) => set({ command })} hint={'Bash. Write values as variables, such as "$TITLE". The result has code and output.'} />
          <PairList label="Variables" add="Add a variable" value={d.env} onChange={(env) => set({ env })} />
          <PairList label="Secrets" secret add="Add a secret" value={d.secrets} onChange={(secrets) => set({ secrets })} hint="Credentials as environment variables. They are never shown in runs." />
          <Words label="Folder" font="mono" value={d.folder} placeholder="~" onChange={(folder) => set({ folder })} />
          <Machine value={d.machine} onChange={(machine) => set({ machine })} />
        </>
      );
    case "ask":
      return (
        <>
          <Model value={d.model} onChange={(model) => set({ model })} />
          <Words label="Question" field="prompt" required lines="several" value={d.prompt} onChange={(prompt) => set({ prompt })} />
          <FieldsEditor label="Answer" hint={ANSWER} value={d.answer} onChange={(answer) => set({ answer })} />
        </>
      );
    case "agent":
      return <Agent does={d} set={set} />;
    case "if":
      return <Words label="Condition" field="test" required font="mono" value={d.test} placeholder="{{ trigger.amount > 100 }}" onChange={(test) => set({ test })} hint="True leads to one way, false to the other." />;
    case "switch":
      return (
        <Field label="Cases" role="group" aria-label="Cases" hint="The first one that is true is taken, otherwise the way “otherwise”.">
          <Stack gap="md">
            {d.cases.map((c, i) => {
              const change = (to: Partial<typeof c>) => set({ cases: d.cases.map((o, n) => (n === i ? { ...o, ...to } : o)) });
              return (
                <Stack key={i} direction="row" gap="xs" align="start">
                  <Stack grow gap="xs">
                    <Input aria-label={`Name of case ${i + 1}`} value={c.name} disabled={readOnly} onChange={(e) => change({ name: e.target.value })} />
                    <Words label={`Condition of ${c.name}`} field={`cases.${i}`} font="mono" value={c.test} placeholder="{{ trigger.kind == 'bug' }}" onChange={(test) => change({ test })} />
                  </Stack>
                  <IconButton label={`Remove ${c.name}`} disabled={readOnly || d.cases.length < 2} onClick={() => set({ cases: d.cases.filter((_, n) => n !== i) })}>
                    <X />
                  </IconButton>
                </Stack>
              );
            })}
            <AddOne onClick={() => set({ cases: [...d.cases, { name: `case ${d.cases.length + 1}`, test: "" }] })}>Add a case</AddOne>
          </Stack>
        </Field>
      );
    case "for_each":
      return (
        <>
          <Words label="List" field="list" required value={d.list} placeholder="{{ steps.find.items }}" onChange={(list) => set({ list })} hint="The steps inside are done for each entry. They read it as {{ entry }}, and its number as {{ round }}." />
          <Count label="At the same time" value={d.at_once} least={1} most={10} hint="So many rounds can run at once." />
          <Words label="Result of each round" value={d.result} onChange={(result) => set({ result })} hint="The loop gives a list of these. If it is empty, it is what the last steps in it give." />
          {readOnly ? null : <Text type="caption">Drag a step without lines into the frame, or drop a new one there.</Text>}
        </>
      );
    case "merge":
      return (
        <Field label="Result" hint="It waits until all ways before it are over. Ways that were not taken do not count.">
          <Select value={d.how} disabled={readOnly} onValueChange={(how) => set({ how })} options={[{ value: "together", label: "An object with a field for each step" }, { value: "first", label: "That of the first way that was taken" }, { value: "list", label: "One list of all" }]} />
        </Field>
      );
    case "wait":
      return (
        <>
          <Field label="Until">
            <Select value={d.until} disabled={readOnly} onValueChange={(until) => set({ until })} options={[{ value: "seconds", label: "Some time is over" }, { value: "time", label: "A date and time" }, { value: "event", label: "Something happens" }]} />
          </Field>
          {d.until === "event" ? (
            <>
              <EventSelect value={d.event} onChange={(event) => set({ event })} />
              <Words label="Only if" font="mono" value={d.value} placeholder="{{ event.ticket.id == steps.create.id }}" onChange={(value) => set({ value })} hint="Without it, any such event counts. What happened is called event here." />
              <Lasts label="At most" count={1} unit="d" hint="Then it goes on with the way “no answer”." />
            </>
          ) : (
            <Words label={d.until === "seconds" ? "Seconds" : "Time"} required value={d.value} placeholder={d.until === "time" ? "2026-12-31T18:00:00+05:30" : "60"} onChange={(value) => set({ value })} hint={d.until === "seconds" ? "An hour is 3600, a day 86400." : undefined} />
          )}
        </>
      );
    case "approval":
      return (
        <>
          <Words label="Question" required lines="several" value={d.text} onChange={(text) => set({ text })} hint="Markdown works. Everybody in the workspace may answer, and the first answer counts." />
          <Tell label="Who gets a notice" on={d.tell} onChange={(tell) => set({ tell })} />
          <Toggle label="Stop waiting after some time" on={d.ends} onChange={(ends) => set({ ends })} />
          {d.ends ? <Lasts label="At most" count={1} unit="d" hint="Then it goes on with the way “no answer”." /> : null}
        </>
      );
    case "workflow":
      return (
        <>
          <One label="Workflow" what="workflow" value={d.workflow} onChange={(workflow) => set({ workflow })} hint="Only published ones." />
          <Json label="Input" value={d.input} onChange={(input) => set({ input })} hint="The other workflow reads it as {{ trigger }}." />
          <Check label="Wait until it is done, and take its result" on={d.wait} onChange={(wait) => set({ wait })} />
        </>
      );
    case "set":
      return <Json label="Values" value={d.values} onChange={(values) => set({ values })} hint="Later steps read them, such as {{ steps.name.field }}." />;
    case "fail":
      return <Words label="Message" required value={d.text} onChange={(text) => set({ text })} hint="The run ends as failed, with this text." />;
  }
}

function Action({ does: d, set }: Props<"action">) {
  const { readOnly, problems, previews: seen } = useContext(Around);
  const action = actions.find((a) => a.id === d.action);
  const plugins = [...new Set(actions.map((a) => a.id.split(".")[0]!))];
  return (
    <>
      <Field label="Action" hint={action?.about}>
        <Select
          searchable
          value={d.action}
          disabled={readOnly}
          placeholder="Choose an action"
          onValueChange={(to) => set({ action: to, input: {} })}
          options={plugins.map((p) => ({ label: pluginOf(p).label, options: actions.filter((a) => a.id.startsWith(`${p}.`)).map((a) => ({ value: a.id, label: a.title, text: `${a.title} ${pluginOf(p).label}`, icon: pluginOf(p).icon })) }))}
        />
      </Field>
      {action ? (
        <SchemaForm
          key={action.id}
          schema={action.schema}
          value={d.input}
          onChange={(input) => set({ input: input as Record<string, unknown> })}
          path="input"
          errors={problems.filter((p) => p.field?.startsWith("input")).map((p) => ({ path: p.field!, text: p.text, hint: !p.stops }))}
          previews={seen ? previews : undefined}
          suggestions={suggestions}
          choices={action.choices ? { fields: action.choices, load: loadChoices } : undefined}
          optional="folded"
          disabled={readOnly}
        />
      ) : null}
    </>
  );
}
function Http({ does: d, set }: Props<"http">) {
  const { readOnly } = useContext(Around);
  return (
    <>
      <Stack direction="row" gap="sm" align="start">
        <Field label="Method">
          <Select aria-label="Method" span="xs" value={d.method} disabled={readOnly} onValueChange={(method) => set({ method })} options={["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].map((m) => ({ value: m, label: m }))} />
        </Field>
        <Stack grow>
          <Words label="Address" required font="mono" value={d.url} placeholder="https://api.example.com/things" onChange={(url) => set({ url })} />
        </Stack>
      </Stack>
      <CredentialSelect value={d.credential} onChange={(credential) => set({ credential })} hint="It is only sent to the servers that it is for." />
      <PairList label="In the address" add="Add a parameter" value={d.query} onChange={(query) => set({ query })} />
      <PairList label="Headers" add="Add a header" value={d.headers} onChange={(headers) => set({ headers })} />
      {d.method === "GET" || d.method === "HEAD" ? null : <Json label="JSON of the body" value={d.body} onChange={(body) => set({ body })} />}
      <Check label="Other answers than 2xx are fine too" on={false} />
    </>
  );
}
function CodeStep({ does: d, set, dialog, go }: Props<"code"> & Dialog) {
  const editor = (height: "md" | "lg") => <Code label="Code" language="javascript" height={height} value={d.code} onChange={(code) => set({ code })} hint="JavaScript on Node. It gets input, and what it returns is the result. console.log is kept too." />;
  return (
    <>
      {dialog === "code" ? (
        <FormDialog open size="xl" title="Code" submitLabel="Done" onSubmit={() => go({ dialog: null })} onOpenChange={() => go({ dialog: null })}>
          {editor("lg")}
        </FormDialog>
      ) : (
        editor("md")
      )}
      <Button variant="secondary" size="sm" onClick={() => go({ dialog: "code" })}>
        Write in a large window
      </Button>
      <Json label="Input" value={d.input} onChange={(input) => set({ input: input as Record<string, unknown> })} hint="What the code gets as input." />
      <PairList label="Secrets" secret add="Add a secret" value={d.secrets} onChange={(secrets) => set({ secrets })} hint="Credentials as environment variables. They are never shown in runs." />
      <Machine value={d.machine} onChange={(machine) => set({ machine })} />
    </>
  );
}
function Agent({ does: d, set }: Props<"agent">) {
  return (
    <>
      <Model value={d.model} onChange={(model) => set({ model })} />
      <Words label="Task" required lines="several" value={d.prompt} onChange={(prompt) => set({ prompt })} />
      <Words label="Instructions" lines="several" value={d.instructions} onChange={(instructions) => set({ instructions })} hint="How it should work. Nobody can answer questions while it does." />
      <Disclosure label="Tools" defaultOpen>
        <Field label="Actions it may use" role="group" aria-label="Actions it may use" hint="They have the access of whoever publishes the workflow.">
          <Stack gap="xs">
            {actions.map((a) => (
              <Check key={a.id} label={`${pluginOf(a.id).label}: ${a.title}`} on={d.actions.includes(a.id)} onChange={(on) => set({ actions: on ? [...d.actions, a.id] : d.actions.filter((x) => x !== a.id) })} />
            ))}
          </Stack>
        </Field>
        <Several label="MCP servers" what="servers" values={d.servers} onChange={(servers) => set({ servers })} hint="From the list in Decode. Only those with an address." />
        <Several label="Skills" what="skills" values={d.skills} onChange={(skills) => set({ skills })} hint="From the list in Decode." />
        <Toggle label="Commands on a machine, which also reach its files" on={d.commands} onChange={(commands) => set({ commands })} />
      </Disclosure>
      <FieldsEditor label="Result" hint={ANSWER} value={d.answer} onChange={(answer) => set({ answer })} />
      <Count label="Most rounds" value={d.rounds} least={1} most={100} hint="Each round is a question to the model, and costs." />
    </>
  );
}

const Machine = ({ value, onChange }: { value: string; onChange: (id: string) => void }) => <One label="Machine" what="machine" optional value={value} onChange={onChange} hint="Without one, the machine in the settings of the workflow." />;
export function Count({ label, value, least = 0, most, hint }: { label: string; value: number; least?: number; most: number; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <Input type="number" aria-label={label} min={least} max={most} defaultValue={value} disabled={useContext(Around).readOnly} />
    </Field>
  );
}
export function Tell({ label, on, onChange }: { label: string; on: string[]; onChange?: (people: string[]) => void }) {
  return (
    <Field label={label} role="group" aria-label={label}>
      <Stack gap="xs">
        {people.map((p) => (
          <Check key={p} label={p} on={on.includes(p)} onChange={onChange && ((yes) => onChange(yes ? [...on, p] : on.filter((x) => x !== p)))} />
        ))}
      </Stack>
    </Field>
  );
}
function EventSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <Field label="Event" hint={events.find((e) => e.id === value)?.about}>
      <Select searchable value={value} placeholder="Choose an event" disabled={useContext(Around).readOnly} onValueChange={onChange} options={events.map((e) => ({ value: e.id, label: e.title, icon: pluginOf(e.id).icon }))} />
    </Field>
  );
}

/** What all steps have: time, tries, and what happens after an error. */
export function StepRules({ step, onChange }: { step: Step; onChange: (change: Partial<Step>) => void }) {
  return (
    <Disclosure label="Errors and time" defaultOpen={!!step.tries || !!step.if_failed}>
      <Count label="Try again" value={step.tries ?? 0} most={20} hint="So often after an error, each time after a longer wait." />
      <Field label="If it fails">
        <Select value={step.if_failed ?? "stop"} disabled={useContext(Around).readOnly} onValueChange={(v) => onChange({ if_failed: v as Step["if_failed"] })} options={[{ value: "stop", label: "End the run" }, { value: "go_on", label: "Go on as if nothing happened" }, { value: "other_way", label: "Go another way" }]} />
      </Field>
      <Lasts label="Time limit" count={0} unit="min" />
    </Disclosure>
  );
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function TriggerSettings({ on, onChange, go }: { on: On; onChange: (on: On) => void } & Pick<Dialog, "go">) {
  const { readOnly } = useContext(Around);
  const wrong = useWrong("signed");
  if (on.kind === "call")
    return (
      <>
        <Text type="body-muted">Somebody presses Run, or another workflow starts this one.</Text>
        <FieldsEditor label="Input" hint="What it has to be given. Steps read it as {{ trigger.name }}." value={on.input} onChange={(input) => onChange({ ...on, input })} />
      </>
    );
  if (on.kind === "event")
    return (
      <>
        <EventSelect value={on.event} onChange={(event) => onChange({ ...on, event })} />
        <Words label="Only if" field="when" font="mono" value={on.when} placeholder="{{ trigger.ticket.priority == 'high' }}" onChange={(when) => onChange({ ...on, when })} hint="Without it, each of these events starts a run." />
        <Text type="caption">It only hears of what whoever publishes it may see.</Text>
      </>
    );
  if (on.kind === "webhook")
    return (
      <>
        <Field label="Address" hint="Send a POST there. Whoever knows it can start this workflow, once it is published.">
          <CopyField label="Address" value="https://app.twodb.io/kinetic/hook/01KDK3QX7M4Z" />
        </Field>
        {readOnly ? null : (
          <Button variant="secondary" size="sm" onClick={() => go({ dialog: "address" })}>
            Make a new address
          </Button>
        )}
        <Toggle label="Check a signature" on={on.signed} onChange={(signed) => onChange({ ...on, signed })} />
        {on.signed ? (
          <>
            <Field label="Header" error={wrong} hint="HMAC with SHA-256 over the body, in hex. GitHub uses X-Hub-Signature-256.">
              <Input font="mono" defaultValue="X-Hub-Signature-256" disabled={readOnly} />
            </Field>
            <Field label="In front of the signature">
              <Input font="mono" defaultValue="sha256=" disabled={readOnly} />
            </Field>
            <CredentialSelect label="Secret" plain value="Registry" onChange={() => {}} />
          </>
        ) : null}
        <Field label="Header with the number of a delivery" hint="Optional. If the same number comes twice, only the first one starts a run.">
          <Input font="mono" placeholder="X-GitHub-Delivery" disabled={readOnly} />
        </Field>
      </>
    );
  return (
    <>
      <Field label="How often">
        <Select value={on.every} disabled={readOnly} onValueChange={(every) => onChange({ ...on, every: every as typeof on.every })} options={[{ value: "minutes", label: "Every few minutes" }, { value: "hour", label: "Every hour" }, { value: "day", label: "Every day" }, { value: "week", label: "On days of the week" }, { value: "month", label: "Every month" }, { value: "own", label: "As a cron text" }]} />
      </Field>
      {on.every === "week" ? (
        <Field label="Days" role="group" aria-label="Days">
          <ButtonGroup width="full" size="sm">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const chosen = on.days.includes(d);
              return (
                <Button key={d} size="sm" variant={chosen ? "primary" : "secondary"} aria-pressed={chosen} aria-label={DAYS[d]} disabled={readOnly} onClick={() => onChange({ ...on, days: chosen ? on.days.filter((x) => x !== d) : [...on.days, d] })}>
                  {DAYS[d]!.slice(0, 2)}
                </Button>
              );
            })}
          </ButtonGroup>
        </Field>
      ) : null}
      {on.every === "minutes" || on.every === "hour" || on.every === "month" ? <Count label={{ minutes: "Minutes", hour: "At minute", month: "Day of the month" }[on.every]} value={on.every === "minutes" ? 15 : on.every === "hour" ? 0 : 1} most={59} /> : null}
      {on.every === "own" ? (
        <Field label="Cron text" hint="Minute, hour, day, month, day of the week.">
          <Input font="mono" value={on.cron} disabled={readOnly} onChange={(e) => onChange({ ...on, cron: e.target.value })} />
        </Field>
      ) : on.every === "minutes" || on.every === "hour" ? null : (
        <Field label="Time">
          <Input type="time" value={on.time} disabled={readOnly} onChange={(e) => onChange({ ...on, time: e.target.value })} />
        </Field>
      )}
      <Field label="Time zone">
        <Select searchable defaultValue="Asia/Kolkata" disabled={readOnly} options={["Asia/Kolkata", "Europe/Berlin", "UTC"].map((z) => ({ value: z, label: z }))} />
      </Field>
      <Field label="If the server was off at that time">
        <Select defaultValue="once" disabled={readOnly} options={[{ value: "once", label: "Run once when it is back" }, { value: "skip", label: "Leave it out" }]} />
      </Field>
      <Field label="Next times">
        <Stack>
          {["Fri, 1 Jan", "Mon, 4 Jan", "Tue, 5 Jan"].map((day) => (
            <Text key={day} type="body-muted">
              {day}, {on.time}
            </Text>
          ))}
        </Stack>
      </Field>
    </>
  );
}

