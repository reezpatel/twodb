import { Play, Server, Square } from "lucide-react";
import { useState } from "react";
import { Alert, Badge, Button, EmptyState, Field, Input, PageHeader, Row, Rows, Section, Stack, StateDot, TerminalView, Text, type TerminalControl } from "../../src";
import { bytes, isOver, jobs, machines, percent, person, time, words, type Job, type Machine } from "./mock";

export function State({ of: m }: { of: Machine }) {
  if (!m.commands) return <Badge size="sm">No commands</Badge>;
  return <StateDot state={m.online ? "working" : "stopped"} label={m.online ? "Online" : "Offline"} />;
}
export function JobDot({ job }: { job: Job }) {
  const s = job.state;
  const state = s.state === "running" ? "working" : s.state === "waiting" ? "waiting" : s.state === "stopped" ? "stopped" : s.state === "ended" && s.code === 0 ? "seen" : "failed";
  return <StateDot state={state} label={words(job)} />;
}
function about(m: Machine): string {
  if (!m.commands) return "Commands are switched off on this machine.";
  if (!m.online) return `Offline. Last seen ${time(m.seen_at)}. Jobs wait until it comes back.`;
  if (!m.load) return "Online";
  const l = m.load;
  return `Load ${l.busy.toFixed(1)} of ${l.cpus} · memory ${percent(l.memory_used, l.memory)} of ${bytes(l.memory)} · disk ${percent(l.disk_used, l.disk)} of ${bytes(l.disk)}`;
}

/** The machines of the workspace, and the jobs on them. */
export function MachinesPage({ state, go, openDialog }: { state?: string; go: (p: string) => void; openDialog: (d: string) => void }) {
  const all = state === "empty" ? [] : machines;
  const usable = machines.filter((m) => m.commands);
  const name = (id: string) => machines.find((m) => m.id === id)?.name ?? "Removed machine";
  return (
    <>
      <PageHeader
        title="Machines"
        description="Every member can run commands on every machine here, as the user that its worker runs as."
        actions={
          usable.length && state !== "empty" ? (
            <Button onClick={() => openDialog("run")}>
              <Play /> Run a command
            </Button>
          ) : undefined
        }
      />
      <Stack gap="xl">
        {all.length ? (
          <Rows>
            {all.map((m) => (
              <Row key={m.id} media={<Server />} title={m.name} badges={<State of={m} />} description={`${m.system} · worker ${m.version} · ${about(m)}`} />
            ))}
          </Rows>
        ) : (
          <EmptyState filled icon={<Server />} title="No machines yet" description="A machine appears here when its worker of Dispatch is signed in." />
        )}
        <Section title="Jobs" description="Yours, and those on your machines. They are kept for 7 days.">
          <Rows>
            {state === "empty" ? <Row title="No jobs yet" description="Run a command to start one." /> : jobs.map((j) => (
              <Row
                key={j.id}
                media={<JobDot job={j} />}
                title={j.title}
                badges={j.state.state === "running" ? <Badge size="sm" tone="info">Running</Badge> : j.state.state === "ended" && j.state.code !== 0 ? <Badge size="sm" tone="danger">Failed</Badge> : null}
                description={`${name(j.worker)} · ${words(j)} · ${person(j.user)}${j.plugin ? ` · from ${j.plugin}` : ""} · ${time(j.created)}`}
                actions={
                  <Button size="sm" variant="secondary" onClick={() => go(`/hub/w/w-personal/dispatch/jobs/${j.id}`)}>
                    Open
                  </Button>
                }
              />
            ))}
          </Rows>
        </Section>
      </Stack>
    </>
  );
}

/** One job: how it goes, its command, and its output. */
export function JobPage({ job: first, state, openDialog }: { job: Job; state?: string; openDialog: (d: string) => void }) {
  const machine = machines.find((m) => m.id === first.worker)?.name ?? "a machine that was removed";
  const running = first.state.state === "running";
  const [typed, setTyped] = useState("");
  const jobProblem = state === "lost" ? "The connection was lost. It comes back by itself." : undefined;
  return (
    <>
      <PageHeader
        title={first.title}
        description={`On ${machine}, by ${person(first.user)}${first.plugin ? ` through ${first.plugin}` : ""}, ${time(first.created)}`}
        actions={
          isOver(first) ? undefined : (
            <Button variant="outlineDanger" disabled={first.stopping} onClick={() => openDialog("stop-job")}>
              <Square /> Stop
            </Button>
          )
        }
      />
      <Stack gap="md">
        {jobProblem ? <Alert tone="warning">{jobProblem}</Alert> : null}
        <Stack direction="row" gap="sm" align="center">
          <JobDot job={first} />
          <Text>{words(first)}</Text>
        </Stack>
        {first.command.trim() !== first.title ? <Text variant="mono">{first.command}</Text> : null}
        {first.folder ? <Text variant="hint">In {first.folder}</Text> : null}
        {first.env.length ? <Text variant="hint">With {first.env.join(", ")}</Text> : null}
        <TerminalScreen job={first} />
        {running ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setTyped("");
            }}
          >
            <Field label="Input" hint="For a command that asks for something">
              <Stack direction="row" gap="sm">
                <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} font="mono" />
                <Button type="submit" variant="secondary">
                  Send
                </Button>
              </Stack>
            </Field>
          </form>
        ) : null}
      </Stack>
    </>
  );
}

/** Writes the made-up output into the terminal once it can be written to. */
function TerminalScreen({ job }: { job: Job }) {
  const text = job.output ?? "";
  return <TerminalView height="page" label="Output" onReady={(c: TerminalControl) => { c.reset(); c.write(text); return () => {}; }} />;
}

export const jobById = (id: string) => jobs.find((j) => j.id === id);

