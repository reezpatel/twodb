import { addToDraft, Chat, Log, type AppAction } from "@twodb/agent-chat";
import type { SessionInfo } from "@twodb/agent-chat/api";
import { AppShellBody, Button, Drawer, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, EmptyState, IconButton, PlanSteps, Progress, SidePanel, SidePanelHeader, Stack, Tabs, Text, useLargeViewport } from "@twodb/blocks";
import { Bell, CodeXml, Ellipsis, GitCompare, History, NotebookPen, PanelRight, ScanSearch, SquareTerminal, Unplug, X } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useParams } from "react-router";
import { nameOf, shortPath } from "../lib/order.ts";
import type { Worker } from "../lib/worker.ts";
import { sessionPath, useDecode, useGo, useWorker, useWorkerState } from "../parts/context.tsx";
import { giveToDecode, useGiven } from "../parts/given.ts";
import { StatusChip } from "../parts/show.tsx";
import { ChangesPanel } from "./Changes.tsx";
import { CheckpointsPanel } from "./Checkpoints.tsx";
import { EditorPanel } from "./Editor.tsx";
import { InspectorPanel } from "./Inspector.tsx";
import { NotesPanel } from "./Notes.tsx";
import type { PanelProps } from "./Panel.tsx";
import { PokesPanel } from "./Pokes.tsx";
import { RunsPanel } from "./Runs.tsx";
import { SessionDialog, SessionMenu, type SessionAsk } from "./session-menu.tsx";

interface Part {
  id: string;
  name: string;
  icon: ReactNode;
  /** Only where programs can run. */
  commands?: boolean;
  /** Only for our own agent. */
  own?: boolean;
  /** Only where the program around the screens can show one. */
  editor?: boolean;
  View: (p: PanelProps) => ReactNode;
}
const PARTS: Part[] = [
  { id: "changes", name: "Changes", icon: <GitCompare size={16} />, View: ChangesPanel },
  { id: "runs", name: "Terminal", icon: <SquareTerminal size={16} />, commands: true, View: RunsPanel },
  { id: "editor", name: "Editor", icon: <CodeXml size={16} />, commands: true, editor: true, View: EditorPanel },
  { id: "pokes", name: "Pokes", icon: <Bell size={16} />, View: PokesPanel },
  { id: "checkpoints", name: "Checkpoints", icon: <History size={16} />, View: CheckpointsPanel },
  { id: "notes", name: "Notes", icon: <NotebookPen size={16} />, View: NotesPanel },
  { id: "inspector", name: "Inspector", icon: <ScanSearch size={16} />, own: true, View: InspectorPanel },
];
/** Beside the tools: what the agent wants to do. It has a drawer of its own in the same place. */
const PLAN = "plan";

/** For the header of the app. */
export function SessionActions({ worker, session: s, part }: PanelProps & { part?: string }) {
  const large = useLargeViewport();
  const go = useGo();
  const { link } = useWorkerState(worker);
  const [ask, setAsk] = useState<SessionAsk>();
  const tools = !!part && part !== PLAN;
  return (
    <>
      {large ? <StatusChip of={s} gone={link !== "open"} /> : null}
      <IconButton label={tools ? "Hide the tools" : "Show the tools"} aria-expanded={tools} size={large ? "md" : "lg"} onClick={() => go(sessionPath(worker.place.id, s.id, tools ? "" : "changes"), { replace: !!part })}>
        <PanelRight />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label="More" size={large ? "md" : "lg"}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <SessionMenu worker={worker} of={s} open onAsk={setAsk} />
        </DropdownMenuContent>
      </DropdownMenu>
      {ask ? <SessionDialog worker={worker} of={s} open ask={ask} onClose={() => setAsk(undefined)} /> : null}
    </>
  );
}

/** The chat, and at the right the tools for its folder. */
export function SessionPage() {
  const { worker: id, session, part } = useParams();
  const worker = useWorker(id);
  const { others, connecting } = useDecode();
  if (worker) return <Of key={`${id} ${session}`} worker={worker} id={session!} part={part} />;
  if (connecting) return <EmptyState size="fill" title="Connecting…" />;
  return <EmptyState size="fill" icon={<Unplug />} title={others.some((o) => o.id === id) ? "This worker cannot be reached from here" : "This worker is not in the list any more"} />;
}
function Of({ worker, id, part }: { worker: Worker; id: string; part?: string }) {
  const { sessions, link } = useWorkerState(worker);
  const go = useGo();
  const session = sessions.get(id);
  if (session) return <Open worker={worker} session={session} part={part} />;
  if (link === "open") return <EmptyState size="fill" icon={<Unplug />} title="This session does not exist any more" action={<Button onClick={() => go("")}>Start a new one</Button>} />;
  return <EmptyState size="fill" icon={<Unplug />} title={link === "lost" ? "The worker cannot be reached" : "Connecting…"} action={link === "lost" ? <Button onClick={worker.again}>Try again</Button> : undefined} />;
}

