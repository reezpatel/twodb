import { ArrowLeft, Bell, CodeXml, ExternalLink, GitCompare, GitPullRequest, History, Info as InfoSign, NotebookPen, Pause, Play, Plus, RefreshCw, RotateCw, ScanSearch, Square, SquareTerminal, Trash2, X, Zap } from "lucide-react";
import { useCallback, useState, type ComponentType, type ReactNode } from "react";
import {
  Button, Checkbox, Chip, DiffView, EmptyState, Field, FormDialog, Gauge, Grid, IconButton, Input, LineCount, Meter, OpenRow, OpenRows, Output, PlanSteps, Progress, Row, Rows, Section, Select, Spacer, Stack, StateDot, TerminalView, Text, Textarea, Toolbar, WebFrame, type TerminalControl,
} from "../../src";
import { useMockCall } from "../parts/loaded";
import type { ScreenProps } from "./index";
import { checkpoints, files, logs, notes, plan, pokes, pulls, quotas, requests, runs } from "./mock";
import { agentOf, ago, count, time, useMockSave, workerOf } from "./show";
import type { ChangedFile, Run, Session } from "./types";

type PanelProps = ScreenProps & { of: Session };
interface Part {
  id: string;
  name: string;
  icon: ReactNode;
  /** Only where programs can run. */
  commands?: boolean;
  /** Only for our own agent. */
  own?: boolean;
  View: ComponentType<PanelProps>;
}
/** The signs are small enough for all of them to fit on a phone. */
const parts: Part[] = [
  { id: "info", name: "Info", icon: <InfoSign size={14} />, View: Info },
  { id: "changes", name: "Changes", icon: <GitCompare size={14} />, View: Changes },
  { id: "runs", name: "Terminal", icon: <SquareTerminal size={14} />, commands: true, View: Runs },
  { id: "editor", name: "Editor", icon: <CodeXml size={14} />, commands: true, View: Editor },
  { id: "pokes", name: "Pokes", icon: <Bell size={14} />, View: Pokes },
  { id: "checkpoints", name: "Checkpoints", icon: <History size={14} />, View: Checkpoints },
  { id: "notes", name: "Notes", icon: <NotebookPen size={14} />, View: Notes },
  { id: "inspector", name: "Inspector", icon: <ScanSearch size={14} />, own: true, View: Inspector },
];
/** The tools that this session has. */
export const partsOf = (s: Session) => parts.filter((p) => (!p.commands || workerOf(s).commands) && (!p.own || s.agent === "decode"));

/** For the title of a `Section`, which is larger for pages. */
const Small = ({ children }: { children: string }) => <Text as="span" type="heading-6">{children}</Text>;
/** The tabs only have signs, so the name is here. */
const Body = ({ title, children }: { title?: string; children: ReactNode }) => (
  <Stack grow scroll="y" padding="md" gap="md">
    {title ? <Text as="h2" type="heading-6">{title}</Text> : null}
    {children}
  </Stack>
);

/** What one wants to know at a glance. The quota stays at the bottom, the rest scrolls above it. */
function Info({ of: s, state, dialog, go }: PanelProps) {
  const { commands } = workerOf(s);
  const steps = state !== "loading" && logs[s.id]?.some((e) => e.type === "plan") ? plan : [];
  const done = steps.filter((p) => p.state === "completed").length;
  const text = `${done} of ${steps.length} done`;
  const all = s.id === "sign-in" ? pulls : [];
  return (
    <Stack grow fill>
      <Body title="Info">
        <Section title={<Small>Plan</Small>}>
          {steps.length ? (
            <>
              <Text variant="caption">{text}</Text>
              <Progress label={text} value={(done / steps.length) * 100} />
              <PlanSteps steps={steps} />
            </>
          ) : (
            <Text variant="hint">None yet. The agent makes one for longer tasks.</Text>
          )}
        </Section>
        {commands ? (
          <Section title={<Small>Pull requests</Small>} actions={<IconButton label="Add a pull request" onClick={() => go({ dialog: "pull" })}><Plus /></IconButton>}>
            {all.length ? (
              <Rows>
                {all.map((p) => (
                  <Row
                    key={p.url}
                    media={<GitPullRequest />}
                    title={p.title}
                    badges={<Chip readOnly dot size="sm" tone="warning">Checks {p.checks}</Chip>}
                    description={`${p.number} · ${p.state} · ${p.about}`}
                    actions={
                      <>
                        <IconButton label="Open"><ExternalLink /></IconButton>
                        <IconButton label="Remove from this session"><X /></IconButton>
                      </>
                    }
                  />
                ))}
              </Rows>
            ) : (
              <Text variant="hint">None yet. The agent adds those that it makes.</Text>
            )}
          </Section>
        ) : null}
      </Body>
      <Quota of={s} />
      {dialog === "pull" ? <Form title="Add a pull request" submit="Add" onClose={close}><Field label="Address"><Input type="url" placeholder="https://github.com/…/pull/1" autoFocus /></Field></Form> : null}
    </Stack>
  );
}
/** What is left of the account that the model of this session uses. */
function Quota({ of: s }: { of: Session }) {
  // Others do not tell which account they use.
  const own = s.agent === "decode";
  const provider = own ? s.model.split("/")[0]! : agentOf(s).name;
  const quota = own ? quotas[provider] : undefined;
  return (
    <Stack as="section" aria-label="Agent quota" padding="md" gap="md" divider="top">
      <Stack direction="row" gap="sm" align="baseline" justify="between">
        <Text as="h3" type="heading-6">Agent quota</Text>
        <Text variant="caption" truncate>{provider}{quota?.checked ? ` · checked ${ago(quota.checked)}` : ""}</Text>
      </Stack>
      {quota?.problem ? (
        <Text variant="hint">{quota.problem}</Text>
      ) : quota ? (
        <Grid columns={3} gap="md">
          {quota.windows.map((w) => (
            <Gauge key={w.name} size="sm" label={w.name} part={w.used} caption="used" tone={w.used < 0.7 ? "success" : w.used < 0.9 ? "warning" : "danger"} hint={<span role="presentation" title={`Starts again ${time(w.resets)}`}>Resets {ago(w.resets)}</span>} />
          ))}
        </Grid>
      ) : (
        <Text variant="hint">{own ? "This provider has no quota." : `${provider} does not tell its quota.`}</Text>
      )}
    </Stack>
  );
}

