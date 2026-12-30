import { useQueryClient } from "@tanstack/react-query";
import { codeOf, Loaded, useKeys, useToasts } from "@twodb/app-kit";
import { Alert, AppShellContent, AppShellHeader, AppShellMain, Avatar, Badge, Breadcrumb, Button, Drawer, EmptyState, IconButton, Stack, Text, useLargeViewport, type SceneChoice, type SceneMark, type SceneViewHandle } from "@twodb/blocks";
import { Bot, PanelRight, SearchX, WifiOff, Workflow } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { BoardContent, BoardInfo, ChangeInfo, CommentInfo } from "../api/layers.ts";
import { summary } from "../lib/changes.ts";
import { BoardMenu } from "../parts/BoardMenu.tsx";
import { useLayers } from "../parts/context.tsx";
import { changed, useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Drawings } from "./Drawings.tsx";
import { ExportDialog, memberFiles } from "./ExportDialog.tsx";
import { CopyForAgent } from "./CopyForAgent.tsx";
import { useBoard } from "./live.ts";
import { Beside, type Tab } from "./Beside.tsx";
import { PartComments } from "./Comments.tsx";
import { TextDrawer } from "./TextDrawer.tsx";

/** Arrow keys come fast; only the last place is saved. */
const SETTLE = 350;

export function BoardScreen({ id, menu, ended }: { id: BoardInfo["id"]; menu: ReactNode; ended?: (e: unknown) => void }) {
  const { board, comments, changes, here, offline } = useBoard(id, ended);
  const navigate = useNavigate();
  if (codeOf(board.error) === "layers.not_found")
    return (
      <AppShellMain>
        <AppShellHeader size="lg">{menu}</AppShellHeader>
        <EmptyState size="fill" icon={<SearchX />} title="This board does not exist" description="Maybe it was deleted, or it belongs to another workspace." action={<Button onClick={() => void navigate("/")}>All boards</Button>} />
      </AppShellMain>
    );
  if (!board.data)
    return (
      <AppShellMain>
        <AppShellHeader bordered size="lg">{menu}</AppShellHeader>
        <AppShellContent>
          <Loaded of={board}>{() => null}</Loaded>
        </AppShellContent>
      </AppShellMain>
    );
  return <Loaded of={board}>{(content) => <Open content={content} comments={comments.data ?? []} changes={changes.data} here={here} offline={offline} menu={menu} />}</Loaded>;
}

