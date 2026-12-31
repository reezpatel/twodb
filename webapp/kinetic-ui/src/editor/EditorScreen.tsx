import { codeOf, messageOf, newId, useKeys, useSettled, useToasts } from "@twodb/app-kit";
import {
  Alert, Button, Drawer, EmptyState, Field, FloatingToolbar, FlowCanvas, IconButton, Input, SidePanel, SidePanelContent, SidePanelHeader, Skeleton, Spacer, Stack, StepList, Switch, Tabs, Text, useLargeViewport,
  type FlowAdd, type FlowCanvasHandle, type FlowPlace,
} from "@twodb/blocks";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FlaskConical, ListTree, Pin, PinOff, Play, Plus, Redo2, SearchX, StickyNote, Trash2, Undo2, WandSparkles, X, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSearchParams } from "react-router";
import type { Does, Graph, On, WorkflowDetails } from "../api/kinetic.ts";
import { copied, pasted, tidy } from "../lib/arrange.ts";
import { Draft, type Content, type SaveState } from "../lib/draft.ts";
import { addNote, addStep, addTrigger, applyMoves, before, changeStep, changeTrigger, connect, copyStep, remove, removeLine, stepOf, whyNot } from "../lib/graph.ts";
import { runPath, workflowPath } from "../lib/projects.ts";
import { expressionsOf, statesOf, stateOfLine } from "../lib/shown.ts";
import { suggestionsFor, suggestionsForTrigger } from "../lib/suggest.ts";
import { setUnsaved } from "../lib/unsaved.ts";
import { duration, isOver, STEP_STATES } from "../lib/words.ts";
import { Aside, HeaderActions, useName, WorkflowBar } from "../parts/chrome.tsx";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { useNews } from "../parts/live.ts";
import { RunChip, WorkflowChip } from "../parts/show.tsx";
import { useRun } from "../parts/useRun.ts";
import { StepValues } from "../parts/Values.tsx";
import { WorkflowMenu, type EditorDialog } from "../parts/WorkflowMenu.tsx";
import { InputDialog, PinDialog, PublishDialog, RulesDialog, triggerForHand, VersionsDialog } from "./dialogs.tsx";
import { AroundContext, type Around } from "./fields.tsx";
import { iconOf, iconOfTrigger, KINDS, linesOf, nameOfTrigger, nodesOf, TRIGGERS } from "./looks.tsx";
import { StepPicker, TriggerPicker } from "./Picker.tsx";
import { StepRules, StepSettings } from "./StepSettings.tsx";
import { TriggerSettings } from "./TriggerSettings.tsx";
import { useNavigate } from "../parts/nav.tsx";

const keyOf = (id: string) => ["workflow", "editor", id];
/** Drafts that are saved for the last time, by the id of the workflow. */
const leaving = new Map<string, Promise<void>>();
/** The last draft that was left, so that undo still works after a look at the runs, and all that could not be saved. */
const kept = new Map<string, Draft>();
/** Workflows that were deleted while there was still something to save. */
const gone = new Set<string>();
function keep(id: string, draft: Draft) {
  for (const [other, d] of kept) if (!d.unsaved) kept.delete(other);
  kept.set(id, draft);
}

export default function EditorScreen({ id }: { id: string }) {
  const navigate = useNavigate();
  const host = useHost();
  const details = useQuery({
    // Not the key of others that only look at a workflow: what they read may be old.
    queryKey: keyOf(id),
    // What was changed right before leaving may still be on its way.
    queryFn: async () => (await leaving.get(id), host.call("kinetic.workflow.get", { id: id as never })),
    // An old draft must never be edited, so it is read anew each time the editor opens.
    gcTime: 0,
    refetchOnMount: "always",
  });
  if (details.data && details.isFetchedAfterMount) return <Editor details={details.data} reload={() => details.refetch().then((r) => r.data)} />;
  if (details.error)
    return (
      <EmptyState
        size="fill"
        icon={<SearchX />}
        title="This workflow cannot be shown"
        description={messageOf(details.error)}
        action={
          <Stack direction="row" gap="sm">
            <Button onClick={() => void details.refetch()}>Try again</Button>
            <Button variant="secondary" onClick={() => void navigate("/")}>
              To the projects
            </Button>
          </Stack>
        }
      />
    );
  return (
    <Stack grow padding="md" role="status" aria-label="Loading">
      <Skeleton className="h-full" />
    </Stack>
  );
}

