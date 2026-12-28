import { ArrowUp, ChevronDown, Folder as FolderSign, FolderSearch, House, Laptop } from "lucide-react";
import { useRef, useState } from "react";
import { Alert, Button, Composer, EmptyState, Field, FormDialog, Grid, Input, ItemCard, LineCount, ModelPicker, OpenRow, OpenRows, Page, PageHeader, Section, Select, Skeleton, Stack, Text, Tile } from "../../src";
import { useMockCall } from "../parts/loaded";
import { open } from "../particle";
import { useOffers } from "./Chat";
import type { ScreenProps } from "./index";
import { disks, folders, models, sessions, workers } from "./mock";
import { AgentIcon, StatusChip, agentOf, ago } from "./show";
import type { Session, Worker } from "./types";

/** The first page: say what is to be done, and see what needs somebody. */
export function NewPage({ state, dialog, item, go }: ScreenProps) {
  const needs = sessions.filter((s) => !s.parent && !s.archived && (s.status === "waiting" || s.unseen)).sort((a, b) => Number(b.status === "waiting") - Number(a.status === "waiting"));
  return (
    <Page as="div" width="narrow">
      {state === "no-worker" ? (
        <NoWorker />
      ) : (
        <>
          <PageHeader title="New session" description="Say what the agent should do, and where it works." />
          {state === "loading" ? <Skeleton className="h-28" /> : <Start state={state} dialog={dialog} item={item} go={go} />}
          {state ? null : (
            <Stack gap="none">
              <Section title="Needs you">
                <Grid columns="cards" gap="lg">
                  {needs.map((s) => (
                    <SessionCard key={s.id} of={s} />
                  ))}
                </Grid>
              </Section>
            </Stack>
          )}
        </>
      )}
    </Page>
  );
}

function Start({ state, dialog, item, go }: Pick<ScreenProps, "state" | "dialog" | "item" | "go">) {
  /** The one whose plus was pressed in the menu. */
  const asked = folders.find((f) => f.id === item);
  const [text, setText] = useState("");
  const [at, setAt] = useState(asked?.worker ?? (state === "no-commands" ? "hub" : "divine"));
  const worker = workers.find((w) => w.id === at)!;
  /** Those that were used before. A new one is added when it is chosen. */
  const [known, setKnown] = useState(state === "first" ? [] : folders);
  const here = known.filter((f) => f.worker === at);
  const [picked, setPicked] = useState(asked?.path);
  const folder = here.find((f) => f.path === picked) ?? here[0];
  const [chosen, setAgent] = useState(state === "not-ready" ? "antigravity" : "decode");
  const agent = worker.agents.find((a) => a.id === chosen) ?? worker.agents[0]!;
  const [model, setModel] = useState(models[0]!.models[0]!.id);
  const [effort, setEffort] = useState("");
  const { list, pick } = useOffers(text, setText);
  const start = useMockCall(() => open("/decode/s/sign-in"));
  const ready = !agent.problem && !!folder && !!text.trim();
  return (
    <Stack gap="md">
      <Stack direction="row" gap="sm" wrap>
        <Select aria-label="Worker" size="sm" span="auto" contentWidth="auto" value={at} onValueChange={setAt} options={workers.map((w) => ({ value: w.id, label: w.name, text: w.name, icon: <Laptop />, disabled: w.link === "lost", description: w.link === "lost" ? "Not reachable" : w.commands ? undefined : "Without commands" }))} />
        {here.length ? <Select aria-label="Folder" size="sm" span="auto" contentWidth="auto" searchable value={folder?.path} onValueChange={setPicked} options={here.map((f) => ({ value: f.path, text: `${f.name} ${f.path}`, label: f.name, description: f.path, icon: <FolderSign /> }))} /> : null}
        <Button size="sm" variant="secondary" onClick={() => go({ dialog: "folder" })}>
          <FolderSearch /> {here.length ? "Browse…" : `Choose a folder on ${worker.name}`}
        </Button>
        <Select aria-label="Agent" size="sm" span="auto" contentWidth="auto" value={agent.id} onValueChange={setAgent} options={worker.agents.map((a) => ({ value: a.id, label: a.name, text: a.name, icon: <AgentIcon id={a.id} />, description: a.problem ? "Not ready" : a.version }))} />
      </Stack>
      <Composer
        label="Message"
        placeholder="What should the agent do? / for commands, @ for files"
        value={text}
        onChange={setText}
        onSend={() => ready && start.run()}
        suggestions={list}
        onPick={pick}
        autoFocus
        start={
          agent.id === "decode" ? (
            <ModelPicker groups={models} value={model} onChange={setModel} effort={effort} onEffortChange={setEffort} open={dialog === "model"} onOpenChange={(on) => go({ dialog: on ? "model" : null })}>
              {({ model, effort }) => (
                <Button variant="quiet" size="sm">
                  {model?.label} {effort} <ChevronDown />
                </Button>
              )}
            </ModelPicker>
          ) : (
            <Text as="span" variant="caption">The agent chooses its model</Text>
          )
        }
        end={
          <Button aria-label="Start" size="iconMd" disabled={!ready} loading={start.busy} onClick={start.run}>
            <ArrowUp />
          </Button>
        }
      />
      {agent.problem ? <Alert tone="warning" icon title={`${agent.name} is not ready on ${worker.name}`} action={{ label: "Check again", onClick: () => {} }}>{agent.problem.replaceAll("`", "")}</Alert> : null}
      {worker.commands ? null : <Alert tone="info" icon>Commands are switched off on this worker. Agents can read and change files here, but not build, test or use git.</Alert>}
      {dialog === "folder" ? (
        <BrowseFolders
          worker={worker}
          start={folder ? above(folder.path, disks[at]!.home) : "~"}
          onPick={(path) => {
            if (!here.some((f) => f.path === path)) setKnown([...known, { id: `${at} ${path}`, name: nameOf(path), path, worker: at, space: "Work" }]);
            setPicked(path);
            go({ dialog: null });
          }}
          onClose={() => go({ dialog: null })}
        />
      ) : null}
    </Stack>
  );
}

