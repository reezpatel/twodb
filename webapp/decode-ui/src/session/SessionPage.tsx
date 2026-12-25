import { addToDraft, Chat, stateOf, type AppAction } from "@twodb/agent-chat";
import type { SessionInfo } from "@twodb/agent-chat/api";
import { AskDialog, TextDialog, useToasts } from "@twodb/app-kit";
import {
  AppShellHeader, Badge, Button, ButtonGroup, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger, EmptyState, IconButton, Spacer, SplitView, Stack, StateDot, Text, useLargeViewport,
} from "@twodb/blocks";
import { Archive, ArrowLeft, Bell, CodeXml, Ellipsis, GitCompare, History, NotebookPen, Pencil, ScanSearch, SquareTerminal, Trash2, Unplug } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { giveToDecode, useGiven } from "../parts/given.ts";
import { useNavigate, useParams } from "react-router";
import { nameOf, shortPath } from "../lib/order.ts";
import type { Worker } from "../lib/worker.ts";
import { childrenOf, sessionPath, useDecode, useDo, useWorker, useWorkerState } from "../parts/context.tsx";
import { ChangesPanel } from "./Changes.tsx";
import { CheckpointsPanel } from "./Checkpoints.tsx";
import { EditorPanel } from "./Editor.tsx";
import { InspectorPanel } from "./Inspector.tsx";
import { NotesPanel } from "./Notes.tsx";
import { PokesPanel } from "./Pokes.tsx";
import { RunsPanel } from "./Runs.tsx";

export interface PanelProps {
  worker: Worker;
  session: SessionInfo;
}
interface Part {
  name: string;
  icon: ReactNode;
  /** Only where programs can run. */
  commands?: boolean;
  /** Only for our own agent. */
  own?: boolean;
  /** Only where the program around the screens can show one. */
  editor?: boolean;
  panel: (p: PanelProps) => ReactNode;
}
const PARTS: Record<string, Part> = {
  changes: { name: "Changes", icon: <GitCompare />, panel: ChangesPanel },
  runs: { name: "Terminal and jobs", icon: <SquareTerminal />, commands: true, panel: RunsPanel },
  editor: { name: "Editor", icon: <CodeXml />, commands: true, editor: true, panel: EditorPanel },
  pokes: { name: "Pokes", icon: <Bell />, panel: PokesPanel },
  checkpoints: { name: "Checkpoints", icon: <History />, panel: CheckpointsPanel },
  notes: { name: "Notes", icon: <NotebookPen />, panel: NotesPanel },
  inspector: { name: "Inspector", icon: <ScanSearch />, own: true, panel: InspectorPanel },
};

const NONE = () => null;

export function SessionPage({ menu }: { menu: ReactNode }) {
  const { worker: id, session: sid, part } = useParams();
  const worker = useWorker(id);
  const { others } = useDecode();
  if (!worker) return <Missing menu={menu} title={others.some((o) => o.id === id) ? "This worker cannot be reached from here" : "This worker is not in the list any more"} />;
  return <Of key={`${id} ${sid}`} worker={worker} id={sid!} part={part} menu={menu} />;
}
function Missing({ menu, title, action }: { menu: ReactNode; title: string; action?: ReactNode }) {
  return (
    <>
      <AppShellHeader bordered size="lg">
        {menu}
      </AppShellHeader>
      <Stack as="main" grow fill>
        <EmptyState size="fill" icon={<Unplug />} title={title} action={action} />
      </Stack>
    </>
  );
}