const states: Record<ChangedFile["state"], [label: string, tone: "info" | "neutral" | "danger" | "warning"]> = { new: ["New", "info"], changed: ["Changed", "neutral"], deleted: ["Deleted", "danger"], moved: ["Moved", "neutral"], conflict: ["Conflict", "warning"] };
function Changes({ of: s, state, dialog, item, go }: PanelProps) {
  const [out, setOut] = useState<string[]>([]);
  const refresh = useMockCall();
  const push = useMockCall();
  const close = () => go({ dialog: null });
  const { commands } = workerOf(s);
  const all = state === "clean" || !s.changed ? [] : files;
  const chosen = all.filter((f) => !out.includes(f.path));
  return (
    <Body title="Changes">
      <Stack direction="row" gap="sm" align="center">
        <Text variant="mono" truncate>{s.id}</Text>
        <Chip readOnly size="sm">1 commit not pushed</Chip>
        <Spacer />
        <IconButton label="Read again" disabled={refresh.busy} onClick={refresh.run}>
          <RefreshCw />
        </IconButton>
      </Stack>
      {all.length ? (
        <Stack gap="xs">
          {all.map((f) => (
            <Stack key={f.path} gap="xs">
              <Stack direction="row" gap="sm" align="center">
                {commands ? <Checkbox aria-label={`Commit ${f.path}`} checked={!out.includes(f.path)} onCheckedChange={(on) => setOut(on ? out.filter((p) => p !== f.path) : [...out, f.path])} /> : null}
                <Stack grow>
                  <Button variant="subtle" size="field" width="full" align="start" title={f.path} aria-expanded={item === f.path} onClick={() => go({ item: item === f.path ? null : f.path })}>
                    <Text as="span" variant="mono" truncate>{f.path.split("/").at(-1)}</Text>
                    <Text as="span" variant="hint" truncate>{f.from ? `before ${f.from}` : f.path.split("/").slice(0, -1).join("/")}</Text>
                  </Button>
                </Stack>
                {f.state === "changed" ? null : (
                  <Chip readOnly size="sm" tone={states[f.state][1]}>
                    {states[f.state][0]}
                  </Chip>
                )}
                <LineCount added={f.added} removed={f.removed} />
              </Stack>
              {item === f.path ? <DiffView name={f.path} lines={f.lines} height="page" /> : null}
            </Stack>
          ))}
        </Stack>
      ) : (
        <EmptyState size="sm" icon={<GitCompare />} title="Nothing has changed since the last commit" />
      )}
      {commands ? (
        <Stack direction="row" gap="sm">
          <Button size="sm" disabled={!chosen.length} onClick={() => go({ dialog: "commit" })}>
            {chosen.length === all.length ? "Commit all" : `Commit ${chosen.length}`}
          </Button>
          <Button size="sm" variant="secondary" loading={push.busy} onClick={push.run}>Push</Button>
        </Stack>
      ) : (
        <Text variant="hint">Commands are switched off on this worker, so nothing can be committed here.</Text>
      )}
      {dialog === "commit" ? <Form title={`Commit ${chosen.length} files`} submit="Commit" onClose={close}><Field label="Message"><Textarea rows={4} autoFocus /></Field></Form> : null}
    </Body>
  );
}