function Open({ content: saved, comments, changes, here, offline, menu }: { content: BoardContent; comments: CommentInfo[]; changes: ChangeInfo[] | undefined; here: string[]; offline: boolean; menu: ReactNode }) {
  const { board, themes } = saved;
  // Where they were moved to, until the server has it. An older place that is read meanwhile must not win.
  const [places, setPlaces] = useState<Record<string, { x: number; y: number }>>({});
  const content = useMemo(() => ({ ...saved, diagrams: saved.diagrams.map((d) => ({ ...d, ...places[d.id] })) }), [saved, places]);
  const { diagrams } = content;
  const host = useHost();
  const { me, nameOf, knows, shows } = useLayers();
  // Everybody chooses their own, for all boards.
  const chosenTheme = useRead("preference", "layers.preference.get", {}).data?.theme ?? "twodb";
  const client = useQueryClient();
  const { toast } = useToasts();
  const navigate = useNavigate();
  const large = useLargeViewport();
  const view = useRef<SceneViewHandle>(null);
  const [chosen, setChosen] = useState<SceneChoice>();
  const [tab, setTab] = useState<Tab>("chat");
  const [panel, setPanel] = useState(large);
  const [exporting, setExporting] = useState(false);
  /** The diagram whose text is read. */
  const [reading, setReading] = useState<string>();
  useEffect(() => setPanel(large), [large]);
  useEffect(() => {
    document.title = `${board.name} \u00b7 Layers`;
  }, [board.name]);

  const diagram = diagrams.find((d) => d.id === chosen?.scene);
  const part = diagram && chosen?.part !== undefined ? diagram.parts.find((p) => p.key === chosen.part) : undefined;

  const marks = useMemo<SceneMark[]>(() => {
    const all = new Map<string, SceneMark>();
    for (const c of comments) {
      const d = c.done || !c.key ? undefined : diagrams.find((d) => d.key === c.key);
      if (!d) continue;
      // Of a part that is gone, it belongs to the diagram.
      const part = c.part !== null && d.parts.find((p) => p.key === c.part);
      const id = `${d.id} ${part ? part.key : ""}`;
      const count = (all.get(id)?.count ?? 0) + 1;
      all.set(id, { scene: d.id, ...(part ? { part: part.key } : {}), count, label: `${count} open ${count === 1 ? "comment" : "comments"} on ${part ? part.name : d.title || d.key}` });
    }
    return [...all.values()];
  }, [comments, diagrams]);

  const swap = useQuickAction(({ id, redo }: { id: ChangeInfo["id"]; redo?: boolean }) => host.call(redo ? "layers.change.redo" : "layers.change.undo", { id, whole: true }), ["board", "changes", "comments"]);
  // People cannot make a change, so every new one is told.
  const seen = useRef<Set<string>>(undefined);
  const undo = useRef(swap.run);
  undo.current = swap.run;
  useEffect(() => {
    if (!changes) return;
    const old = seen.current;
    seen.current = new Set(changes.map((c) => c.id));
    if (!old) return;
    const fresh = changes.filter((c) => !old.has(c.id) && !c.undone);
    if (!fresh.length) return;
    const one = fresh.every((c) => c.id === fresh[0]!.id || (c.request && c.request === fresh[0]!.request));
    toast(summary(fresh), { action: one ? { label: "Undo", run: () => undo.current({ id: fresh[0]!.id }) } : { label: "Show", run: () => (setTab("changes"), setPanel(true)), undoes: false } });
  }, [changes, toast]);

  const move = useQuickAction(({ key, x, y }: { key: string; x: number; y: number }) => host.call("layers.diagram.move", { board: board.id, key, x, y }), ["board"]);
  const waiting = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const onMove = useCallback(
    (id: string, x: number, y: number) => {
      const key = diagrams.find((d) => d.id === id)?.key;
      if (key === undefined) return;
      const place = { x, y };
      setPlaces((all) => ({ ...all, [id]: place }));
      // Saved and read again, or refused: from now on the server says where it is, unless it was moved again.
      const over = () => setPlaces((all) => (all[id] === place ? Object.fromEntries(Object.entries(all).filter(([k]) => k !== id)) : all));
      clearTimeout(waiting.current.get(id));
      waiting.current.set(id, setTimeout(() => void move.start({ key, x, y }).then(over, over), SETTLE));
    },
    [diagrams, move.start],
  );

  const choose = (what: SceneChoice | undefined) => setChosen(what);
  useKeys({ Escape: () => (chosen ? setChosen(undefined) : false) });
  const others = here.filter((u) => u !== me.user);
  // Somebody joined the workspace after this page was opened. Asked once for each, as others have left it.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const strangers = [...here, ...comments.flatMap((c) => [c.by, ...c.answers.map((a) => a.by)]), ...(changes ?? []).map((c) => c.by)].filter((u) => !knows(u) && !asked.current.has(u));
    if (!strangers.length) return;
    strangers.forEach((u) => asked.current.add(u));
    void changed(client, "people");
  }, [here, comments, changes, knows, client]);
  const go = (to: SceneChoice) => {
    setChosen(to);
    view.current?.show(to.scene);
    if (!large) setPanel(false);
  };

  return (
    <>
      <AppShellMain>
        <AppShellHeader bordered size="lg" inset="compact">
          {menu}
          <Stack grow>
            {/* A long name would squeeze what is before it to nothing. */}
            <Breadcrumb items={[...(large && board.name.length <= 50 ? [{ label: "Layers", href: host.addressOf(""), onOpen: () => void navigate("/") }] : []), { label: board.name }]} />
          </Stack>
          {board.archived ? (
            <Badge size="sm" tone="neutral">
              Archive
            </Badge>
          ) : null}
          {offline ? (
            <Badge size="sm" tone="warning" icon={<WifiOff />}>
              Offline
            </Badge>
          ) : null}
          <Stack direction="row" gap="xs" align="center" role="group" aria-label="Also here">
            {others.slice(0, 4).map((u) => (
              <Avatar key={u} size="sm" name={nameOf(u)} title={nameOf(u)} />
            ))}
            {others.length > 4 ? <Text variant="caption">+{others.length - 4}</Text> : null}
          </Stack>
          <BoardMenu board={board} size={large ? "md" : "lg"} onGone={() => void navigate("/")} onExport={diagrams.length ? () => setExporting(true) : undefined} />
          <IconButton label="Chat, comments and changes" size={large ? "md" : "lg"} active={panel} aria-pressed={panel} onClick={() => setPanel(!panel)}>
            <PanelRight />
          </IconButton>
        </AppShellHeader>
        {board.archived ? (
          <Alert layout="banner" tone="neutral">
            This board is in the archive, so nothing on it changes.
          </Alert>
        ) : null}
        <Stack direction="row" grow fill as="main">
          {diagrams.length ? (
            <Drawings
              ref={view}
              name={board.name}
              diagrams={diagrams}
              theme={chosenTheme}
              themes={themes}
              chosen={diagram ? chosen : undefined}
              onChoose={choose}
              marks={marks}
              onMark={(m) => (m.part ? choose({ scene: m.scene, part: m.part }) : (choose({ scene: m.scene }), setTab("comments"), setPanel(true)))}
              onMove={board.archived ? undefined : onMove}
              textOf={reading}
              onText={setReading}
              popup={diagram && part ? { title: part.name, body: <PartComments content={content} comments={comments} diagram={diagram} part={part} /> } : undefined}
            />
          ) : (
            <EmptyState size="fill" icon={<Workflow />} title="Nothing here yet" description="Ask the agent in the chat, or any agent with access to TwoDB, to draw on this board. What it draws appears here at once." action={board.archived ? undefined : (
              <Stack direction="row" gap="sm" wrap justify="center">
                <Button size="sm" onClick={() => (setTab("chat"), setPanel(true))}>
                  <Bot /> Ask the agent
                </Button>
                <CopyForAgent board={board} work="Draw on" label="Copy a request for an agent" />
              </Stack>
            )} />
          )}
        </Stack>
      </AppShellMain>
      <Drawer variant="flush" mode={large ? "push" : "overlay"} mobileSheet={false} resizable size={400} resizeLabel="Width of the panel" title="Chat, comments and changes" open={panel} onOpenChange={setPanel}>
        <Beside tab={tab} onTab={setTab} onClose={large ? undefined : () => setPanel(false)} content={content} comments={comments} changes={changes} diagram={diagram} onGo={go} swap={swap} />
      </Drawer>
      <TextDrawer diagram={diagrams.find((d) => d.id === reading)} by={(d) => `${d.agent || nameOf(d.edited_by)}, ${shows.short(d.edited_at)}`} onClose={() => setReading(undefined)} />
      {exporting ? <ExportDialog name={board.name} diagrams={diagrams} first={diagram?.key} files={memberFiles(host, board.id, chosenTheme)} onClose={() => setExporting(false)} /> : null}
    </>
  );
}