function Open({ worker, session, part }: { worker: Worker; session: SessionInfo; part?: string }) {
  const { id } = session;
  const { link, info } = useWorkerState(worker);
  const { host: around } = useDecode();
  const go = useGo();
  const large = useLargeViewport();
  const host = useMemo(() => worker.chat(id), [worker, id]);
  const log = useMemo(() => new Log(host), [host]);
  const commands = info?.commands ?? worker.place.commands;
  const parts = PARTS.filter((p) => (!p.commands || commands) && (!p.own || session.agent === "decode") && (!p.editor || around.openEditor));
  const open = parts.find((p) => p.id === part);
  const show = (to?: string) => go(sessionPath(worker.place.id, id, to), { replace: !!part });
  const actions = useMemo<AppAction[]>(
    () => [
      { name: "new", description: "Starts a new session", run: () => go("") },
      ...(commands ? [{ name: "terminal", description: "Opens the terminal", run: () => go(sessionPath(worker.place.id, id, "runs")) }] : []),
      { name: "changes", description: "Shows what was changed in the folder", run: () => go(sessionPath(worker.place.id, id, "changes")) },
    ],
    [go, worker, id, commands],
  );
  const onChat = useMemo(() => (chat: string) => go(sessionPath(worker.place.id, chat)), [go, worker]);
  const onPlan = useMemo(() => () => go(sessionPath(worker.place.id, id, PLAN)), [go, worker, id]);

  const given = useGiven();
  // Only what was there when the user came here. A session that was open already was not chosen for it.
  const [came] = useState(given);
  const takes = !!given && given === came && !session.parent && link === "open";
  useEffect(() => {
    if (!takes || !given) return;
    giveToDecode(undefined);
    addToDraft(id, host, given);
  }, [takes, given, id, host]);

  return (
    <AppShellBody>
      <Stack grow fill inert={!large && !!open}>
        <Chat
          chat={session}
          host={host}
          log={log}
          actions={actions}
          readOnly={!!session.parent}
          onChat={onChat}
          onPlan={onPlan}
          empty={<EmptyState title={`Works in ${nameOf(session.folder)}`} description={`${shortPath(session.folder, info?.home)} on ${worker.place.name}`} />}
        />
      </Stack>
      {/* On a phone it is over the chat, with all of the width. */}
      <SidePanel variant="fixed" mode={large ? "push" : "overlay"} open={!!open} onOpenChange={() => show()} defaultWidth={Math.min(520, Math.max(380, Math.round(window.innerWidth * 0.36)))} minWidth={380} maxWidth={760} maxOverlayWidth={window.innerWidth} aria-label="Tools" resizeLabel="Resize the tools">
        {open ? (
          <>
            <SidePanelHeader>
              <Tabs
                label="Tools"
                value={open.id}
                onValueChange={show}
                items={parts.map((p) => ({
                  value: p.id,
                  label: (
                    <Stack title={p.name}>
                      {p.icon}
                      <span className="sr-only">{p.name}</span>
                    </Stack>
                  ),
                }))}
              />
              <IconButton label="Hide the tools" onClick={() => show()}>
                <X />
              </IconButton>
            </SidePanelHeader>
            <open.View key={open.id} worker={worker} session={session} />
          </>
        ) : null}
      </SidePanel>
      <Plan log={log} open={part === PLAN} large={large} onOpen={(on) => show(on ? PLAN : undefined)} />
    </AppShellBody>
  );
}

/** It pushes the chat aside, and floats over it where there is no room. */
function Plan({ log, open, large, onOpen }: { log: Log; open: boolean; large: boolean; onOpen: (on: boolean) => void }) {
  const { plan } = useSyncExternalStore(log.watch, log.now);
  if (!plan.length) return null;
  const done = plan.filter((p) => p.state === "completed").length;
  const text = `${done} of ${plan.length} done`;
  return (
    <Drawer mode={large ? "push" : "overlay"} size={340} title="Plan" open={open} onOpenChange={onOpen}>
      <Stack gap="md">
        <Text variant="caption">{text}</Text>
        <Progress label={text} value={(done / plan.length) * 100} />
        <PlanSteps steps={plan} />
      </Stack>
    </Drawer>
  );
}
