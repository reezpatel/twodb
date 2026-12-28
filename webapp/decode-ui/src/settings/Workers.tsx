import type { HubCode } from "@twodb/agent-chat/api";
import { AskDialog, messageOf, TextDialog } from "@twodb/app-kit";
import { Alert, Button, Chip, CopyField, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, EmptyState, Fact, Facts, Field, FormDialog, Grid, IconButton, Input, ItemCard, PageHeader, Row, Rows, Section, Stack, Text, Tile } from "@twodb/blocks";
import { Ellipsis, Laptop, LogOut, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import type { WorkerRow } from "../api/decode.ts";
import type { Worker, WorkerState } from "../lib/worker.ts";
import { HowToAdd } from "../NewSession.tsx";
import { useAgain, useAsk, useDecode, useDo, useGo, useWorkerState } from "../parts/context.tsx";
import { AgentIcon, ago, many } from "../parts/show.tsx";

const LinkChip = ({ link }: { link?: WorkerState["link"] }) => (
  <Chip readOnly dot size="sm" tone={link === "open" ? "success" : "neutral"}>
    {link === "open" ? "Connected" : link === "connecting" ? "Connecting" : "Not reachable"}
  </Chip>
);
/** Of the hub, of this program, or both. */
interface One {
  id: string;
  row?: WorkerRow;
  worker?: Worker;
}
export function WorkersPage() {
  const { shared, workers, me, host } = useDecode();
  const { item } = useParams();
  const [add, setAdd] = useState(false);
  const rows = shared?.workers ?? [];
  const all: One[] = [...workers.map((worker) => ({ id: worker.place.id, worker, row: rows.find((r) => r.id === worker.place.id) })), ...rows.filter((r) => !workers.some((w) => w.place.id === r.id)).map((row) => ({ id: row.id as string, row }))];
  if (item) {
    const one = all.find((o) => o.id === item);
    if (!one) return <EmptyState icon={<Laptop />} title="This worker is not in the list any more" />;
    return one.worker ? <Near key={item} of={{ ...one, worker: one.worker }} /> : <Far key={item} row={one.row!} mine={one.row!.user_id === me?.user} />;
  }
  return (
    <>
      <PageHeader title="Workers" description="A worker is a program on a machine. Agents, terminals and conversations are there, and go on when this window is closed." actions={host.hub ? <Button size="sm" variant="secondary" onClick={() => setAdd(true)}>Add a machine</Button> : null} />
      {all.length ? (
        <Grid columns="cards" gap="lg">
          {all.map((o) => (o.worker ? <NearCard key={o.id} worker={o.worker} /> : <FarCard key={o.id} row={o.row!} mine={o.row!.user_id === me?.user} />))}
        </Grid>
      ) : (
        <EmptyState icon={<Laptop />} title="No workers yet" description="Install twodb-worker on a machine and sign it in there." />
      )}
      {add ? (
        <FormDialog open onOpenChange={() => setAdd(false)} title="Add a machine" submitLabel="" hideSubmit cancelLabel="Close" onSubmit={() => {}}>
          <HowToAdd />
          <Text variant="hint">It appears here by itself.</Text>
        </FormDialog>
      ) : null}
    </>
  );
}
function useOpen(id: string) {
  const { base } = useDecode();
  const go = useGo();
  const path = `/settings/workers/${encodeURIComponent(id)}`;
  return { href: base + path, onOpen: () => go(path) };
}
function NearCard({ worker }: { worker: Worker }) {
  const { info, link } = useWorkerState(worker);
  const agents = useAsk(worker, "worker.agent.list", {});
  const { id, name, commands } = worker.place;
  return (
    <ItemCard
      hatched
      media={<Tile name={name} icon={<Laptop />} />}
      title={name}
      {...useOpen(id)}
      description={info ? `${info.system}, ${info.version}` : "Not known yet"}
      badge={<LinkChip link={link} />}
      footer={
        <>
          <span role="presentation">{agents.data ? `${many(agents.data.filter((a) => a.ready).length, "agent")} ready` : "Agents not known"}</span>
          <span role="presentation">{commands ? "Runs commands" : "Without commands"}</span>
        </>
      }
    />
  );
}
function FarCard({ row, mine }: { row: WorkerRow; mine: boolean }) {
  return (
    <ItemCard
      hatched
      media={<Tile name={row.name} icon={<Laptop />} />}
      title={row.name}
      {...useOpen(row.id)}
      description={`${row.system}, ${row.version}`}
      badge={mine ? <LinkChip /> : <Chip readOnly size="sm">Of a member</Chip>}
      footer={
        <>
          <span role="presentation">{mine ? "Yours" : "Only they can use it"}</span>
          <span role="presentation">Seen {ago(row.seen_at)}</span>
        </>
      }
    />
  );
}

/** Name, state, and what can be changed in the list of the hub. */
function Header({ row, name, about, link, mine, onSignOut }: { row?: WorkerRow; name: string; about?: string; link?: WorkerState["link"]; mine: boolean; onSignOut?: () => void }) {
  const { host } = useDecode();
  const go = useGo();
  const [ask, setAsk] = useState<"rename" | "remove">();
  const change = row && mine ? row : undefined;
  return (
    <>
      <PageHeader
        media={<Tile name={name} icon={<Laptop />} size="lg" />}
        title={name}
        badges={<LinkChip link={link} />}
        description={about}
        actions={
          <>
            {change ? <Button variant="secondary" onClick={() => setAsk("rename")}><Pencil /> Rename</Button> : null}
            {change || onSignOut ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><IconButton label="More"><Ellipsis /></IconButton></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {onSignOut ? <DropdownMenuItem onSelect={onSignOut}><LogOut /> Sign out</DropdownMenuItem> : null}
                  {change ? <DropdownMenuItem variant="destructive" onSelect={() => setAsk("remove")}><Trash2 /> Remove</DropdownMenuItem> : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />
      {change && ask === "rename" ? <TextDialog title="Rename the worker" label="Name" submit="Rename" start={name} areas={["shared"]} run={(name) => host.hub!.call("decode.worker.rename", { id: change.id, name })} onClose={() => setAsk(undefined)} /> : null}
      {change && ask === "remove" ? (
        <AskDialog title={`Remove ${name}?`} submit="Remove" areas={["shared"]} run={() => host.hub!.call("decode.worker.remove", { id: change.id })} leave={() => go("/settings/workers")} onClose={() => setAsk(undefined)}>
          It leaves the list with its folders, and no app can connect to it any more. Nothing is deleted on the machine.
        </AskDialog>
      ) : null}
    </>
  );
}
function Far({ row, mine }: { row: WorkerRow; mine: boolean }) {
  return (
    <>
      <Header row={row} name={row.name} about={row.system} mine={mine} />
      <Stack gap="xl">
        <Alert tone="info" icon>{mine ? "It cannot be reached from here. It has to be in a private network such as Tailscale or NetBird." : "It belongs to another member of the workspace, and only they can use it."}</Alert>
        <Section title="Details">
          <Facts label="Details">
            <Fact name="Version">{row.version}</Fact>
            <Fact name="Commands">{row.commands ? "Can be run" : "Switched off"}</Fact>
            <Fact name="Last seen">{ago(row.seen_at)}</Fact>
          </Facts>
        </Section>
      </Stack>
    </>
  );
}

function Near({ of: { row, worker } }: { of: One & { worker: Worker } }) {
  const { shared, me, host } = useDecode();
  const state = useWorkerState(worker);
  const agents = useAsk(worker, "worker.agent.list", {});
  const hub = useAsk(worker, "worker.hub.state", {}, { every: 5_000 });
  const again = useAgain();
  const doIt = useDo();
  const [server, setServer] = useState<string>();
  const [out, setOut] = useState(false);
  const [checking, setChecking] = useState(false);
  const { info, link } = state;
  const { name } = worker.place;
  const home = hub.data?.home;
  const folders = shared?.folders.filter((f) => f.folder.worker_id === worker.place.id).map((f) => f.folder.name);
  const check = () => {
    setChecking(true);
    const all = agents.data?.map((a) => worker.call("worker.agent.check", { agent: a.id })) ?? [];
    doIt(Promise.all(all).then(() => again(worker, "worker.agent.list")).finally(() => setChecking(false)));
  };
  const problem = hub.data?.problem ?? home?.problem;
  return (
    <>
      <Header row={row} name={name} about={info?.system ?? row?.system} link={link} mine={row?.user_id === me?.user} onSignOut={home ? () => setOut(true) : undefined} />
      <Stack gap="xl">
        {link === "lost" ? <Alert tone="warning" icon title="It cannot be reached" action={{ label: "Try again", onClick: worker.again }}>{state.problem ?? "It has to be on, and in the same private network as this device."}</Alert> : null}
        {problem ? <Alert tone="warning" icon>{problem}</Alert> : null}
        {home?.problems?.length ? <Alert tone="warning" icon title="Not everything that is shared works here">{home.problems.map((p) => p.replaceAll("`", "")).join(" ")}</Alert> : null}
        {hub.error ? <Alert tone="danger" icon>{messageOf(hub.error)}</Alert> : null}
        {hub.data && !home ? (
          <Section title="Not signed in to TwoDB" description="Shared settings, memory and TwoRouter are missing there.">
            {hub.data.code ? <Code code={hub.data.code} /> : <Stack direction="row"><Button size="sm" onClick={() => setServer(host.server ?? "app.twodb.io")}>Sign in</Button></Stack>}
          </Section>
        ) : null}
        <Grid columns="main-side" gap="xl" align="start">
          <Section title="Agents" actions={<Button size="sm" variant="secondary" disabled={!agents.data} loading={checking} onClick={check}>Check again</Button>}>
            {agents.data ? (
              <Rows>
                {agents.data.map((a) => (
                  <Row key={a.id} media={<AgentIcon id={a.id} />} title={a.name} description={a.problem?.replaceAll("`", "") ?? a.version} actions={a.ready ? <Chip readOnly dot size="sm" tone="success">Ready</Chip> : <Chip readOnly dot size="sm" tone="warning">Not ready</Chip>} />
                ))}
              </Rows>
            ) : (
              <Text variant="muted">{agents.error ? messageOf(agents.error) : link === "lost" ? "They are only known while it can be reached." : "Loading…"}</Text>
            )}
          </Section>
          <Section title="Details">
            <Facts label="Details">
              <Fact name="Version">{info?.version ?? row?.version ?? "Not known"}</Fact>
              <Fact name="Commands">{(info?.commands ?? worker.place.commands) ? "Can be run" : "Switched off"}</Fact>
              <Fact name="Signed in">{home ? `As ${home.user_name}, in ${home.workspace_name} on ${home.server}` : hub.data ? "No" : "Not known"}</Fact>
              {home?.synced ? <Fact name="Settings are from">{ago(home.synced)}</Fact> : null}
              {folders ? <Fact name="Folders">{folders.join(", ") || "None"}</Fact> : null}
            </Facts>
          </Section>
        </Grid>
      </Stack>
      {server !== undefined ? (
        <FormDialog open onOpenChange={() => setServer(undefined)} title={`Sign in ${name}`} submitLabel="Continue" submitDisabled={!server.trim()} onSubmit={() => (doIt(worker.call("worker.hub.sign_in", { server: server.trim() }), () => void again(worker, "worker.hub.state")), setServer(undefined))}>
          <Field label="Server">
            <Input value={server} onChange={(e) => setServer(e.target.value)} autoFocus />
          </Field>
        </FormDialog>
      ) : null}
      {out ? (
        <AskDialog title={`Sign out ${name}?`} submit="Sign out" areas={["shared"]} run={() => worker.call("worker.hub.sign_out", {}).then(() => again(worker, "worker.hub.state"))} onClose={() => setOut(false)}>
          Shared settings and memory go from this machine. The sessions stay.
        </AskDialog>
      ) : null}
    </>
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