const SAVES: Record<SaveState, string> = { saved: "Saved", saving: "Saving\u2026", waiting: "Saving\u2026", offline: "No connection, it is saved later", conflict: "Not saved", failed: "Not saved" };
type Adding = { at?: FlowAdd } | "trigger";
type DialogKind = "publish" | "versions" | "rules" | "input" | { pin: string; value: unknown };

function Editor({ details, reload }: { details: WorkflowDetails; reload: () => Promise<WorkflowDetails | undefined> }) {
  const { info } = details;
  const host = useHost();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const { me, catalog } = useKinetic();
  const large = useLargeViewport();
  const readOnly = !large;
  const canvas = useRef<FlowCanvasHandle>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState<Adding>();
  const [search, setSearch] = useSearchParams();
  // The other side of the workflow links to these.
  const [dialog, setDialog] = useState<DialogKind | undefined>(() => (search.get("show") as EditorDialog | null) ?? undefined);
  useEffect(() => {
    if (search.has("show")) setSearch({}, { replace: true });
  }, [search, setSearch]);
  const [tab, setTab] = useState("settings");
  const [list, setList] = useState(false);
  const [shown, setShown] = useState<string>();

  const [draft] = useState(() => {
    const old = kept.get(info.id);
    if (old && (old.unsaved || old.now().revision === details.revision)) return old;
    const save = (c: Content, revision: number) =>
      host.call("kinetic.workflow.save", { id: info.id, revision, ...c }).catch((e: unknown) => {
        if (codeOf(e) === "kinetic.missing") gone.add(info.id);
        throw e;
      });
    return new Draft({ save, codeOf, messageOf }, { graph: details.graph, rules: details.rules }, details.revision, details.problems);
  });
  const now = useSyncExternalStore(draft.listen, draft.now);
  const { graph } = now;
  useEffect(() => {
    draft.open();
    if (draft.unsaved) void draft.flush();
    return () => {
      keep(info.id, draft);
      const last = draft.close().finally(() => {
        if (gone.has(info.id)) kept.delete(info.id);
        setUnsaved(draft, draft.unsaved && !gone.has(info.id));
        if (leaving.get(info.id) === last) leaving.delete(info.id);
      });
      leaving.set(info.id, last);
    };
  }, [draft, info.id]);
  useEffect(() => setUnsaved(draft, draft.unsaved), [draft, now]);
  useName(info.name);
  // Somebody else has saved, and there is nothing here that would be lost.
  useEffect(() => {
    if (details.revision > draft.now().revision && !draft.unsaved && draft.now().state === "saved") draft.replace({ graph: details.graph, rules: details.rules }, details.revision, details.problems);
    else draft.check(details.revision, details.problems);
  }, [details, draft]);
  useNews(null, (n) => {
    if (n.kind === "missed" || (n.kind === "workflow" && n.workflow.id === info.id && n.workflow.edited_by !== me.user)) void reload();
    else if (n.kind === "workflow" && n.workflow.id === info.id) client.setQueryData<WorkflowDetails>(keyOf(info.id), (old) => old && { ...old, info: n.workflow });
  });
  const noAddress = graph.triggers.some((t) => t.on.kind === "webhook" && !details.webhooks[t.id]);
  useEffect(() => {
    if (noAddress && now.state === "saved") void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once after each save
  }, [noAddress, now.revision, now.state]);

  const change = useCallback((next: Graph, mark?: string) => draft.change({ graph: next }, mark), [draft]);
  const pins = useMemo(() => new Set(details.pins.map((p) => p.step)), [details.pins]);

  // The run whose data is used here: one that was started here, otherwise the last one.
  const lastRun = useRead("runs", "kinetic.run.list", { workflow: info.id, states: [], before: null, count: 1 });
  const run = useRun(shown ?? lastRun.data?.[0]?.id);
  const steps = useMemo(() => run.data?.steps ?? [], [run.data]);
  const nodes = useMemo(() => nodesOf(graph, catalog, { problems: now.problems, pins, states: shown ? statesOf(steps) : undefined }), [graph, catalog, now.problems, pins, steps, shown]);
  const lines = useMemo(() => linesOf(graph).map((l, i) => (shown ? { ...l, state: stateOfLine(graph.lines[i]!, steps) } : l)), [graph, steps, shown]);

  const opened = selected.length === 1 ? selected[0]! : undefined;
  useEffect(() => setTab("settings"), [opened]);
  const step = opened ? stepOf(graph, opened) : undefined;
  const trigger = opened ? graph.triggers.find((t) => t.id === opened) : undefined;

  const place = (does: Does, name: string, at?: FlowAdd | FlowPlace) => {
    const base = at && "moves" in at ? applyMoves(graph, at.moves) : graph;
    const where = at ?? canvas.current?.middle() ?? { x: 0, y: 0 };
    const from = at && "from" in at ? at : undefined;
    const on = from?.line && graph.lines.find((l) => l.from === from.line!.from && l.to === from.line!.to && (l.way ?? null) === (from.line!.way ?? null));
    const r = addStep(base, does, name, { x: where.x, y: where.y, inside: where.inside ?? null, ...(on ? { on } : from ? { after: { from: from.from, way: from.way } } : {}) });
    change(r.graph);
    setSelected([r.id]);
    setAdding(undefined);
    requestAnimationFrame(() => canvas.current?.show(r.id));
  };
  const addOn = (on: On) => {
    const r = addTrigger(graph, on);
    change(r.graph);
    setSelected([r.id]);
    setAdding(undefined);
    requestAnimationFrame(() => canvas.current?.show(r.id));
  };
  const deleteAll = (ids: string[]) => (change(remove(graph, ids)), setSelected([]));

  const startRun = async (input: unknown, trigger?: string) => {
    await draft.flush();
    if (draft.now().state !== "saved") throw new Error(draft.now().why ?? "The draft could not be saved.");
    const r = await host.call("kinetic.run.start", { id: newId<"Run">(), workflow: info.id, input: input as never, draft: true, trigger: trigger ?? null });
    setShown(r.id);
  };
  const byHand = triggerForHand(graph);
  const go = useQuickAction((_: void) => startRun(null, byHand?.id), []);
  const runDraft = () => {
    if (!byHand) return void toast("Add a trigger first.", { tone: "error" });
    const wants = byHand.on.kind !== "schedule" && !pins.has(byHand.id) && !(byHand.on.kind === "call" && !byHand.on.input);
    if (wants) setDialog("input");
    else go.run();
  };
  const test = useQuickAction(async (id: string) => {
    await draft.flush();
    if (draft.now().state !== "saved") throw new Error(draft.now().why ?? "The draft could not be saved.");
    const r = await host.call("kinetic.step.test", { id: newId<"Run">(), workflow: info.id, step: id, from: run.data?.info.id ?? null });
    setShown(r.id);
  }, []);
  const stop = useQuickAction((id: string) => host.call("kinetic.run.stop", { id: id as never }), ["runs"]);
  const setActive = useQuickAction((active: boolean) => host.call("kinetic.workflow.set_active", { id: info.id, active }).then(reload), ["start"]);
  const savePin = (id: string, value: unknown) => host.call("kinetic.pin.save", { workflow: info.id, step: id, value: value as never }).then(reload);
  const unpin = useQuickAction((id: string) => savePin(id, null), []);

  useKeys({ a: () => (readOnly ? false : setAdding({})), Escape: () => (selected.length ? setSelected([]) : false) });
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented || readOnly || document.querySelector("[role=dialog][data-state=open]")) return;
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true]");
      const key = e.key.toLowerCase();
      if (key === "enter") runNow.current();
      else if (key === "s") void draft.flush();
      else if (key === "z" && !typing) e.shiftKey ? draft.redo() : draft.undo();
      else if (key === "y" && !typing) draft.redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [draft, readOnly]);
  // As text, so it also works between workflows, and with a text editor.
  const clip = useRef({ selected, readOnly });
  clip.current = { selected, readOnly };
  useEffect(() => {
    const elsewhere = (e: ClipboardEvent) => e.defaultPrevented || !!(e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true], [role=dialog]") || !!String(getSelection() ?? "");
    const copy = (e: ClipboardEvent) => {
      const text = elsewhere(e) ? undefined : copied(draft.now().graph, clip.current.selected);
      if (!text) return;
      e.clipboardData?.setData("text/plain", text);
      e.preventDefault();
      toast("Copied. Paste it here or in another workflow.");
    };
    const paste = (e: ClipboardEvent) => {
      if (clip.current.readOnly || elsewhere(e)) return;
      const r = pasted(draft.now().graph, e.clipboardData?.getData("text/plain") ?? "", canvas.current?.middle());
      if (!r) return;
      e.preventDefault();
      draft.change({ graph: r.graph });
      setSelected(r.ids);
    };
    document.addEventListener("copy", copy);
    document.addEventListener("paste", paste);
    return () => (document.removeEventListener("copy", copy), document.removeEventListener("paste", paste));
  }, [draft, toast]);
  const runNow = useRef(runDraft);
  runNow.current = runDraft;

  const around = useAround({ details, graph, steps, opened, run: run.data?.info.id, readOnly, saved: now.state === "saved", problems: now.problems });
  const active = run.data && shown ? run.data.info : undefined;
  const items = useMemo(
    () => [
      ...graph.triggers.map((t) => ({ id: t.id, name: nameOfTrigger(t, catalog), icon: iconOfTrigger(t) })),
      ...graph.steps.map((s) => ({ id: s.id, name: s.name, icon: iconOf(s), inside: s.inside ?? undefined, problem: now.problems.filter((p) => p.step === s.id).map((p) => ({ text: p.text, stops: p.stops }))[0], pinned: pins.has(s.id) })),
    ],
    [graph, catalog, now.problems, pins],
  );
  const stops = now.problems.filter((p) => p.stops);
  const first = stops.find((p) => p.step);
  const show = (id: string) => (setSelected([id]), canvas.current?.show(id));
  const empty = !graph.triggers.length && !graph.steps.length;
  const publishNow = () => void draft.flush().then(() => setDialog("publish"));
  const last = steps.findLast((s) => s.step === opened);

  return (
    <>
      <HeaderActions>
        <Stack direction="row" gap="xs" align="center">
          {large ? (
            <>
              <IconButton label="Undo" disabled={!now.canUndo} onClick={() => draft.undo()}>
                <Undo2 />
              </IconButton>
              <IconButton label="Do it again" disabled={!now.canRedo} onClick={() => draft.redo()}>
                <Redo2 />
              </IconButton>
            </>
          ) : null}
          {info.version ? <Switch aria-label={info.active ? "Switch it off" : "Switch it on"} title={info.active ? "On" : "Off"} checked={info.active} disabled={setActive.busy} onCheckedChange={(on) => setActive.run(on)} /> : <WorkflowChip w={info} />}
          {active && !isOver(active.state) ? (
            <Button size="sm" variant="outlineDanger" loading={stop.busy} onClick={() => stop.run(active.id)}>
              Stop
            </Button>
          ) : (
            <Button size="sm" variant="secondary" loading={go.busy} disabled={!graph.triggers.length} onClick={runDraft}>
              <Play /> Run
            </Button>
          )}
          {large ? (
            <Button size="sm" disabled={!graph.steps.length} onClick={publishNow}>
              Publish
            </Button>
          ) : null}
          <WorkflowMenu w={info} open large={!large} onEditor={setDialog} />
        </Stack>
      </HeaderActions>
      <Aside>
        <Drawer variant="flush" mode={large ? "push" : "overlay"} mobileSheet={false} resizable size={400} maxSize={720} resizeLabel="Resize the settings" title="Settings of the step" open={!!(step ?? trigger)} onOpenChange={(yes) => yes || setSelected([])}>
          {opened && (step ?? trigger) ? (
            <AroundContext.Provider value={around}>
              <SidePanelHeader>
                <Text as="h2" type="heading-5" truncate>
                  {step ? KINDS[step.does.kind].label : TRIGGERS[trigger!.on.kind].label}
                </Text>
                <Stack direction="row">
                  {readOnly ? null : (
                    <>
                      {step && step.does.kind !== "for_each" ? (
                        <IconButton
                          size="sm"
                          label="Copy this step"
                          onClick={() => {
                            const r = copyStep(graph, step.id);
                            change(r.graph);
                            setSelected([r.id]);
                          }}
                        >
                          <Copy />
                        </IconButton>
                      ) : null}
                      <IconButton size="sm" variant="danger" label="Delete it" onClick={() => deleteAll([opened])}>
                        <Trash2 />
                      </IconButton>
                    </>
                  )}
                  <IconButton size={large ? "sm" : "lg"} label="Close the settings" onClick={() => setSelected([])}>
                    <X />
                  </IconButton>
                </Stack>
              </SidePanelHeader>
              <Stack inset="bar">
                <Tabs variant="segment" label="About this step" value={tab} onValueChange={setTab} items={[{ value: "settings", label: "Settings" }, { value: "result", label: "Last result" }]} />
              </Stack>
              {tab === "result" ? (
                <Stack key={opened} as="section" aria-label="Last result" gap="lg" padding="md" scroll="y" grow>
                  <Results
                    details={details}
                    id={opened}
                    name={step ? `steps.${step.name}` : "trigger"}
                    agent={step?.does.kind === "agent"}
                    last={last}
                    readOnly={readOnly}
                    testing={test.busy}
                    onTest={step && step.does.kind !== "for_each" && !readOnly ? () => test.run(step.id) : undefined}
                    onPin={(value) => setDialog({ pin: opened, value })}
                    onUnpin={() => unpin.run(opened)}
                    onShow={run.data && last ? () => void navigate(runPath(run.data.info, last.id)) : undefined}
                  />
                </Stack>
              ) : (
                <Stack key={`${opened} ${now.turn}`} gap="lg" padding="md" scroll="y" grow>
                  {now.problems
                    .filter((p) => p.step === opened && !p.field)
                    .map((p, i) => (
                      <Alert key={i} tone={p.stops ? "danger" : "warning"}>
                        {p.text}
                      </Alert>
                    ))}
                  {step ? (
                    <>
                      <StepName name={step.name} readOnly={readOnly} onChange={(name) => change(changeStep(graph, step.id, { name }))} />
                      <StepSettings step={step} onChange={(does) => change(changeStep(draft.now().graph, step.id, { does }), `does ${step.id}`)} />
                      <StepRules step={step} onChange={(c) => change(changeStep(draft.now().graph, step.id, c), `rules ${step.id}`)} />
                    </>
                  ) : trigger ? (
                    <TriggerSettings workflow={info.id} trigger={trigger} address={details.webhooks[trigger.id]} onAddress={() => void reload()} onChange={(on) => change(changeTrigger(draft.now().graph, trigger.id, on), `on ${trigger.id}`)} />
                  ) : null}
                </Stack>
              )}
            </AroundContext.Provider>
          ) : null}
        </Drawer>
      </Aside>
      <Stack grow fill>
        <WorkflowBar workflow={info.id} active="editor">
          <Text as="span" type="caption" role="status" truncate>
            {[SAVES[now.state], info.version ? (info.changed ? `differs from version ${info.version}` : `same as version ${info.version}`) : "never published"].join(" \u00b7 ")}
          </Text>
        </WorkflowBar>
        {now.state === "conflict" ? (
          <Alert tone="warning" layout="banner" icon>
            <Stack direction="row" gap="sm" align="center" wrap>
              <Text as="span">Somebody has changed this workflow meanwhile. Your last changes are not saved.</Text>
              <Button size="sm" variant="secondary" onClick={() => void reload().then((d) => d && draft.replace({ graph: d.graph, rules: d.rules }, d.revision, d.problems))}>
                Take theirs
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void reload().then((d) => d && draft.keepMine(d.revision))}>
                Keep mine
              </Button>
            </Stack>
          </Alert>
        ) : now.state === "failed" ? (
          <Alert tone="danger" layout="banner" icon action={{ label: "Try again", onClick: () => void draft.flush() }}>
            {now.why}
          </Alert>
        ) : info.paused ? (
          <Alert tone="warning" layout="banner" icon action={{ label: "Show the runs", onClick: () => void navigate(`${workflowPath(info.id)}/runs`) }}>
            It was switched off by itself. {info.paused}
          </Alert>
        ) : !empty && stops.length ? (
          <Alert tone="danger" layout="banner" icon action={first && { label: "Show the first", onClick: () => show(first.step!) }}>
            {first ? `${stops.length === 1 ? "One thing has" : `${stops.length} things have`} to be solved before it can be published.` : stops.map((p) => p.text).join(" ")}
          </Alert>
        ) : readOnly ? (
          <Alert tone="info" layout="banner">
            Workflows are changed on a larger screen. Here you can look at them and run them.
          </Alert>
        ) : null}
        {active ? (
          <Stack direction="row" gap="sm" align="center" inset="bar" divider="bottom">
            <RunChip state={active.state} />
            <Text as="span" type="caption" truncate>
              {[active.about, active.started && active.ended ? duration(active.ended - active.started) : null].filter(Boolean).join(" \u00b7 ") || "This run is shown on the canvas."}
            </Text>
            <Spacer />
            <Button size="sm" variant="ghost" onClick={() => void navigate(runPath(active))}>
              Show the whole run
            </Button>
            <IconButton size="sm" label="Do not show this run" onClick={() => setShown(undefined)}>
              <X />
            </IconButton>
          </Stack>
        ) : null}
        <Stack direction="row" grow fill>
          {list && large ? (
            <SidePanel side="left" defaultWidth={280} aria-label="Steps">
              <SidePanelContent>
                <StepList label="Steps of this workflow" items={items} open="all" selected={opened} onSelect={show} />
              </SidePanelContent>
            </SidePanel>
          ) : null}
          <div className="relative flex min-h-0 min-w-0 flex-1">
            {empty ? (
              <EmptyState size="fill" icon={<Zap />} title="What starts it?" description="A schedule, something that happens in TwoDB, another service, or somebody who presses Run." action={readOnly ? undefined : <Button onClick={() => setAdding("trigger")}>Choose a trigger</Button>} />
            ) : (
              <FlowCanvas
                surface="flat"
                ref={canvas}
                label={`Steps of ${info.name}`}
                nodes={nodes}
                lines={lines}
                selected={selected}
                onSelect={setSelected}
                readOnly={readOnly}
                onOpen={(n) => setSelected([n])}
                onMove={(moves) => change(applyMoves(graph, moves))}
                onConnect={(l) => {
                  const why = whyNot(graph, l as never);
                  if (why) toast(why, { tone: "error" });
                  else change(connect(graph, l as never));
                }}
                onDelete={({ nodes: gone, lines: cut }) => {
                  const left = gone.length ? remove(graph, gone) : graph;
                  change(cut.filter((l) => !gone.includes(l.from) && !gone.includes(l.to)).reduce((g, l) => removeLine(g, l as never), left));
                  setSelected([]);
                }}
                onAdd={(at) => setAdding({ at })}
                onNote={(n, c) => change({ ...graph, notes: graph.notes.map((o) => (o.id === n ? { ...o, text: c.text ?? o.text, x: c.x ?? o.x, y: c.y ?? o.y, w: c.width ?? o.w, h: c.height ?? o.h } : o)) }, `note ${n}`)}
              />
            )}
            {readOnly || empty ? null : (
              <FloatingToolbar label="Add and arrange" placement="container" position="top-center" size="sm">
                <Button size="sm" onClick={() => setAdding({})}>
                  <Plus /> Step
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setAdding("trigger")}>
                  <Zap /> Trigger
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const at = canvas.current?.middle() ?? { x: 0, y: 0 };
                    const r = addNote(graph, at.x, at.y);
                    change(r.graph);
                    setSelected([r.id]);
                    requestAnimationFrame(() => canvas.current?.editNote(r.id));
                  }}
                >
                  <StickyNote /> Note
                </Button>
                <IconButton label="Tidy up" onClick={() => (change(tidy(graph)), requestAnimationFrame(() => canvas.current?.fit()))}>
                  <WandSparkles />
                </IconButton>
                <IconButton label="List of steps" active={list} aria-pressed={list} onClick={() => setList(!list)}>
                  <ListTree />
                </IconButton>
              </FloatingToolbar>
            )}
          </div>
        </Stack>
      </Stack>

      {adding === "trigger" ? <TriggerPicker catalog={catalog} onPick={addOn} onClose={() => setAdding(undefined)} /> : adding ? <StepPicker catalog={catalog} onPick={(does, name) => place(does, name, adding.at)} onClose={() => setAdding(undefined)} /> : null}
      {dialog === "publish" ? (
        <PublishDialog
          info={info}
          content={now}
          revision={now.revision}
          problems={now.problems}
          onShow={(s) => (setDialog(undefined), show(s))}
          onDone={(r) => {
            setDialog(undefined);
            toast(`Version ${r.version} is published and on.`);
            void client.invalidateQueries({ queryKey: ["workflow"] });
          }}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === "versions" ? (
        <VersionsDialog
          info={info}
          readOnly={readOnly}
          onRestore={async (v, number) => {
            await draft.flush();
            const saved = await host.call("kinetic.version.restore", { id: v as never, revision: draft.now().revision });
            const back = await host.call("kinetic.version.get", { id: v as never });
            draft.replace({ graph: back.graph, rules: back.rules }, saved.revision, saved.problems);
            setSelected([]);
            void reload();
            toast(`The draft is version ${number} again.`);
          }}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
      {dialog === "rules" ? <RulesDialog rules={now.rules} readOnly={readOnly} onChange={(rules) => draft.change({ rules })} onClose={() => setDialog(undefined)} /> : null}
      {dialog === "input" && byHand ? <InputDialog trigger={byHand} draft start={around.values[byHand.id]} onStart={(input) => startRun(input, byHand.id)} onClose={() => setDialog(undefined)} /> : null}
      {typeof dialog === "object" ? <PinDialog name={stepOf(graph, dialog.pin)?.name ?? "the trigger"} value={dialog.value} onSave={(v) => savePin(dialog.pin, v)} onClose={() => setDialog(undefined)} /> : null}
    </>
  );
}

/** Everywhere in the workflow it gets the new name, so it is only taken when it is complete. */
function StepName({ name, readOnly, onChange }: { name: string; readOnly: boolean; onChange: (name: string) => void }) {
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name]);
  const take = () => (text.trim() && text !== name ? onChange(text) : setText(name));
  return (
    <Field label="Name" hint={`Later steps read its result as {{ steps.${name} }}.`}>
      <Input value={text} maxLength={50} disabled={readOnly} onChange={(e) => setText(e.target.value)} onBlur={take} onKeyDown={(e) => e.key === "Enter" && take()} />
    </Field>
  );
}

