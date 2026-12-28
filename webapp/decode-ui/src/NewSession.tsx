import { changeDraft, draftOf, watchDrafts, Write, type ChatHost, type ChatInfo } from "@twodb/agent-chat";
import { addToDraft, choicesOf } from "@twodb/agent-chat/lib";
import type { Browsed, OptionInfo } from "@twodb/agent-chat/api";
import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Button, Chip, CopyField, EmptyState, Field, FormDialog, Grid, IconButton, Input, ItemCard, OpenRow, OpenRows, Page, PageHeader, Row, Rows, Section, Select, Stack, Text, Tile, useTouch } from "@twodb/blocks";
import { ArrowUp, Boxes, Folder, FolderSearch, House, Laptop, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import { nameOf, shortPath, waitingForUser, type Placed } from "./lib/order.ts";
import type { Worker } from "./lib/worker.ts";
import { sessionPath, useAgain, useAsk, useDecode, useDo, useFolders, useGo, useWorkerState } from "./parts/context.tsx";
import { giveToDecode, useGiven, wordsOf } from "./parts/given.ts";
import { AgentIcon, ago, StatusChip } from "./parts/show.tsx";

const LAST = "decode-new";
interface Last {
  worker?: string;
  agent?: string;
  folder?: string;
}
const last = (): Last => {
  try {
    return JSON.parse(localStorage.getItem(LAST) ?? "{}") as Last;
  } catch {
    return {};
  }
};
const remember = (l: Last) => {
  try {
    localStorage.setItem(LAST, JSON.stringify(l));
  } catch {
    // Private windows may not allow it.
  }
};
/** What is written here stays under this name until it is sent. */
const DRAFT = "new";

/** The first page: say what is to be done, and see what needs somebody. */
export function NewSession({ phone }: { phone: boolean }) {
  const { workers, others, connecting, shown, lost } = useDecode();
  const [asked] = useSearchParams();
  const [chosen, setChosen] = useState(asked.get("worker") ?? last().worker);
  const { toast } = useToasts();
  const worker = workers.find((w) => w.place.id === chosen) ?? workers.find((w) => w.place.commands && !lost.has(w.place.id)) ?? workers[0];
  const needs = waitingForUser(shown);
  if (!worker) return <Page as="div" width="narrow">{connecting ? <EmptyState title="Connecting…" /> : <NoWorker phone={phone} far={others} />}</Page>;
  const change = (id: string) => {
    // They are on the other machine.
    if (draftOf(DRAFT).files.length) toast("The files were left out. Add them again for the other machine.");
    changeDraft(DRAFT, { files: [], mentions: [] });
    setChosen(id);
  };
  return (
    <Page as="div" width="narrow">
      <PageHeader title="New session" description="Say what the agent should do, and where it works." />
      <Start key={worker.place.id} worker={worker} folder={asked.get("folder") ?? undefined} onWorker={change} />
      {needs.length ? (
        <Section title="Needs you">
          <Grid columns="cards" gap="lg">
            {needs.map((p) => (
              <SessionCard key={`${p.worker} ${p.session.id}`} of={p} />
            ))}
          </Grid>
        </Section>
      ) : null}
    </Page>
  );
}

function Start({ worker, folder: asked, onWorker }: { worker: Worker; folder?: string; onWorker: (id: string) => void }) {
  const { workers, lost, host: around, shared, spaces } = useDecode();
  const { id: place, name, commands } = worker.place;
  const go = useGo();
  const again = useAgain();
  const names = useFolders();
  const doIt = useDo();
  const touch = useTouch();
  const { link, info, problem, sessions } = useWorkerState(worker);
  const agents = useAsk(worker, "worker.agent.list", {});
  const folders = useAsk(worker, "worker.folder.list", {});
  const draft = useSyncExternalStore(watchDrafts, () => draftOf(DRAFT));
  const [chosen, setAgent] = useState(last().agent ?? "decode");
  const [picked, setPicked] = useState(asked ?? (last().worker === place ? last().folder : undefined));
  const [browse, setBrowse] = useState(false);

  const agent = agents.data?.find((a) => a.id === chosen) ?? agents.data?.find((a) => a.ready) ?? agents.data?.[0];
  const known = folders.data?.filter((f) => !f.missing) ?? [];
  const folder = known.find((f) => f.path === picked) ?? known[0];

  // A folder is in one space, which is chosen when it is used for the first time. A worker that is not signed in has none.
  const listed = shared?.folders.find((f) => f.folder.worker_id === place && f.folder.path === folder?.path);
  const asks = !!folder && !listed && spaces.length > 1 && !!shared?.workers.some((w) => w.id === place);
  const [into, setInto] = useState<string>();
  const space = asks ? spaces.find((s) => s.id === into)?.id : undefined;

  // An agent tells what it offers only in a session, so this is what it offered in the last one. All that is shown is also sent.
  const [options, setOptions] = useState<Record<string, string>>({});
  const before = agent && [...sessions.values()].filter((s) => s.agent === agent.id && s.options.length).sort((a, b) => b.used - a.used)[0]?.options;
  const offered = useMemo<OptionInfo[]>(() => {
    const { model, thinking } = choicesOf(before ?? []);
    return [model, thinking].filter((o) => !!o).map((o) => ({ ...o, value: options[`${agent?.id} ${o.id}`] ?? o.value }));
  }, [before, options, agent?.id]);
  const now = useRef(offered);
  now.current = offered;

  /** One that was made, but did not get its message. Trying again must not make another one. */
  const made = useRef<{ of: string; id: string }>(undefined);
  const [agentId, path] = [agent?.id ?? "", folder?.path ?? ""];
  const host = useMemo<ChatHost>(() => {
    const none = () => Promise.resolve();
    return {
      ...worker.chat(DRAFT),
      open: none,
      stop: none,
      commands: () => (agentId && path ? worker.call("worker.compose.commands", { agent: agentId, folder: path, session: null }) : Promise.resolve([])),
      find: (text) => worker.call("worker.compose.find", { folder: path, session: null, text }),
      setOption: async (o, value) => setOptions((all) => ({ ...all, [`${agentId} ${o}`]: value })),
      async prompt(id, parts) {
        const chosen = now.current.map((o): [string, string] => [o.id, o.value]);
        const of = JSON.stringify([agentId, path, chosen, space]);
        if (made.current?.of !== of) {
          const s = await worker.call("worker.session.create", { agent: agentId, folder: path, options: chosen, ...(space && { space }) });
          worker.remember(s);
          made.current = { of, id: s.id };
        }
        const { id: session } = made.current;
        await worker.call("worker.session.prompt", { session, id, parts });
        remember({ worker: place, agent: agentId, folder: path });
        go(sessionPath(place, session));
      },
    };
  }, [worker, agentId, path, place, go, space]);
  const chat = useMemo<ChatInfo>(() => ({ id: DRAFT, title: "", status: "new", about: null, until: null, last: 0, seen: 0, queue: [], options: offered, context: null }), [offered]);

  const given = useGiven();
  const take = () => {
    if (!given) return;
    giveToDecode(undefined);
    addToDraft(DRAFT, host, given);
  };
  return (
    <Stack gap="md">
      {given ? (
        <Alert tone="info" layout="banner">
          <Text grow>{`Choose the session for ${wordsOf(given)} in the menu, or start a new one.`}</Text>
          <Button size="sm" variant="secondary" disabled={link !== "open"} onClick={take}>Add it here</Button>
          <IconButton label="Do not send it" onClick={() => giveToDecode(undefined)}><X /></IconButton>
        </Alert>
      ) : null}
      <Stack direction="row" gap="sm" wrap>
        <Select aria-label="Worker" size="sm" span="auto" contentWidth="auto" value={place} onValueChange={onWorker} options={workers.map(({ place: w }) => ({ value: w.id, label: w.name, text: w.name, icon: <Laptop />, disabled: lost.has(w.id) && w.id !== place, description: lost.has(w.id) ? "Not reachable" : w.commands ? undefined : "Without commands" }))} />
        {folder ? <Select aria-label="Folder" size="sm" span="auto" contentWidth="auto" searchable={known.length > 8} value={folder.path} onValueChange={setPicked} options={known.map((f) => ({ value: f.path, text: `${names.name(place, f.path)} ${f.path}`, label: names.name(place, f.path), description: shortPath(f.path, info?.home), icon: <Folder /> }))} /> : null}
        <Button size="sm" variant="secondary" disabled={link !== "open"} onClick={() => setBrowse(true)}>
          <FolderSearch /> {folder || !folders.data ? "Browse…" : `Choose a folder on ${name}`}
        </Button>
        {asks ? <Select aria-label="Space" size="sm" span="auto" contentWidth="auto" placeholder="Choose a space" value={space ?? ""} onValueChange={setInto} options={spaces.map((s) => ({ value: s.id, label: s.name, icon: <Boxes /> }))} /> : null}
        {listed && spaces.length > 1 ? <Chip readOnly size="sm">{spaces.find((s) => s.id === listed.space)?.name ?? "No space"}</Chip> : null}
        {agent ? <Select aria-label="Agent" size="sm" span="auto" contentWidth="auto" value={agent.id} onValueChange={setAgent} options={agents.data!.map((a) => ({ value: a.id, label: a.name, text: a.name, icon: <AgentIcon id={a.id} />, description: a.ready ? (a.version ?? undefined) : "Not ready" }))} /> : null}
      </Stack>
      <Write chat={chat} host={host} draft={draft} actions={NONE} offline={link !== "open"} onStop={() => {}} placeholder="What should the agent do? / for commands, @ for files" sendLabel="Start" blocked={!agent?.ready || !folder || (asks && !space)} autoFocus={!touch} />
      {asks && !space ? <Text variant="hint">{`${folder.name} is new here. Its space decides which skills, servers and sub-agents its sessions get.`}</Text> : null}
      {link === "lost" ? <Alert tone="warning" icon action={{ label: "Try again", onClick: worker.again }}>{problem ?? `${name} cannot be reached at the moment.`}</Alert> : null}
      {agents.error || folders.error ? <Alert tone="danger" icon action={{ label: "Try again", onClick: () => void again(worker, "worker.agent.list", "worker.folder.list") }}>{messageOf(agents.error ?? folders.error)}</Alert> : null}
      {agent && !agent.ready ? (
        <Alert tone="warning" icon title={`${agent.name} is not ready on ${name}`} action={{ label: "Check again", onClick: () => doIt(worker.call("worker.agent.check", { agent: agent.id }), () => void again(worker, "worker.agent.list")) }}>
          {(agent.problem ?? "It is not known why.").replaceAll("`", "")}
        </Alert>
      ) : null}
      {commands ? null : <Alert tone="info" icon>Commands are switched off on this worker. Agents can read and change files here, but not build, test or use git.</Alert>}
      {browse ? (
        <BrowseFolders
          worker={worker}
          home={info?.home}
          start={folder && above(folder.path)}
          onPick={(path) => {
            setBrowse(false);
            void again(worker, "worker.folder.list").then(() => setPicked(path));
          }}
          onClose={() => setBrowse(false)}
        />
      ) : null}
      {around.hub ? null : <Text variant="hint">You are not signed in to TwoDB, so shared settings are missing.</Text>}
    </Stack>
  );
}
const NONE = [] as const;
const above = (path: string) => path.replace(/\/+[^/]*\/*$/, "") || "/";

function SessionCard({ of: { worker, session: s, gone } }: { of: Placed }) {
  const { base, workers } = useDecode();
  const folders = useFolders();
  const go = useGo();
  const path = sessionPath(worker, s.id);
  return (
    <ItemCard hatched media={<Tile name={s.agent} icon={<AgentIcon id={s.agent} />} />} title={s.title || "New session"} href={base + path} onOpen={() => go(path)} description={`${folders.name(worker, s.folder)} · ${workers.find((w) => w.place.id === worker)?.place.name ?? ""}`} badge={<StatusChip of={s} gone={gone} />} footer={<span role="presentation">{ago(s.used)}</span>}>
      {s.about ? <Text type="body-muted">{s.about}</Text> : null}
    </ItemCard>
  );
}

/** The first thing that a new user sees. */
function NoWorker({ phone, far }: { phone: boolean; far: readonly { name: string }[] }) {
  return (
    <Stack gap="lg">
      <EmptyState icon={<Laptop />} title="Add a machine" description={`Agents work on a computer, not ${phone ? "on this phone" : "in this window"}. A small program there, the worker, keeps them going.`} />
      {far.length ? <Alert tone="info" icon>{`${far.map((w) => w.name).join(", ")} can only be used on the machine itself, as it is in no private network such as Tailscale or NetBird.`}</Alert> : null}
      <HowToAdd />
      <Text variant="hint">{phone ? "This phone has to be in the same private network as the machine, for example with its VPN app on." : "It appears here by itself."}</Text>
    </Stack>
  );
}
export function HowToAdd() {
  const { server } = useDecode().host;
  return (
    <Stack gap="md">
      <Rows>
        <Row media={<Laptop />} title="On a Mac" description="Install the Decode app and choose “Set up”." />
        <Row media={<Laptop />} title="On Linux" description="Start twodb-worker, then sign it in with the command below." />
      </Rows>
      <CopyField label="Command" value={`twodb-worker login ${server ?? "app.twodb.io"}`} />
    </Stack>
  );
}

/** Goes through the folders of the machine. Enter in the field opens what was typed, and never ends the dialog. */
function BrowseFolders({ worker, home, start, onPick, onClose }: { worker: Worker; home?: string; start?: string; onPick: (path: string) => void; onClose: () => void }) {
  const [here, setHere] = useState<Browsed>();
  const [typed, setTyped] = useState(start ? shortPath(start, home) : "~");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const turn = useRef(0);
  const open = useCallback(
    async (to: string) => {
      const mine = ++turn.current;
      setTyped(shortPath(to, home));
      setBusy(true);
      setError(undefined);
      try {
        const got = await worker.call("worker.folder.browse", { path: to });
        if (mine !== turn.current) return;
        setHere(got);
        setTyped(shortPath(got.path, home));
      } catch (e) {
        if (mine === turn.current) setError(messageOf(e));
      }
      if (mine === turn.current) setBusy(false);
    },
    [worker, home],
  );
  useEffect(() => void open(start ?? "~"), []); // eslint-disable-line react-hooks/exhaustive-deps
  const trimmed = typed.trim().replace(/(.)\/+$/, "$1");
  const same = !!here && !error && shortPath(trimmed, home) === shortPath(here.path, home);
  const use = async () => {
    setBusy(true);
    try {
      onPick((await worker.call("worker.folder.add", { path: here!.path })).path);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <FormDialog open size="lg" onOpenChange={onClose} title={`Choose a folder on ${worker.place.name}`} submitLabel={same ? `Use ${nameOf(here.path)}` : "Open this folder"} busy={busy} submitDisabled={!trimmed} onSubmit={() => void (same ? use() : open(trimmed))}>
      <Field label="Folder" hint="Type a path and press Enter to open it, or choose one below." error={error}>
        <Input
          value={typed}
          autoFocus
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => {
            setTyped(e.target.value);
            setError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (trimmed) void open(trimmed);
          }}
        />
      </Field>
      <Stack direction="row" gap="sm" align="center">
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void open("~")}><House /> Home</Button>
        <Button type="button" size="sm" variant="secondary" disabled={busy || !here?.parent} onClick={() => void open(here!.parent!)}><ArrowUp /> Up</Button>
        {here ? <Text variant="mono" truncate>{shortPath(here.path, home)}</Text> : null}
      </Stack>
      {busy ? (
        <Text variant="muted" role="status">Loading…</Text>
      ) : here?.folders.length ? (
        <OpenRows label={`Folders in ${nameOf(here.path)}`}>
          {here.folders.map((f) => (
            <OpenRow key={f} title={nameOf(f)} media={<Folder />} onOpen={() => void open(f.startsWith("/") ? f : `${here.path.replace(/\/$/, "")}/${f}`)} />
          ))}
        </OpenRows>
      ) : here ? (
        <Text variant="muted">There are no folders in {nameOf(here.path)}.</Text>
      ) : null}
    </FormDialog>
  );
}
