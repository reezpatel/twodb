import { Badge, Button, EmptyState, Field, FormDialog, Input, OpenRow, OpenRows, Page, PageHeader, Row, Rows, Section, Select, Stack, StateDot, Text, Textarea } from "@twodb/blocks";
import { useQuery } from "@tanstack/react-query";
import { Play, Server } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { call, messageOf } from "../api/client.ts";
import type { JobInfo, Machine } from "../api/dispatch.ts";
import { time, useAction, useHere } from "../parts/data.ts";
import { Loaded } from "../parts/Loaded.tsx";
import { JobDot, newId, percent, size, words } from "./show.tsx";

/** Read again and again, as machines come and go. */
const EVERY = 5_000;

export function JobsPage() {
  const { me } = useHere();
  const navigate = useNavigate();
  const machines = useQuery({ queryKey: [me.workspace, "machines"], queryFn: () => call("dispatch.workers.list", {}, me.workspace), refetchInterval: EVERY });
  const jobs = useQuery({ queryKey: [me.workspace, "jobs"], queryFn: () => call("dispatch.job.list", {}, me.workspace), refetchInterval: EVERY });
  const [older, setOlder] = useState<JobInfo[]>([]);
  const [last, setLast] = useState(false);
  const [asks, setAsks] = useState(false);
  const usable = machines.data?.filter((m) => m.commands) ?? [];
  const name = (j: JobInfo) => machines.data?.find((m) => m.id === j.worker)?.name ?? "Removed machine";
  const open = (id: string) => void navigate(`/w/${me.workspace}/dispatch/jobs/${id}`);
  const more = useAction((before: string) => call("dispatch.job.list", { before }, me.workspace), (all) => {
    setOlder((o) => [...o, ...all]);
    setLast(all.length < 100);
  });
  return (
    <Page>
      <PageHeader
        title="Machines"
        description="Every member can run commands on every machine here, as the user that its worker runs as."
        actions={
          usable.length ? (
            <Button onClick={() => setAsks(true)}>
              <Play /> Run a command
            </Button>
          ) : undefined
        }
      />
      <Stack gap="xl">
        <Loaded of={machines}>
          {(all) =>
            all.length ? (
              <Rows>
                {all.map((m) => (
                  <Row key={m.id} media={<Server />} title={m.name} badges={<State of={m} />} description={about(m)} />
                ))}
              </Rows>
            ) : (
              <EmptyState icon={<Server />} title="No machines yet" description="A machine appears here when its worker of Decode is signed in." />
            )
          }
        </Loaded>
        <Section title="Jobs" description="Yours, and those on your machines. They are kept for 7 days.">
          <Loaded of={jobs}>
            {(newest) => {
              const all = [...newest, ...older.filter((o) => !newest.some((n) => n.id === o.id))];
              if (!all.length) return <Text variant="muted">No jobs yet.</Text>;
              return (
                <Stack gap="md">
                  <OpenRows label="Jobs">
                    {all.map((j) => (
                      <OpenRow key={j.id} title={j.title} description={`${name(j)} · ${words(j)}${j.plugin ? ` · from ${j.plugin}` : ""}`} media={<JobDot job={j} />} time={time(j.created)} onOpen={() => open(j.id)} />
                    ))}
                  </OpenRows>
                  {newest.length === 100 && !last ? (
                    <Button variant="secondary" loading={more.isPending} onClick={() => more.mutate(all.at(-1)!.id)}>
                      Show older ones
                    </Button>
                  ) : null}
                </Stack>
              );
            }}
          </Loaded>
        </Section>
      </Stack>
      {asks ? <NewJob machines={usable} onClose={() => setAsks(false)} onStarted={open} /> : null}
    </Page>
  );
}

function State({ of: m }: { of: Machine }) {
  if (!m.commands) return <Badge size="sm">No commands</Badge>;
  return <StateDot state={m.online ? "working" : "stopped"} label={m.online ? "Online" : "Offline"} />;
}
function about(m: Machine): string {
  if (!m.commands) return "Commands are switched off on this machine.";
  if (!m.online) return `Offline. Last seen ${time(m.seen_at)}. Jobs wait until it comes back.`;
  if (!m.load) return "Online";
  const l = m.load;
  return `Load ${l.busy.toFixed(1)} of ${l.cpus} · memory ${percent(l.memory_used, l.memory)} of ${size(l.memory)} · disk ${percent(l.disk_used, l.disk)} of ${size(l.disk)}`;
}

function NewJob({ machines, onClose, onStarted }: { machines: Machine[]; onClose: () => void; onStarted: (id: string) => void }) {
  const { me } = useHere();
  // Sent again after a problem, it is still the same job.
  const [id] = useState(newId);
  const [worker, setWorker] = useState((machines.find((m) => m.online) ?? machines[0]!).id);
  const [command, setCommand] = useState("");
  const [folder, setFolder] = useState("");
  const start = useAction<void, JobInfo>(
    () => call("dispatch.job.start", { job: { id, worker, command, folder: folder.trim() || null, env: {} } }, me.workspace),
    (j) => onStarted(j.id),
  );
  return (
    <FormDialog open onOpenChange={onClose} title="Run a command" submitLabel="Run" submitDisabled={!command.trim()} busy={start.isPending} error={start.error && messageOf(start.error)} onSubmit={() => start.mutate()}>
      <Field label="Machine">
        <Select value={worker} onValueChange={setWorker} options={machines.map((m) => ({ value: m.id, label: m.online ? m.name : `${m.name} (offline)` }))} />
      </Field>
      <Field label="Command">
        <Textarea value={command} onChange={(e) => setCommand(e.target.value)} rows={3} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </Field>
      <Field label="Folder" hint="Empty: the home folder">
        <Input value={folder} onChange={(e) => setFolder(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      </Field>
    </FormDialog>
  );
}