type StepOfRun = NonNullable<ReturnType<typeof useRun>["data"]>["steps"][number];
function Results({ details, id, name, agent, last, readOnly, testing, onTest, onPin, onUnpin, onShow }: { details: WorkflowDetails; id: string; name: string; agent: boolean; last?: StepOfRun; readOnly: boolean; testing: boolean; onTest?: () => void; onPin: (value: unknown) => void; onUnpin: () => void; /** The whole run that it is from. */ onShow?: () => void }) {
  const host = useHost();
  const { nameOf } = useKinetic();
  const pin = details.pins.find((p) => p.step === id);
  const take = useQuickAction(async () => onPin(last?.output_size ? await host.call("kinetic.run.value", { step: last.id, which: "output" }) : null), []);
  return (
    <>
      {readOnly ? null : (
        <Stack direction="row" gap="xs" wrap>
          {onTest ? (
            <Button size="sm" variant="secondary" loading={testing} onClick={onTest}>
              <FlaskConical /> Try this step
            </Button>
          ) : null}
          {pin ? (
            <Button size="sm" variant="secondary" onClick={onUnpin}>
              <PinOff /> Unpin
            </Button>
          ) : (
            <Button size="sm" variant="secondary" loading={take.busy} onClick={() => take.run()}>
              <Pin /> Pin
            </Button>
          )}
        </Stack>
      )}
      {pin ? (
        <Alert tone="info" action={readOnly ? undefined : { label: "Change", onClick: () => onPin(pin.value) }}>
          Data is pinned by {nameOf(pin.by)}. Runs of the draft take it instead of doing this.
        </Alert>
      ) : null}
      {last ? (
        <>
          <Text type="caption">{[STEP_STATES[last.state], last.started && last.ended ? duration(last.ended - last.started) : null, last.about, last.tries > 1 ? `${last.tries} tries` : null].filter(Boolean).join(" \u00b7 ")}</Text>
          {last.error ? <Alert tone="danger">{last.error}</Alert> : null}
          <StepValues step={last} name={name} agent={agent} />
          {onShow ? (
            <Button size="sm" variant="ghost" onClick={onShow}>
              Show the whole run
            </Button>
          ) : null}
        </>
      ) : (
        <Text type="body-muted">It has not run yet. Trying it really does it, with your access.</Text>
      )}
    </>
  );
}

