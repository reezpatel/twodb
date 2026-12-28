import { Loaded, useToasts } from "@twodb/app-kit";
import { Own } from "@twodb/decode-ui/own";
import { Alert, Badge, BarChart, Button, EmptyState, Field, Figure, Figures, Input, OpenRow, OpenRows, Page, PaneHead, Row, Rows, Section, Select, Stack, StateDot, Text } from "@twodb/blocks";
import { useState, type ReactNode } from "react";
import { Navigate, useNavigate } from "react-router";
import type { Settings, Usage } from "../api/membrain.ts";
import { count, several } from "../lib/text.ts";
import { useMembrain, useShows } from "../parts/context.tsx";
import { useRead } from "../parts/data.ts";
import { ModelFields, Prompts, Templates } from "./Items.tsx";
import { setUnsaved } from "../lib/unsaved.ts";
import { Notices } from "./Notices.tsx";
import { TextSetting, Toggle, useSave, useSettings } from "./preference.tsx";
import { ToolPicker } from "./ToolPicker.tsx";

const me = {};
const unsaved = (is: boolean) => setUnsaved(me, is);
/** They are kept by Decode, where one can change them too. */
const Skills = () => <Own agent="membrain" name="Nora" spaces={useMembrain().spaces} area="settings" show="skills" onUnsaved={unsaved} />;
const Servers = () => <Own agent="membrain" name="Nora" spaces={useMembrain().spaces} area="settings" show="servers" onUnsaved={unsaved} />;

type Part = (props: { of: Settings; save: ReturnType<typeof useSave> }) => ReactNode;
export const PARTS: { id: string; label: string; about: string; show: Part }[] = [
  { id: "nora", label: "Nora", about: "Model, instructions and notifications", show: NoraPart },
  { id: "machine", label: "Command machine", about: "Where commands of the agents run", show: Machine },
  { id: "prompts", label: "Prompts", about: "Texts that you send often", show: Prompts },
  { id: "skills", label: "Skills", about: "Instructions for special tasks", show: Skills },
  { id: "servers", label: "MCP servers", about: "Tools from other programs", show: Servers },
  { id: "templates", label: "Niri templates", about: "Recipes for workers", show: Templates },
  { id: "tools", label: "Tools", about: "What the agents may use", show: Tools },
  { id: "usage", label: "Usage", about: "Tokens and calls", show: UsagePart },
];

/** The list of the parts, and on a wide window beside it the open one. */
export function SettingsList({ open }: { open?: string }) {
  const navigate = useNavigate();
  const { above, links } = useMembrain();
  return (
    <>
      <PaneHead level={1} title="Settings" about="They are yours alone" />
      <Stack grow scroll="y">
        <OpenRows label="Settings">
          {PARTS.map((p) => (
            <OpenRow key={p.id} title={p.label} description={p.about} active={p.id === open} onOpen={() => void navigate(`/settings/${p.id}`)} />
          ))}
        </OpenRows>
        <Stack gap="sm" padding="md">
          {above}
          {links.map((l) => (
            <Button key={l.id} variant="ghost" align="start" onClick={l.onSelect}>
              {l.icon} {l.label}
            </Button>
          ))}
        </Stack>
      </Stack>
    </>
  );
}
export function SettingsPart({ id, onBack }: { id: string; onBack: () => void }) {
  const settings = useSettings();
  const save = useSave();
  const part = PARTS.find((p) => p.id === id);
  if (!part) return <Navigate to="/settings" replace />;
  const Show = part.show;
  return (
    <>
      <PaneHead title={part.label} onBack={onBack} />
      <Page as="div" padding="md">
        <Loaded of={settings}>{(s) => <Show of={s} save={save} />}</Loaded>
      </Page>
    </>
  );
}

