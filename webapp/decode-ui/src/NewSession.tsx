import { codeOf, messageOf } from "@twodb/app-kit";
import { Alert, Button, Field, FormDialog, Input, OpenRow, OpenRows, Page, PageHeader, Select, Stack, Text } from "@twodb/blocks";
import { ArrowUp, Folder, FolderPlus, House } from "lucide-react";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { nameOf, shortPath } from "./lib/order.ts";
import type { Worker } from "./lib/worker.ts";
import { sessionPath, useAgain, useAsk, useDecode, useDo, useWorkerState } from "./parts/context.tsx";

const LAST = "decode-new";
const last = (): { worker?: string; agent?: string; folder?: string } => {
  try {
    return JSON.parse(localStorage.getItem(LAST) ?? "{}");
  } catch {
    return {};
  }
};

export function NewSession() {
  const { workers, others } = useDecode();
  const [asked] = useSearchParams();
  const [chosen, setChosen] = useState(asked.get("worker") ?? last().worker);
  const worker = workers.find((w) => w.place.id === chosen) ?? workers.find((w) => w.place.commands) ?? workers[0];
  return (
    <Page as="div" width="narrow">
      <PageHeader title="New session" description="Choose where the agent works. You write the first message after that." />
      {worker ? (
        <Stack gap="lg">
          {workers.length > 1 ? (
            <Field label="Worker">
              <Select value={worker.place.id} onValueChange={setChosen} options={workers.map((w) => ({ value: w.place.id, label: w.place.name, description: w.place.commands ? undefined : "Without commands" }))} />
            </Field>
          ) : null}
          <Choose key={worker.place.id} worker={worker} folder={asked.get("folder") ?? undefined} />
        </Stack>
      ) : (
        <Alert tone="info" title="No worker yet">
          {others.length ? "None of your workers can be reached from here." : "Install twodb-worker on the machine where the agents should work, and sign it in."}
        </Alert>
      )}
    </Page>
  );
}

function Choose({ worker, folder: asked }: { worker: Worker; folder?: string }) {
  const navigate = useNavigate();
  const again = useAgain();
  const doIt = useDo();
  const state = useWorkerState(worker);
  const agents = useAsk(worker, "worker.agent.list", {});
  const folders = useAsk(worker, "worker.folder.list", {});
  const [agent, setAgent] = useState(last().agent ?? "decode");
  const [picked, setFolder] = useState(asked ?? (last().worker === worker.place.id ? last().folder : undefined));
  const [add, setAdd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (state.link === "lost")
    return (
      <Alert tone="warning" action={{ label: "Try again", onClick: worker.again }}>
        {state.problem ?? `${worker.place.name} cannot be reached at the moment.`}
      </Alert>
    );
  if (!agents.data || !folders.data) return <Text variant="muted">{messageOf(agents.error ?? folders.error ?? new Error("Loading…"))}</Text>;
  const it = agents.data.find((a) => a.id === agent) ?? agents.data.find((a) => a.ready) ?? agents.data[0];
  const list = folders.data.filter((f) => !f.missing);
  const folder = list.find((f) => f.path === picked) ?? list[0];
  const home = state.info?.home;
  const start = async () => {
    if (!it || !folder) return;
    setBusy(true);
    setError(undefined);
    try {
      const s = await worker.call("worker.session.create", { agent: it.id, folder: folder.path });
      try {
        localStorage.setItem(LAST, JSON.stringify({ worker: worker.place.id, agent: it.id, folder: folder.path }));
      } catch {
        // Private windows may not allow it.
      }
      void navigate(sessionPath(worker.place.id, s.id));
    } catch (e) {
      setError(codeOf(e) === "offline" ? "The worker cannot be reached at the moment." : messageOf(e));
      setBusy(false);
    }
  };
  return (
    <>
      {worker.place.commands ? null : <Alert tone="info">Commands are switched off on this worker. Agents can read and change files here, but not build, test or use git.</Alert>}
      <Field label="Folder" action={<Button variant="link" size="xs" onClick={() => setAdd(true)}><FolderPlus /> Another folder</Button>}>
        {folder ? (
          <Select aria-label="Folder" searchable={list.length > 8} value={folder.path} onValueChange={setFolder} options={list.map((f) => ({ value: f.path, text: `${f.name} ${f.path}`, label: f.name, description: shortPath(f.path, home), icon: <Folder /> }))} />
        ) : (
          <Button variant="dashed" onClick={() => setAdd(true)}>
            <FolderPlus /> Choose the first folder
          </Button>
        )}
      </Field>
      <Field label="Agent" error={it && !it.ready ? it.problem : undefined} action={it && !it.ready ? <Button variant="link" size="xs" onClick={() => doIt(worker.call("worker.agent.check", { agent: it.id }), () => void again(worker, "worker.agent.list"))}>Check again</Button> : undefined}>
        <Select aria-label="Agent" value={it?.id} onValueChange={setAgent} options={agents.data.map((a) => ({ value: a.id, label: a.name, description: a.ready ? (a.version ?? undefined) : (a.problem ?? "Not ready") }))} />
      </Field>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Stack direction="row">
        <Button size="lg" loading={busy} disabled={!it?.ready || !folder} onClick={() => void start()}>
          Start
        </Button>
      </Stack>
      {add ? (
        <AddFolder
          worker={worker}
          onClose={() => setAdd(false)}
          onAdded={(path) => {
            setAdd(false);
            void again(worker, "worker.folder.list").then(() => setFolder(path));
          }}
        />
      ) : null}
    </>
  );
}

export function AddFolder({ worker, onClose, onAdded }: { worker: Worker; onClose: () => void; onAdded: (path: string) => void }) {
  const [at, setAt] = useState<string>();
  const [typed, setTyped] = useState<string>();
  const here = useAsk(worker, "worker.folder.browse", { path: at });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const path = typed ?? here.data?.path ?? at ?? "";
  const go = (to: string | undefined) => {
    setTyped(undefined);
    setError(undefined);
    setAt(to);
  };
  const add = async () => {
    setBusy(true);
    try {
      onAdded((await worker.call("worker.folder.add", { path })).path);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={onClose} title="Choose a folder" description={`On ${worker.place.name}`} submitLabel="Use this folder" busy={busy} submitDisabled={!path} error={error ?? (here.error && messageOf(here.error))} onSubmit={() => void add()}>
      <Field label="Folder">
        <Input
          value={path}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || typed === undefined) return;
            // First look into it, then use it.
            e.preventDefault();
            go(typed);
          }}
        />
      </Field>
      <Stack direction="row" gap="sm">
        <Button variant="secondary" size="sm" type="button" onClick={() => go(undefined)}>
          <House /> Home
        </Button>
        <Button variant="secondary" size="sm" type="button" disabled={!here.data?.parent} onClick={() => go(here.data!.parent!)}>
          <ArrowUp /> Up
        </Button>
      </Stack>
      {here.data ? (
        here.data.folders.length ? (
          <OpenRows label="Folders in it">
            {here.data.folders.map((f) => (
              <OpenRow key={f} title={nameOf(f)} media={<Folder />} onOpen={() => go(f.startsWith("/") ? f : `${here.data!.path.replace(/\/$/, "")}/${f}`)} />
            ))}
          </OpenRows>
        ) : (
          <Text variant="muted">There are no folders in it.</Text>
        )
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </FormDialog>
  );
}