const SMALL = 300_000;
const MOST = 12;
/** What the fields of the opened step need: suggestions from the last data, and what expressions give with it. */
function useAround({ details, graph, steps, opened, run, readOnly, saved, problems }: { details: WorkflowDetails; graph: Graph; steps: NonNullable<ReturnType<typeof useRun>["data"]>["steps"]; opened?: string; run?: string; readOnly: boolean; saved: boolean; problems: Around["problems"] }): Around & { values: Record<string, unknown> } {
  const host = useHost();
  const { catalog } = useKinetic();
  const step = opened ? stepOf(graph, opened) : undefined;
  const trigger = opened ? graph.triggers.find((t) => t.id === opened) : undefined;
  const needed = useMemo(() => {
    const ids = step ? [...before(graph, step.id), ...graph.steps.filter((s) => s.inside === step.id).map((s) => s.id)] : (trigger ? [trigger] : graph.triggers).map((t) => t.id);
    return [...new Set(ids)].filter((i) => !details.pins.some((p) => p.step === i)).flatMap((i) => steps.find((s) => s.step === i && s.state === "done" && s.output_size > 0 && s.output_size < SMALL) ?? []).slice(0, 30);
  }, [graph, step, trigger, steps, details.pins]);
  const loaded = useQueries({ queries: needed.map((s) => ({ queryKey: ["value", s.id, "output", s.state, s.tries, s.input_size, s.output_size], queryFn: () => host.call("kinetic.run.value", { step: s.id, which: "output" }) as Promise<unknown>, staleTime: Infinity })) });
  const mark = loaded.map((l) => l.dataUpdatedAt).join();
  const values = useMemo(
    () => Object.fromEntries([...needed.flatMap((s, i) => (loaded[i]?.data === undefined ? [] : [[s.step, loaded[i].data] as const])), ...details.pins.map((p) => [p.step, p.value as unknown] as const)]),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `loaded` is new each time, `mark` only if there is something new
    [needed, mark, details.pins],
  );
  const suggestions = useMemo(() => (step ? suggestionsFor(graph, step.id, catalog, values, step.does.kind === "for_each") : trigger ? suggestionsForTrigger(trigger, catalog, values) : []), [graph, step, trigger, catalog, values]);

  // Only with data, and only once the server knows the step.
  const all = useMemo(() => (step ? expressionsOf(step.does) : trigger?.on.kind === "event" && trigger.on.when ? [{ field: "when", text: trigger.on.when.includes("{{") ? trigger.on.when : `{{ ${trigger.on.when} }}` }] : []).slice(0, MOST), [step, trigger]);
  const asked = useSettled(all, 500);
  const on = saved && (run !== undefined || details.pins.length > 0) && asked === all;
  const tried = useQueries({
    queries: asked.map((e) => ({
      queryKey: ["value", "try", run, opened, e.text, details.pins.length],
      queryFn: () => host.call("kinetic.expression.try", { workflow: details.info.id, run: (run ?? null) as never, step: opened!, text: e.text }).then((v) => (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 300), (x: unknown) => `No value: ${messageOf(x)}`),
      enabled: on && !!opened,
      placeholderData: (old: string | undefined) => old,
    })),
  });
  const marks = tried.map((t) => t.data).join("\u0000");
  const previews = useMemo(
    () => Object.fromEntries(asked.flatMap((e, i) => (tried[i]?.data === undefined ? [] : [[e.field, tried[i].data] as const]))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
    [asked, marks],
  );
  return useMemo(() => ({ suggestions, problems: problems.filter((p) => p.step === opened), readOnly, previews, values }), [suggestions, problems, opened, readOnly, previews, values]);
}