const words: Record<Run["state"], string> = { running: "Running", ended: "Ended", failed: "Failed with 101" };
const dots = { running: "working", ended: "seen", failed: "failed" } as const;
/** The path of a run is `item`. */
function Runs({ state, dialog, item, go }: PanelProps) {
  const run = runs.find((r) => r.id === item);
  const show = useCallback((c: TerminalControl) => c.write(run?.output ?? ""), [run]);
  if (run)
    return (
      <Stack grow fill>
        <Toolbar label="Run">
          <IconButton label="All terminals and jobs" onClick={() => go({ item: null })}><ArrowLeft /></IconButton>
          <StateDot state={dots[run.state]} label={words[run.state]} />
          <Text variant="mono" truncate>{run.title}</Text>
          <Spacer />
          {run.state === "running" ? (
            <IconButton label="Stop"><Square /></IconButton>
          ) : (
            <>
              <IconButton label="Start again"><RotateCw /></IconButton>
              <IconButton label="Remove" variant="danger"><Trash2 /></IconButton>
            </>
          )}
        </Toolbar>
        <TerminalView key={run.id} label={run.title} onReady={show} onInput={run.state === "running" ? () => {} : undefined} />
      </Stack>
    );
  return (
    <Body title="Terminals and jobs">
      <Stack direction="row" gap="sm">
        <Button size="sm" variant="secondary" onClick={() => go({ item: "shell" })}><SquareTerminal /> New terminal</Button>
        <Button size="sm" variant="secondary" onClick={() => go({ dialog: "job" })}><Play /> Start a job</Button>
      </Stack>
      {state === "idle" ? (
        <EmptyState size="sm" icon={<SquareTerminal />} title="Nothing runs" description="Terminals and jobs go on when you close this window." />
      ) : (
        <OpenRows label="Terminals and jobs">
          {runs.map((r) => (
            <OpenRow key={r.id} title={r.title} description={`${r.terminal ? "Terminal" : "Job"} · ${words[r.state]}`} media={<StateDot state={dots[r.state]} label={words[r.state]} />} time={ago(r.started)} onOpen={() => go({ item: r.id })} />
          ))}
        </OpenRows>
      )}
      {dialog === "job" ? <Form title="Start a job" submit="Start" onClose={() => go({ dialog: null })}><Field label="Command" hint="It goes on when you close this window."><Input autoFocus /></Field></Form> : null}
    </Body>
  );
}

const editorPage = `data:text/html,${encodeURIComponent('<body style="margin:0;height:100vh;display:grid;place-items:center;background:#1f1f1f;color:#ccc;font:14px sans-serif">The editor (code-server) is shown here</body>')}`;
function Editor({ of: s, state }: PanelProps) {
  if (state === "installing")
    return (
      <Body title="Editor">
        <Meter label="Installing the editor" part={0.42} value="50 of 119 MB" hint={`Only this once on ${s.worker}.`} />
      </Body>
    );
  return (
    <Stack grow fill>
      <Toolbar label="Editor">
        <Text variant="mono" truncate>{s.folder}</Text>
        <Spacer />
        <Button variant="secondary" size="sm"><ExternalLink /> In the browser</Button>
      </Toolbar>
      <WebFrame title={`Editor for ${s.folder}`} src={editorPage} />
    </Stack>
  );
}