export function SessionCard({ of: s }: { of: Session }) {
  return (
    <ItemCard
      hatched
      media={<Tile name={agentOf(s).name} icon={<AgentIcon id={s.agent} />} />}
      title={s.title}
      href={`#/decode/s/${s.id}`}
      description={`${s.folder} · ${s.worker}`}
      badge={<StatusChip of={s} />}
      footer={
        <>
          <span role="presentation">{ago(s.used)}</span>
          {s.changed ? <LineCount {...s.changed} /> : null}
        </>
      }
    >
      {s.about ? <Text type="body-muted">{s.about}</Text> : null}
    </ItemCard>
  );
}

function NoWorker() {
  return (
    <Stack gap="lg">
      <EmptyState icon={<Laptop />} title="Add a machine" description="Agents work on a computer, not in this window. A small program there, the worker, keeps them going." />
      <OpenRows label="How to add a machine">
        <OpenRow title="On a Mac" description="Install the Decode app and choose “Set up”." media={<Laptop />} onOpen={() => {}} />
        <OpenRow title="On Linux" description="Start twodb-worker, then sign it in with: twodb-worker login app.twodb.io" media={<Laptop />} onOpen={() => {}} />
      </OpenRows>
      <Text variant="hint">It appears here by itself.</Text>
    </Stack>
  );
}

/** `~` for the home folder, and no `/` at the end. */
function shortPath(typed: string, home: string) {
  const path = typed.trim().replace(/\/+$/, "") || "/";
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}
const nameOf = (path: string) => path.split("/").at(-1) || path;
const inside = (path: string, name: string) => (path === "/" ? `/${name}` : `${path}/${name}`);
const above = (path: string, home: string) => shortPath((path === "~" ? home : path).replace(/\/[^/]*$/, "") || "/", home);

/** Goes through the folders of the machine. Enter in the field opens what was typed, and never ends the dialog. */
function BrowseFolders({ worker: w, start, onPick, onClose }: { worker: Worker; start: string; onPick: (path: string) => void; onClose: () => void }) {
  const { home, folders } = disks[w.id]!;
  const [path, setPath] = useState(start);
  const [typed, setTyped] = useState(start);
  /** What is being opened. */
  const wanted = useRef(start);
  const [missing, setMissing] = useState<string>();
  const load = useMockCall(() => {
    const to = wanted.current;
    if (folders[to] || folders[above(to, home)]?.includes(nameOf(to))) setPath(to);
    else setMissing(to);
  });
  const go = (to: string) => {
    const next = shortPath(to, home);
    setTyped(next);
    wanted.current = next;
    setMissing(undefined);
    load.run();
  };
  const here = shortPath(typed, home) === path;
  const list = folders[path] ?? [];
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={`Choose a folder on ${w.name}`} submitLabel={here ? `Use ${nameOf(path)}` : "Open this folder"} busy={load.busy} submitDisabled={!typed.trim()} onSubmit={() => (here ? onPick(path) : go(typed))}>
      <Field label="Folder" hint="Type a path and press Enter to open it, or choose one below." error={missing ? `There is no folder ${missing} on ${w.name}.` : undefined}>
        <Input
          value={typed}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setTyped(e.target.value);
            setMissing(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (!load.busy && typed.trim()) go(typed);
          }}
        />
      </Field>
      <Stack direction="row" gap="sm" align="center">
        <Button type="button" size="sm" variant="secondary" disabled={load.busy} onClick={() => go("~")}><House /> Home</Button>
        <Button type="button" size="sm" variant="secondary" disabled={load.busy || path === "/"} onClick={() => go(above(path, home))}><ArrowUp /> Up</Button>
        <Text variant="mono" truncate>{path}</Text>
      </Stack>
      {load.busy ? (
        <Text variant="muted" role="status">Loading…</Text>
      ) : list.length ? (
        <OpenRows label={`Folders in ${path}`}>
          {list.map((f) => (
            <OpenRow key={f} title={f} media={<FolderSign />} onOpen={() => go(inside(path, f))} />
          ))}
        </OpenRows>
      ) : (
        <Text variant="muted">There are no folders in {nameOf(path)}.</Text>
      )}
    </FormDialog>
  );
}
