import type { HubCode } from "@twodb/agent-chat/api";
import { AskDialog, TextDialog, messageOf } from "@twodb/app-kit";
import { Alert, Badge, Button, CopyField, EmptyState, Field, FormDialog, IconButton, Input, PageHeader, Row, Rows, Section, Stack, StateDot, Text } from "@twodb/blocks";
import { Laptop, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { WorkerRow } from "../api/decode.ts";
import type { Worker } from "../lib/worker.ts";
import { useAgain, useAsk, useDecode, useDo, useWorkerState } from "../parts/context.tsx";

export function WorkersPage() {
  const { shared, workers, me, host } = useDecode();
  const [rename, setRename] = useState<WorkerRow>();
  const [remove, setRemove] = useState<WorkerRow>();
  const rows = shared?.workers ?? [];
  const row = (id: string) => rows.find((w) => w.id === id);
  const far = rows.filter((r) => !workers.some((w) => w.place.id === r.id));
  const actions = (r: WorkerRow | undefined) =>
    r && r.user_id === me?.user ? (
      <>
        <IconButton label={`Rename ${r.name}`} onClick={() => setRename(r)}><Pencil /></IconButton>
        <IconButton label={`Remove ${r.name}`} variant="danger" onClick={() => setRemove(r)}><Trash2 /></IconButton>
      </>
    ) : null;
  return (
    <>
      <PageHeader title="Workers" description="A worker is a program on a machine. Agents, terminals and conversations are there, and go on when this window is closed." />
      {workers.map((w) => (
        <Near key={w.place.id} worker={w} actions={actions(row(w.place.id))} />
      ))}
      {far.length ? (
        <Section title="Not reachable from here">
          <Rows>
            {far.map((r) => (
              <Row key={r.id} media={<Laptop />} title={r.name} badges={r.commands ? null : <Badge size="sm">Without commands</Badge>} description={`${r.system}, ${r.version} · ${r.user_id === me?.user ? "yours" : "of another member"} · last seen ${new Date(r.seen_at).toLocaleString()}`} actions={actions(r)} />
            ))}
          </Rows>
        </Section>
      ) : null}
      {!workers.length && !far.length ? <EmptyState icon={<Laptop />} title="No workers yet" description="Install twodb-worker on a machine and sign it in there." /> : null}
      {rename ? <TextDialog title="Rename the worker" label="Name" submit="Rename" start={rename.name} areas={["shared"]} run={(name) => host.hub!.call("decode.worker.rename", { id: rename.id, name })} onClose={() => setRename(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Remove ${remove.name}?`} submit="Remove" areas={["shared"]} run={() => host.hub!.call("decode.worker.remove", { id: remove.id })} onClose={() => setRemove(undefined)}>
          It leaves the list with its folders, and no app can connect to it any more. Nothing is deleted on the machine.
        </AskDialog>
      ) : null}
    </>
  );
}

function Near({ worker, actions }: { worker: Worker; actions: React.ReactNode }) {
  const state = useWorkerState(worker);
  const agents = useAsk(worker, "worker.agent.list", {});
  const hub = useAsk(worker, "worker.hub.state", {}, { every: 5_000 });
  const again = useAgain();
  const doIt = useDo();
  const [server, setServer] = useState<string>();
  const [out, setOut] = useState(false);
  const { info, link } = state;
  const home = hub.data?.home;
  return (
    <Section
      title={<Stack direction="row" gap="sm" align="center"><StateDot state={link === "open" ? "done" : link === "lost" ? "gone" : "new"} label={link === "open" ? "Connected" : link === "lost" ? "Not reachable" : "Connecting"} />{worker.place.name}</Stack>}
      description={info ? `${info.system}, ${info.version}${info.commands ? "" : ", without commands"}` : undefined}
      actions={actions}
    >
      {link === "lost" ? <Alert tone="warning" action={{ label: "Try again", onClick: worker.again }}>{state.problem ?? "It cannot be reached at the moment."}</Alert> : null}
      {agents.data ? (
        <Rows>
          {agents.data.map((a) => (
            <Row key={a.id} title={a.name} badges={a.ready ? <Badge size="sm" tone="success">Ready</Badge> : <Badge size="sm" tone="warning">Not ready</Badge>} description={a.problem ?? a.version} actions={<Button variant="quiet" size="sm" onClick={() => doIt(worker.call("worker.agent.check", { agent: a.id }), () => void again(worker, "worker.agent.list"))}>Check again</Button>} />
          ))}
        </Rows>
      ) : null}
      {hub.data ? (
        home ? (
          <Stack direction="row" gap="sm" align="center" wrap>
            <Text variant="muted" grow>
              Signed in to {home.server} as {home.user_name}, in {home.workspace_name}.{home.synced ? ` Up to date at ${new Date(home.synced).toLocaleTimeString()}.` : ""}
            </Text>
            <Button variant="outlineDanger" size="sm" onClick={() => setOut(true)}>Sign out</Button>
          </Stack>
        ) : (
          <Stack gap="sm">
            <Text variant="muted">Not signed in to TwoDB. Shared settings, memory and TwoRouter are missing there.</Text>
            {hub.data.code ? <Code code={hub.data.code} /> : <Stack direction="row"><Button size="sm" onClick={() => setServer("app.twodb.io")}>Sign in</Button></Stack>}
          </Stack>
        )
      ) : null}
      {hub.data?.problem || home?.problem ? <Alert tone="warning">{hub.data?.problem ?? home?.problem}</Alert> : null}
      {hub.error ? <Alert tone="danger">{messageOf(hub.error)}</Alert> : null}
      {server !== undefined ? (
        <FormDialog open onOpenChange={() => setServer(undefined)} title={`Sign in ${worker.place.name}`} submitLabel="Continue" submitDisabled={!server.trim()} onSubmit={() => (doIt(worker.call("worker.hub.sign_in", { server: server.trim() }), () => void again(worker, "worker.hub.state")), setServer(undefined))}>
          <Field label="Server">
            <Input value={server} onChange={(e) => setServer(e.target.value)} autoFocus />
          </Field>
        </FormDialog>
      ) : null}
      {out ? (
        <AskDialog title={`Sign out ${worker.place.name}?`} submit="Sign out" areas={["shared"]} run={() => worker.call("worker.hub.sign_out", {}).then(() => again(worker, "worker.hub.state"))} onClose={() => setOut(false)}>
          Shared settings and memory go from this machine. The sessions stay.
        </AskDialog>
      ) : null}
    </Section>
  );
}
function Code({ code }: { code: HubCode }) {
  return (
    <Stack gap="xs">
      <Text>Open the settings of TwoDB, add a device there and type this code:</Text>
      <CopyField label="Code" value={code.code} />
      <Text variant="hint">Valid until {new Date(code.expires).toLocaleTimeString()}</Text>
    </Stack>
  );
}