const kinds = [{ value: "after", label: "Once, later" }, { value: "cron", label: "Again and again" }, { value: "command", label: "When a command succeeds" }];
function Pokes({ of: s, dialog, go }: PanelProps) {
  const [kind, setKind] = useState("after");
  const all = s.id === "sign-in" ? pokes : [];
  return (
    <Body title="Pokes">
      <Text variant="hint">A poke wakes the agent with a message: later, again and again, or when something has happened. Stop pauses all of them.</Text>
      {all.length ? (
        <Rows>
          {all.map((p) => (
            <Row
              key={p.id}
              title={p.text}
              badges={p.paused ? <Chip readOnly size="sm" tone="warning">Paused</Chip> : null}
              description={`${p.when.replaceAll("`", "")} · ${p.done} of ${p.times}${p.paused ? "" : ` · next ${ago(p.next)}`}`}
              actions={
                <>
                  <IconButton label="Give it now"><Zap /></IconButton>
                  <IconButton label={p.paused ? "Go on" : "Pause"}>{p.paused ? <Play /> : <Pause />}</IconButton>
                  <IconButton label="Delete" variant="danger"><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState size="sm" icon={<Bell />} title="No pokes" />
      )}
      <Stack direction="row">
        <Button size="sm" variant="secondary" onClick={() => go({ dialog: "poke" })}><Plus /> New poke</Button>
      </Stack>
      {dialog === "poke" ? (
        <Form title="New poke" submit="Add" onClose={() => go({ dialog: null })}>
          <Field label="Message to the agent"><Textarea rows={3} autoFocus placeholder="Check whether the build is green" /></Field>
          <Field label="When"><Select value={kind} onValueChange={setKind} options={kinds} /></Field>
          {kind === "cron" ? <Field label="Times" hint="Minute, hour, day, month, weekday. 0 9 * * 1-5 is every working day at 9."><Input defaultValue="0 9 * * *" /></Field> : <Field label={kind === "after" ? "In so many minutes" : "Look every so many minutes"}><Input inputMode="decimal" defaultValue="30" /></Field>}
          {kind === "command" ? <Field label="Command" hint="It pokes when this ends without an error."><Input /></Field> : null}
          {kind === "after" ? null : <Field label="At most so often"><Input inputMode="numeric" defaultValue="10" /></Field>}
        </Form>
      ) : null}
    </Body>
  );
}

function Checkpoints({ dialog, item, go }: PanelProps) {
  const to = checkpoints.find((c) => c.id === item);
  return (
    <Body title="Checkpoints">
      <Text variant="hint">The files of the folder, saved before each message. Going back changes only the files, not the conversation.</Text>
      <Rows>
        {checkpoints.map((c) => (
          <Row key={c.id} title={c.about} description={`${time(c.at)}${c.other ? " · another session" : ""}`} actions={<Button size="sm" variant="secondary" onClick={() => go({ dialog: "restore", item: c.id })}>Go back</Button>} />
        ))}
      </Rows>
      <Stack direction="row">
        <Button size="sm" variant="secondary"><Plus /> Save the files now</Button>
      </Stack>
      {dialog === "restore" && to ? (
        <Form title="Go back to this state?" description={time(to.at)} submit="Go back" danger onClose={() => go({ dialog: null, item: null })}>
          <Rows>
            {files.map((f) => (
              <Row key={f.path} title={f.path} badges={<Chip readOnly size="sm" tone={states[f.state][1]}>{states[f.state][0]}</Chip>} actions={<LineCount added={f.removed} removed={f.added} />} />
            ))}
          </Rows>
        </Form>
      ) : null}
    </Body>
  );
}

function Notes({ of: s }: PanelProps) {
  return (
    <Body title="Notes">
      <Text variant="hint">Only for you. The agent never gets them.</Text>
      <Textarea aria-label="Notes" rows={18} defaultValue={s.id === "sign-in" ? notes : ""} placeholder="What you want to remember about this session" />
      <Text variant="caption" role="status">Saved</Text>
    </Body>
  );
}

function Inspector({ item, go }: PanelProps) {
  const r = requests.find((r) => r.id === item);
  if (r)
    return (
      <Stack grow fill>
        <Toolbar label="Request">
          <IconButton label="All requests" onClick={() => go({ item: null })}><ArrowLeft /></IconButton>
          <Text variant="mono" truncate>{time(r.at)}</Text>
        </Toolbar>
        <Body>
          <Stack gap="xs">
            <Text variant="label">Request</Text>
            <Output label="Request">{JSON.stringify({ model: r.model, messages: [{ role: "system", content: "You are Decode, a coding agent…" }, { role: "user", content: "On Android the app asks to sign in again every hour…" }], tools: ["read", "edit", "shell", "…"] }, null, 2)}</Output>
          </Stack>
          <Stack gap="xs">
            <Text variant="label">Reply</Text>
            <Output label="Reply">{JSON.stringify({ role: "assistant", tool_calls: [{ name: "shell", arguments: { command: "cargo test -p twodb-client" } }] }, null, 2)}</Output>
          </Stack>
        </Body>
      </Stack>
    );
  return (
    <Body title="Inspector">
      <Text variant="hint">Everything that was sent to the model and what came back, kept for 3 days on the worker. It can contain secrets from files.</Text>
      <OpenRows label="Requests">
        {requests.map((r) => (
          <OpenRow key={r.id} title={r.model} description={`${count(r.input)} in · ${count(r.output)} out · ${(r.ms / 1000).toFixed(1)} s`} time={ago(r.at)} onOpen={() => go({ item: r.id })} />
        ))}
      </OpenRows>
    </Body>
  );
}

function Form({ title, description, submit, danger, onClose, children }: { title: string; description?: string; submit: string; danger?: boolean; onClose: () => void; children: ReactNode }) {
  const save = useMockSave(onClose);
  return (
    <FormDialog open onOpenChange={onClose} title={title} description={description} submitLabel={submit} submitVariant={danger ? "danger" : "primary"} busy={save.busy} onSubmit={save.run}>
      {children}
    </FormDialog>
  );
}