function Of({ worker, id, part, menu }: { worker: Worker; id: string; part?: string; menu: ReactNode }) {
  const state = useWorkerState(worker);
  const { sessions, host: around } = useDecode();
  const session = state.sessions.get(id);
  const navigate = useNavigate();
  const doIt = useDo();
  const { toast } = useToasts();
  const large = useLargeViewport();
  const [dialog, setDialog] = useState<"rename" | "delete">();
  const host = useMemo(() => worker.chat(id), [worker, id]);
  const commands = state.info?.commands ?? worker.place.commands;
  const own = session?.agent === "decode";
  const parts = Object.entries(PARTS).filter(([, p]) => (!p.commands || commands) && (!p.own || own) && (!p.editor || around.openEditor));
  const open = parts.find(([k]) => k === part);
  const Panel = open?.[1].panel ?? NONE;
  const go = (to?: string) => void navigate(sessionPath(worker.place.id, id, to), { replace: !!part });
  const actions = useMemo<AppAction[]>(
    () => [
      { name: "new", description: "Starts a new session", run: () => void navigate("/new") },
      ...(commands ? [{ name: "terminal", description: "Opens the terminal", run: () => void navigate(sessionPath(worker.place.id, id, "runs")) }] : []),
      { name: "changes", description: "Shows what was changed in the folder", run: () => void navigate(sessionPath(worker.place.id, id, "changes")) },
    ],
    [navigate, worker, id, commands],
  );
  const given = useGiven();
  // Only what was there when the user came here. A session that was open already was not chosen for it.
  const [came] = useState(given);
  const takes = !!given && given === came && !!session && !session.parent && state.link === "open";
  useEffect(() => {
    if (!takes || !given) return;
    giveToDecode(undefined);
    addToDraft(id, host, given);
  }, [takes, given, id, host]);
  if (!session) return state.link === "open" ? <Missing menu={menu} title="This session does not exist any more" /> : <Missing menu={menu} title={state.link === "lost" ? "The worker cannot be reached" : "Connecting…"} action={state.link === "lost" ? <Button onClick={worker.again}>Try again</Button> : undefined} />;

  const children = childrenOf(sessions, worker.place.id, id);
  const dot = stateOf(session);
  const title = session.title || "New session";
  const chat = (
    <Stack grow fill>
      <Chat
        chat={session}
        host={host}
        actions={actions}
        readOnly={!!session.parent}
        onChat={(c) => void navigate(sessionPath(worker.place.id, c))}
        empty={<EmptyState title={`Works in ${nameOf(session.folder)}`} description={`${shortPath(session.folder, state.info?.home)} on ${worker.place.name}`} />}
      />
    </Stack>
  );
  return (
    <>
      <AppShellHeader bordered size="lg">
        {menu}
        {session.parent ? (
          <IconButton label="Back to the agent above" onClick={() => void navigate(sessionPath(worker.place.id, session.parent!))}>
            <ArrowLeft />
          </IconButton>
        ) : null}
        <StateDot {...(state.link === "open" ? dot : { state: "gone", label: "The worker cannot be reached" })} />
        <Stack>
          <Text as="h1" variant="heading" truncate>
            {title}
          </Text>
          {large ? (
            <Text as="span" variant="caption" truncate>
              {nameOf(session.folder)} · {worker.place.name}
            </Text>
          ) : null}
        </Stack>
        {children.length && large ? <Badge size="sm">{children.length === 1 ? "1 sub-agent" : `${children.length} sub-agents`}</Badge> : null}
        <Spacer />
        {large ? (
          <ButtonGroup>
            {parts.map(([k, p]) => (
              <Button key={k} variant={part === k ? "selectedHighlight" : "secondary"} size="iconMd" aria-label={p.name} title={p.name} aria-pressed={part === k} onClick={() => go(part === k ? undefined : k)}>
                {p.icon}
              </Button>
            ))}
          </ButtonGroup>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More" size="lg">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {large
              ? null
              : parts.map(([k, p]) => (
                  <DropdownMenuItem key={k} onSelect={() => go(k)}>
                    {p.icon} {p.name}
                  </DropdownMenuItem>
                ))}
            {large ? null : <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => setDialog("rename")}>
              <Pencil /> Rename
            </DropdownMenuItem>
            {session.parent ? null : (
              <DropdownMenuItem
                onSelect={() =>
                  doIt(worker.call("worker.session.archive", { session: id, archived: !session.archived }), () => {
                    if (session.archived) return;
                    toast("Archived", { action: { label: "Undo", run: () => doIt(worker.call("worker.session.archive", { session: id, archived: false })) } });
                    void navigate("/");
                  })
                }
              >
                <Archive /> {session.archived ? "Take out of the archive" : "Archive"}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </AppShellHeader>
      <Stack as="main" grow fill>
      <SplitView
        width="rest"
        list={chat}
        detail={
          open ? (
            <Stack fill grow>
              <AppShellHeader bordered size="md">
                <Text as="h2" variant="heading" truncate grow>
                  {open[1].name}
                </Text>
                <Button variant="quiet" size="sm" onClick={() => go()}>
                  Close
                </Button>
              </AppShellHeader>
              <Panel key={open[0]} worker={worker} session={session} />
            </Stack>
          ) : undefined
        }
      />
      </Stack>
      {dialog === "rename" ? <TextDialog title="Rename the session" label="Name" submit="Rename" start={session.title} areas={[]} run={(t) => worker.call("worker.session.rename", { session: id, title: t })} onClose={() => setDialog(undefined)} /> : null}
      {dialog === "delete" ? (
        <AskDialog title="Delete this session?" submit="Delete" areas={[]} run={() => worker.call("worker.session.delete", { session: id }).then(() => void navigate(session.parent ? sessionPath(worker.place.id, session.parent) : "/", { replace: true }))} onClose={() => setDialog(undefined)}>
          The conversation, its notes, jobs and sub-agents are deleted. The files in the folder stay as they are. This cannot be undone.
        </AskDialog>
      ) : null}
    </>
  );
}