const zones = (chosen: string) => [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone"), chosen])].sort().map((z) => ({ value: z, label: z }));
function NoraPart({ of: s, save }: { of: Settings; save: ReturnType<typeof useSave> }) {
  const p = s.preference;
  return (
    <>
      <Section level={2} title="Model" description="Niris without a model of their own use the same.">
        {s.models.length ? <ModelFields models={s.models} model={p.model} effort={p.effort} none="Usual model of your first account" onChange={(c) => void save(c)} /> : <Alert tone="warning">There are no models. Add an account in TwoRouter, in the hub.</Alert>}
      </Section>
      <Section level={2} title="Instructions" description="What Nora and all new Niris always know.">
        <TextSetting label="About you and how they should work" rows={8} placeholder="Such as: I work on the launch of Unpatch. Keep answers short." value={p.instructions} onSave={(instructions) => save({ instructions })} />
        <TextSetting label="Language" hint="If it is empty, they answer in the language of your message." max={60} value={p.language} onSave={(language) => save({ language: language.trim() })} />
        <Field label="Time zone">
          <Select aria-label="Time zone" searchable value={p.zone} options={zones(p.zone)} onValueChange={(zone) => void save({ zone })} />
        </Field>
      </Section>
      <Section level={2} title="Notifications" description="They come when Membrain is closed.">
        <Notices />
        <Toggle label="When a question waits for you" on={p.notify_waiting} onChange={(notify_waiting) => void save({ notify_waiting })} />
        <Toggle label="When something is done" on={p.notify_done} onChange={(notify_done) => void save({ notify_done })} />
        <Toggle label="When something fails" on={p.notify_failed} onChange={(notify_failed) => void save({ notify_failed })} />
      </Section>
    </>
  );
}

function Machine({ of: s, save }: { of: Settings; save: ReturnType<typeof useSave> }) {
  const p = s.preference;
  const machines = useRead("settings", "membrain.machine.list", {});
  const [asked, setAsked] = useState<string>();
  const chosen = machines.data?.find((m) => m.id === p.machine);
  const wanted = machines.data?.find((m) => m.id === asked);
  const choose = (id: string | null) => {
    setAsked(undefined);
    void save({ machine: id as typeof p.machine });
  };
  return (
    <>
      <Section level={2} title="Machine" description="Nora and Niris run commands there, as the user of its worker. Without one, everything else still works.">
        <Loaded of={machines}>
          {(all) =>
            all.length ? (
              <Rows>
                {all.map((m) => (
                  <Row
                    key={m.id}
                    media={<StateDot state={m.online ? "done" : "seen"} label={m.online ? "Online" : "Offline"} />}
                    title={m.name}
                    badges={
                      <>
                        {m.id === p.machine ? <Badge tone="success">Chosen</Badge> : null}
                        {m.commands ? null : <Badge tone="warning">Commands are off</Badge>}
                      </>
                    }
                    description={`${m.mine ? "Yours" : `Of ${m.owner || "somebody else"}`} · ${m.system} · ${m.online ? "Online" : "Offline"}`}
                    actions={
                      m.id === p.machine ? (
                        <Button size="sm" variant="ghost" onClick={() => choose(null)}>
                          Do not use it
                        </Button>
                      ) : (
                        <Button size="sm" variant="secondary" onClick={() => (m.mine ? choose(m.id) : setAsked(m.id))}>
                          Choose
                        </Button>
                      )
                    }
                  />
                ))}
              </Rows>
            ) : (
              <EmptyState title="No machine yet" description="Start a worker on one of yours. The hub tells how, under Machines." />
            )
          }
        </Loaded>
        {wanted ? (
          <Alert tone="warning" icon title={`${wanted.name} is a machine of ${wanted.owner || "somebody else"}`} action={{ label: "Use it", onClick: () => choose(wanted.id) }}>
            Its owner can read the commands and their output.
          </Alert>
        ) : chosen && !chosen.mine ? (
          <Alert tone="info" icon>
            {chosen.owner || "The owner"} can read the commands on {chosen.name} and their output.
          </Alert>
        ) : null}
        {chosen && !chosen.commands ? <Alert tone="warning">The owner of this machine has switched commands off.</Alert> : null}
      </Section>
      <Section level={2} title="Commands">
        <Toggle label="Nora and Niris may run commands" on={p.commands} onChange={(commands) => void save({ commands })} />
        <TextSetting label="Folder" hint="They begin there. It is made if it is missing. It does not lock them in: a command can reach whatever the user of the worker can." max={400} value={p.folder} onSave={(folder) => save({ folder })} />
        <Seconds value={p.command_seconds} onSave={(command_seconds) => void save({ command_seconds })} />
      </Section>
    </>
  );
}
function Seconds({ value, onSave }: { value: number; onSave: (n: number) => void }) {
  const { toast } = useToasts();
  const [text, setText] = useState(String(value));
  const leave = () => {
    const n = Math.round(Number(text));
    if (n >= 5 && n <= 600) return n === value ? undefined : onSave(n);
    setText(String(value));
    toast("Choose between 5 and 600 seconds.", { tone: "error" });
  };
  return (
    <Field label="Longest time of a command, in seconds" hint="Longer ones run in the background, and the agent hears when they are over.">
      <Input type="number" min={5} max={600} span="xs" value={text} onChange={(e) => setText(e.target.value)} onBlur={leave} />
    </Field>
  );
}

function Tools({ of: s, save }: { of: Settings; save: ReturnType<typeof useSave> }) {
  return (
    <Section level={2} title="Tools of plugins" description="The agents use them with your rights and without asking. Everything is on, also what comes with new plugins. What is off here is off for Nora and all Niris at once.">
      <ToolPicker inverted list={s.preference.closed_tools} onChange={(closed_tools) => void save({ closed_tools })} />
    </Section>
  );
}

function UsagePart() {
  const [days, setDays] = useState("7");
  const usage = useRead("start", "membrain.usage.list", { days: Number(days) });
  return (
    <>
      <Stack direction="row" gap="sm" align="center">
        <Select aria-label="Time" span="md" value={days} onValueChange={setDays} options={[{ value: "1", label: "Today" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
      </Stack>
      <Loaded of={usage}>{(u) => <Numbers of={u} />}</Loaded>
    </>
  );
}
function Numbers({ of: u }: { of: Usage }) {
  const show = useShows();
  const [most, setMost] = useState(50);
  const sum = (f: (t: Usage["tokens"][number]) => number, all = u.tokens) => all.reduce((n, t) => n + f(t), 0);
  const total = (t: Usage["tokens"][number]) => t.input + t.output;
  const days = [...new Set(u.tokens.map((t) => t.day))].sort();
  const models = [...new Set(u.tokens.map((t) => t.model))].map((m) => ({ m, all: u.tokens.filter((t) => t.model === m) })).sort((a, b) => sum(total, b.all) - sum(total, a.all));
  if (!u.tokens.length && !u.calls.length) return <EmptyState title="Nothing was used" />;
  return (
    <Stack gap="md">
      <span />
      <Figures>
        <Figure label="Nora" value={count(sum(total, u.tokens.filter((t) => t.nora)))} hint="tokens" />
        <Figure label="Niris" value={count(sum(total, u.tokens.filter((t) => !t.nora)))} hint="tokens" />
        <Figure label="Requests" value={count(sum((t) => t.requests))} hint="to models" />
        <Figure label="Cached" value={count(sum((t) => t.cached))} hint="tokens, which cost less" />
      </Figures>
      {days.length > 1 ? <BarChart label="Tokens of each day" bars={days.map((d) => ({ label: show.shortDay(d), value: sum(total, u.tokens.filter((t) => t.day === d)), title: `${show.shortDay(d)}: ${count(sum(total, u.tokens.filter((t) => t.day === d)))} tokens` }))} /> : null}
      <Section level={2} title="Models">
        <Rows>
          {models.map(({ m, all }) => (
            <Row key={m} title={m} description={`${count(sum((t) => t.input, all))} read, ${count(sum((t) => t.output, all))} written, ${several(sum((t) => t.requests, all), "request")}`} />
          ))}
        </Rows>
      </Section>
      <Section level={2} title="Last calls of plugins" description="What was done with your rights.">
        {u.calls.length ? (
          <Rows>
            {u.calls.slice(0, most).map((c, i) => (
              <Row key={i} title={<Text as="span" variant="mono">{c.method}</Text>} badges={c.error ? <Badge tone="danger">Failed</Badge> : undefined} description={`${c.niri?.name ?? "Nora"} · ${show.full(c.at)} · ${c.milliseconds} ms${c.error ? ` · ${c.error}` : ""}`} />
            ))}
          </Rows>
        ) : (
          <Text variant="muted">None yet.</Text>
        )}
        {u.calls.length > most ? (
          <Button variant="link" onClick={() => setMost(200)}>
            Show more
          </Button>
        ) : null}
      </Section>
    </Stack>
  );
}
