import { codeOf, messageOf, newId, useKeys, useSettled, useToasts } from "@twodb/app-kit";
import {
  Alert, AppShellHeader, Badge, Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, FlowCanvas, IconButton, Input, Page, SidePanel, SidePanelContent, SidePanelHeader, Spacer, Stack, StepList, Switch, Text, useLargeViewport,
  type FlowAdd, type FlowCanvasHandle, type FlowPlace,
} from "@twodb/blocks";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Copy, Ellipsis, FlaskConical, History, ListTree, Pin, PinOff, Play, Plus, Redo2, Settings2, StickyNote, Trash2, Undo2, Upload, WandSparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { Does, Graph, On, WorkflowDetails } from "../api/kinetic.ts";
import { copied, pasted, tidy } from "../lib/arrange.ts";
import { Draft, type SaveState } from "../lib/draft.ts";
import { addNote, addStep, addTrigger, applyMoves, before, changeStep, changeTrigger, connect, copyStep, remove, removeLine, stepOf, whyNot } from "../lib/graph.ts";
import { expressionsOf, statesOf, stateOfLine } from "../lib/shown.ts";
import { suggestionsFor, suggestionsForTrigger } from "../lib/suggest.ts";
import { setUnsaved } from "../lib/unsaved.ts";
import { duration, isOver, STATES } from "../lib/words.ts";
import { StateBadge, WorkflowMenu } from "../pages/WorkflowsPage.tsx";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { useNews } from "../parts/live.ts";
import { useRun } from "../parts/useRun.ts";
import { StepValues } from "../parts/Values.tsx";
import { InputDialog, PinDialog, PublishDialog, RulesDialog, triggerForHand, VersionsDialog } from "./dialogs.tsx";
import { AroundContext, type Around } from "./fields.tsx";
import { iconOf, KINDS, linesOf, nodesOf, TRIGGERS } from "./looks.tsx";
import { StepPicker, TriggerPicker } from "./Picker.tsx";
import { StepRules, StepSettings } from "./StepSettings.tsx";
import { TriggerSettings } from "./TriggerSettings.tsx";

/** Drafts that are saved for the last time, by the id of the workflow. */
const leaving = new Map<string, Promise<void>>();

export default function EditorScreen({ id, menu }: { id: string; menu: ReactNode }) {
  const navigate = useNavigate();
  const host = useHost();
  const details = useQuery({
    queryKey: ["workflow", "kinetic.workflow.get", { id }],
    // What was changed right before leaving may still be on its way.
    queryFn: async () => (await leaving.get(id), host.call("kinetic.workflow.get", { id: id as never })),
    // An old draft must never be edited, so it is read anew each time the editor opens.
    gcTime: 0,
  });
  if (details.data) return <Editor details={details.data} reload={() => details.refetch().then((r) => r.data)} menu={menu} />;
  return (
    <Page>
      {details.error ? (
        <Alert tone="danger" icon action={{ label: "All workflows", onClick: () => void navigate("/") }}>
          {messageOf(details.error)}
        </Alert>
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </Page>
  );
}

const SAVES: Record<SaveState, string> = { saved: "Saved", saving: "Saving\u2026", waiting: "Saving\u2026", offline: "No connection, it is saved later", conflict: "Changed by somebody else", failed: "Not saved" };
type Adding = { at?: FlowAdd } | "trigger";
type DialogKind = "publish" | "versions" | "rules" | "input" | { pin: string; value: unknown };

function Editor({ details, reload, menu }: { details: WorkflowDetails; reload: () => Promise<WorkflowDetails | undefined>; menu: ReactNode }) {
  const { info } = details;
  const host = useHost();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const { me, catalog, nameOf } = useKinetic();
  const large = useLargeViewport();
  const readOnly = !large;
  const canvas = useRef<FlowCanvasHandle>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [adding, setAdding] = useState<Adding>();
  const [dialog, setDialog] = useState<DialogKind>();
  const [list, setList] = useState(false);
  const [shown, setShown] = useState<string>();
  const start = useRead("start", "kinetic.start", {});

  const [draft] = useState(() => new Draft({ save: (c, revision) => host.call("kinetic.workflow.save", { id: info.id, revision, ...c }), codeOf, messageOf }, { graph: details.graph, rules: details.rules }, details.revision, details.problems));
  const now = useSyncExternalStore(draft.listen, draft.now);
  const { graph } = now;
  useEffect(() => {
    draft.open();
    return () => {
      const last = draft.close().finally(() => leaving.get(info.id) === last && leaving.delete(info.id));
      leaving.set(info.id, last);
    };
  }, [draft, info.id]);
  useEffect(() => {
    setUnsaved(draft, draft.unsaved);
    return () => setUnsaved(draft, false);
  }, [draft, now]);
  useEffect(() => void (document.title = `${info.name} \u00b7 Kinetic`), [info.name]);
  // Somebody else has saved, and there is nothing here that would be lost.
  useEffect(() => {
    if (details.revision > draft.now().revision && !draft.unsaved && draft.now().state === "saved") draft.replace({ graph: details.graph, rules: details.rules }, details.revision, details.problems);
  }, [details, draft]);
  const params = useMemo(() => ({ id: info.id }), [info.id]);
  useNews(null, (n) => {
    if (n.kind === "missed" || (n.kind === "workflow" && n.workflow.id === info.id && n.workflow.edited_by !== me.user)) void reload();
    else if (n.kind === "workflow" && n.workflow.id === info.id) client.setQueryData<WorkflowDetails>(["workflow", "kinetic.workflow.get", params], (old) => old && { ...old, info: n.workflow });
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
      ...graph.triggers.map((t) => ({ id: t.id, name: nodes.find((n) => n.id === t.id && n.kind !== "note") ? TRIGGERS[t.on.kind].label : "", icon: TRIGGERS[t.on.kind].icon })),
      ...graph.steps.map((s) => ({ id: s.id, name: s.name, icon: iconOf(s), inside: s.inside ?? undefined, problem: now.problems.filter((p) => p.step === s.id).map((p) => ({ text: p.text, stops: p.stops }))[0], pinned: pins.has(s.id) })),
    ],
    [graph, nodes, now.problems, pins],
  );
  const general = now.problems.filter((p) => !p.step);

  return (
    <>
      <AppShellHeader bordered size="lg" inset="compact" weight="normal">
        {menu}
        <IconButton label="All workflows" onClick={() => void navigate("/")}>
          <ArrowLeft />
        </IconButton>
        <Text as="h1" variant="heading" truncate>
          {info.name}
        </Text>
        <StateBadge w={info} />
        {large ? (
          <Text as="span" variant="hint" truncate role="status">
            {[SAVES[now.state], info.version ? (info.changed ? `Draft, differs from version ${info.version}` : `Same as version ${info.version}`) : "Never published", info.runs_as ? `Runs with ${nameOf(info.runs_as)}\u2019s access` : null].filter(Boolean).join(" \u00b7 ")}
          </Text>
        ) : null}
        <Spacer />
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
        {info.version ? <Switch aria-label={info.active ? "Switch it off" : "Switch it on"} title={info.active ? "On" : "Off"} checked={info.active} disabled={setActive.busy} onCheckedChange={(on) => setActive.run(on)} /> : null}
        {active && !isOver(active.state) ? (
          <Button variant="outlineDanger" onClick={() => stop.run(active.id)}>
            Stop
          </Button>
        ) : (
          <Button variant="secondary" loading={go.busy} onClick={runDraft}>
            <Play /> Run
          </Button>
        )}
        {large ? (
          <Button onClick={() => void draft.flush().then(() => setDialog("publish"))}>
            <Upload /> Publish
          </Button>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label="More about this workflow">
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void navigate(`/runs?workflow=${info.id}`)}>
              <History /> Runs
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("versions")}>
              <History /> Versions
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setDialog("rules")}>
              <Settings2 /> Settings
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <WorkflowMenu w={info} start={start.data} onGone={() => void navigate("/")} />
      </AppShellHeader>
      {now.state === "conflict" ? (
        <Alert tone="warning" layout="banner" icon>
          <Stack direction="row" gap="sm" align="center" wrap>
            <Text as="span">Somebody has changed this workflow meanwhile.</Text>
            <Button size="sm" variant="secondary" onClick={() => void reload().then((d) => d && draft.replace({ graph: d.graph, rules: d.rules }, d.revision, d.problems))}>
              Take theirs
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void reload().then((d) => d && draft.keepMine(d.revision))}>
              Keep mine
            </Button>
          </Stack>
        </Alert>
      ) : null}
      {now.state === "failed" ? (
        <Alert tone="danger" layout="banner" icon action={{ label: "Try again", onClick: () => void draft.flush() }}>
          {now.why}
        </Alert>
      ) : null}
      {info.paused ? (
        <Alert tone="warning" layout="banner" icon>
          It was switched off by itself. {info.paused}
        </Alert>
      ) : null}
      {general.length ? (
        <Alert tone="danger" layout="banner" icon>
          {general.map((p) => p.text).join(" ")}
        </Alert>
      ) : null}
      {active ? (
        <Stack direction="row" gap="sm" align="center" inset="bar" divider="bottom" wrap>
          <Badge tone={STATES[active.state].tone}>{STATES[active.state].label}</Badge>
          <Text as="span" variant="muted">
            {[active.about, active.started && active.ended ? duration(Number(active.ended) - Number(active.started)) : null].filter(Boolean).join(" \u00b7 ") || "This run is shown on the canvas."}
          </Text>
          <Spacer />
          <Button size="sm" variant="ghost" onClick={() => void navigate(`/runs/${active.id}`)}>
            Open the run
          </Button>
          <IconButton label="Do not show this run" onClick={() => setShown(undefined)}>
            <X />
          </IconButton>
        </Stack>
      ) : null}
      {readOnly ? (
        <Stack inset="bar" divider="bottom">
          <Text variant="hint">It can be looked at here. To change it, use a larger window.</Text>
        </Stack>
      ) : null}
      <Stack as="main" direction="row" grow scroll="hidden">
        {list && large ? (
          <SidePanel side="left" defaultWidth={260} aria-label="Steps">
            <SidePanelHeader>
              Steps
              <IconButton label="Close the list" size="sm" onClick={() => setList(false)}>
                <X />
              </IconButton>
            </SidePanelHeader>
            <SidePanelContent>
              <StepList label="Steps" items={items} open="all" selected={opened} onSelect={(s) => (setSelected([s]), canvas.current?.show(s))} />
            </SidePanelContent>
          </SidePanel>
        ) : null}
        <Stack grow scroll="hidden">
          {large ? (
            <Stack direction="row" gap="xs" inset="bar" divider="bottom" wrap>
              <Button size="sm" variant="ghost" onClick={() => setAdding({})}>
                <Plus /> Step
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAdding("trigger")}>
                <Plus /> Trigger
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
              <Spacer />
              <Button size="sm" variant="ghost" onClick={() => (change(tidy(graph)), requestAnimationFrame(() => canvas.current?.fit()))}>
                <WandSparkles /> Tidy up
              </Button>
              <Button size="sm" variant={list ? "selectedHighlight" : "ghost"} aria-pressed={list} onClick={() => setList(!list)}>
                <ListTree /> List
              </Button>
            </Stack>
          ) : null}
          <FlowCanvas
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
          {!graph.triggers.length && !graph.steps.length && large ? (
            <Stack direction="row" justify="center" padding="md" gap="sm">
              <Button onClick={() => setAdding("trigger")}>Choose what starts it</Button>
            </Stack>
          ) : null}
        </Stack>
        <SidePanel side="right" variant="fixed" mode={large ? "push" : "overlay"} open={!!(step ?? trigger)} onOpenChange={(o) => !o && setSelected([])} defaultWidth={400} minWidth={320} maxWidth={720} resizeLabel="Resize the settings" aria-label="Settings of the step">
          {opened && (step ?? trigger) ? (
            <AroundContext.Provider value={around}>
              <SidePanelHeader>
                <Text as="span" variant="heading" truncate>
                  {step ? KINDS[step.does.kind].label : TRIGGERS[trigger!.on.kind].label}
                </Text>
                <Stack direction="row" gap="none">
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
                  <IconButton size="sm" label="Close the settings" onClick={() => setSelected([])}>
                    <X />
                  </IconButton>
                </Stack>
              </SidePanelHeader>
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
                <Results
                  details={details}
                  id={opened}
                  name={step ? `steps.${step.name}` : "trigger"}
                  agent={step?.does.kind === "agent"}
                  steps={steps}
                  readOnly={readOnly}
                  testing={test.busy}
                  onTest={step && step.does.kind !== "for_each" && !readOnly ? () => test.run(step.id) : undefined}
                  onPin={(value) => setDialog({ pin: opened, value })}
                  onUnpin={() => unpin.run(opened)}
                />
              </Stack>
            </AroundContext.Provider>
          ) : null}
        </SidePanel>
      </Stack>

      {adding === "trigger" ? <TriggerPicker catalog={catalog} onPick={addOn} onClose={() => setAdding(undefined)} /> : adding ? <StepPicker catalog={catalog} onPick={(does, name) => place(does, name, adding.at)} onClose={() => setAdding(undefined)} /> : null}
      {dialog === "publish" ? (
        <PublishDialog
          info={info}
          content={now}
          revision={now.revision}
          problems={now.problems}
          onShow={(s) => (setDialog(undefined), setSelected([s]), canvas.current?.show(s))}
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

function Results({ details, id, name, agent, steps, readOnly, testing, onTest, onPin, onUnpin }: { details: WorkflowDetails; id: string; name: string; agent: boolean; steps: NonNullable<ReturnType<typeof useRun>["data"]>["steps"]; readOnly: boolean; testing: boolean; onTest?: () => void; onPin: (value: unknown) => void; onUnpin: () => void }) {
  const host = useHost();
  const { nameOf } = useKinetic();
  const pin = details.pins.find((p) => p.step === id);
  const last = steps.findLast((s) => s.step === id);
  const take = useQuickAction(async () => onPin(last?.output_size ? await host.call("kinetic.run.value", { step: last.id, which: "output" }) : null), []);
  return (
    <Stack gap="md" divider="top" as="section" aria-label="Last result">
      <Stack direction="row" gap="xs" align="center" wrap>
        <Text as="h2" variant="heading" grow>
          Last result
        </Text>
        {readOnly ? null : pin ? (
          <Button size="sm" variant="secondary" onClick={onUnpin}>
            <PinOff /> Unpin
          </Button>
        ) : (
          <Button size="sm" variant="secondary" loading={take.busy} onClick={() => take.run()}>
            <Pin /> Pin
          </Button>
        )}
        {onTest ? (
          <Button size="sm" variant="secondary" loading={testing} onClick={onTest}>
            <FlaskConical /> Try this step
          </Button>
        ) : null}
      </Stack>
      {pin ? (
        <Alert tone="info" action={readOnly ? undefined : { label: "Change", onClick: () => onPin(pin.value) }}>
          Data is pinned by {nameOf(pin.by)}. Runs of the draft take it instead of doing this.
        </Alert>
      ) : null}
      {last ? (
        <>
          <Text variant="hint">
            {[last.state, last.started && last.ended ? duration(Number(last.ended) - Number(last.started)) : null, last.about, last.tries > 1 ? `${last.tries} tries` : null].filter(Boolean).join(" \u00b7 ")}
          </Text>
          {last.error ? <Alert tone="danger">{last.error}</Alert> : null}
          <StepValues step={last} name={name} agent={agent} />
        </>
      ) : (
        <Text variant="muted">It has not run yet. Trying it really does it, with your access.</Text>
      )}
    </Stack>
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
