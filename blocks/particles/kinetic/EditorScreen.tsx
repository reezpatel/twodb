import { Copy, FlaskConical, ListTree, Pin, PinOff, Play, Plus, Redo2, SearchX, StickyNote, Trash2, Undo2, WandSparkles, X, Zap } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Drawer, duration, EmptyState, Field, FindDialog, FloatingToolbar, FlowCanvas, IconButton, Input, SidePanel, SidePanelContent, SidePanelHeader, Skeleton, Stack, StepList, Switch, Tabs, Text, useLargeViewport, type FlowAdd, type FlowCanvasHandle } from "../../src";
import { open } from "../particle";
import { useToast } from "../parts/toasts";
import { Around } from "./fields";
import { actions, didOf, events, graphOf, me, problems as allProblems, runs, workflows } from "./mock";
import { pathOf, root, runPath, Shell, wayTo, WorkflowBar } from "./Shell";
import { itemsOf, KINDS, linesOf, nodesOf, nameOfTrigger, pluginOf, TRIGGERS, WorkflowChip } from "./show";
import { StepRules, StepSettings, TriggerSettings } from "./StepSettings";
import type { Did, Graph, Kind, On, Problem, ScreenProps, Step } from "./types";
import { Values } from "./Values";
import { WorkflowMenu } from "./WorkflowsPage";

interface Draft {
  past: Graph[];
  graph: Graph;
  next: Graph[];
}
/** Changed graphs, so that they are still there after a look at the runs. */
const drafts = new Map<string, Draft>();

export function EditorScreen({ id, children, ...props }: ScreenProps & { id: string; children: ReactNode }) {
  const { state, dialog, tab, item, go } = props;
  const large = useLargeViewport();
  const toast = useToast();
  const canvas = useRef<FlowCanvasHandle>(null);
  const [{ past, graph, next }, setAll] = useState<Draft>(() => drafts.get(`${id} ${state}`) ?? { past: [], graph: graphOf(id, state), next: [] });
  useEffect(() => void drafts.set(`${id} ${state}`, { past, graph, next }), [id, state, past, graph, next]);
  const [at, setAt] = useState<FlowAdd>();
  const [list, setList] = useState(false);
  const [pinned, setPinned] = useState(state === "pinned" ? ["sort"] : []);
  const [on, setOn] = useState(workflows.find((w) => w.id === id)?.is === "on");

  const w = workflows.find((x) => x.id === id);
  const way = w ? [...wayTo(w.project, w.folder), { label: w.name }] : [];
  const shell = { active: w ? pathOf(w.project) : "", go };
  if (!w || state === "missing")
    return (
      <Shell {...shell} way={[{ label: "Not found" }]}>
        <EmptyState size="fill" icon={<SearchX />} title="This workflow does not exist" description="Maybe it was deleted, or it belongs to another workspace." action={<Button onClick={() => open(root)}>To the projects</Button>} />
      </Shell>
    );
  if (state === "loading")
    return (
      <Shell {...shell} way={way}>
        <Stack grow padding="md" role="status" aria-label="Loading">
          <Skeleton className="h-full" />
        </Stack>
      </Shell>
    );

  // It is only looked at on a phone, as in the plugin.
  const readOnly = !large;
  const problems = state === "problems" ? allProblems : [];
  const running = state === "running";
  const last = runs.find((r) => r.workflow === id && r.state !== "queued");
  const did = last ? didOf(last) : [];
  const change = (to: Graph) => setAll((s) => ({ past: [...s.past, s.graph], graph: to, next: [] }));
  const choose = (step: string | null) => go({ item: step, tab: null, dialog: null });
  const step = graph.steps.find((s) => s.id === item);
  const trigger = graph.triggers.find((t) => t.id === item);
  const changeStep = (to: Partial<Step>) => change({ ...graph, steps: graph.steps.map((s) => (s.id === item ? { ...s, ...to } : s)) });
  const remove = (ids: string[]) => {
    const all = new Set([...ids, ...graph.steps.filter((s) => s.inside && ids.includes(s.inside)).map((s) => s.id)]);
    const keep = <T extends { id: string }>(some: T[]) => some.filter((s) => !all.has(s.id));
    return { triggers: keep(graph.triggers), steps: keep(graph.steps), notes: keep(graph.notes), lines: graph.lines.filter((l) => !all.has(l.from) && !all.has(l.to)) };
  };
  const newId = () => `new-${graph.steps.length + graph.triggers.length + graph.notes.length}-${past.length}`;

  const addStep = (pick: string) => {
    const action = actions.find((a) => a.id === pick);
    const base = action ? { ...KINDS.action.start, action: action.id } : KINDS[pick as Kind].start;
    const place = at ?? canvas.current?.middle() ?? { x: 0, y: 0 };
    const new_: Step = { id: newId(), name: (action?.title ?? KINDS[pick as Kind].label).toLowerCase().replace(/ (an?|the) /g, " ").replaceAll(" ", "_"), x: place.x, y: place.y, inside: place.inside, does: base as Step["does"] };
    const moved = new Map(at?.moves.map((m) => [m.id, m]));
    const move = <T extends { id: string; x: number; y: number }>(all: T[]) => all.map((s) => ({ ...s, ...(moved.has(s.id) ? { x: moved.get(s.id)!.x, y: moved.get(s.id)!.y } : {}) }));
    const cut = at?.line;
    const lines = cut ? graph.lines.filter((l) => !(l.from === cut.from && l.to === cut.to && (l.way ?? null) === (cut.way ?? null))) : graph.lines;
    change({ ...graph, triggers: move(graph.triggers), steps: [...move(graph.steps), new_], lines: [...lines, ...(at ? [{ from: at.from, way: at.way, to: new_.id }] : []), ...(cut ? [{ from: new_.id, to: cut.to }] : [])] });
    setAt(undefined);
    choose(new_.id);
  };
  const addTrigger = (pick: string) => {
    const start: On = pick in TRIGGERS ? TRIGGERS[pick as On["kind"]].start : { kind: "event", event: pick, when: "" };
    const t = { id: newId(), x: 0, y: graph.triggers.length ? Math.max(...graph.triggers.map((o) => o.y)) + 100 : 0, on: start };
    const to = graph.lines.find((l) => graph.triggers.some((o) => o.id === l.from))?.to;
    change({ ...graph, triggers: [...graph.triggers, t], lines: to ? [...graph.lines, { from: t.id, to }] : graph.lines });
    choose(t.id);
  };

  const saved = state === "offline" ? "No connection, it is saved later" : state === "conflict" ? "Not saved" : past.length ? "Saved just now" : "Saved";
  const actionsAtEnd = (
    <Stack direction="row" gap="xs" align="center">
      {large ? (
        <>
          <IconButton label="Undo" disabled={!past.length} onClick={() => setAll({ past: past.slice(0, -1), graph: past.at(-1)!, next: [graph, ...next] })}>
            <Undo2 />
          </IconButton>
          <IconButton label="Do it again" disabled={!next.length} onClick={() => setAll({ past: [...past, graph], graph: next[0]!, next: next.slice(1) })}>
            <Redo2 />
          </IconButton>
        </>
      ) : null}
      {w.version ? <Switch aria-label={on ? "Switch it off" : "Switch it on"} title={on ? "On" : "Off"} checked={on} onCheckedChange={setOn} /> : <WorkflowChip is="draft" />}
      {running ? (
        <Button size="sm" variant="outlineDanger" onClick={() => go({ state: null })}>
          Stop
        </Button>
      ) : (
        <Button size="sm" variant="secondary" disabled={!graph.triggers.length} onClick={() => go({ dialog: "input" })}>
          <Play /> Run
        </Button>
      )}
      {large ? (
        <Button size="sm" disabled={!graph.steps.length} onClick={() => go({ dialog: "publish" })}>
          Publish
        </Button>
      ) : null}
      <WorkflowMenu name={w.name} editor large={!large} go={go} />
    </Stack>
  );

  const opened = step ?? trigger;
  const aside = (
    <Drawer variant="flush" mode={large ? "push" : "overlay"} mobileSheet={false} resizable size={400} maxSize={720} resizeLabel="Resize the settings" title="Settings of the step" open={!!opened} onOpenChange={(yes) => yes || choose(null)}>
      {opened ? (
        <Around value={{ problems: problems.filter((p) => p.step === item), readOnly, previews: did.length > 0 }}>
          <SidePanelHeader>
            <Text as="h2" type="heading-5" truncate>
              {step ? KINDS[step.does.kind].label : TRIGGERS[trigger!.on.kind].label}
            </Text>
            <Stack direction="row">
              {readOnly ? null : (
                <>
                  {step && step.does.kind !== "for_each" ? (
                    <IconButton size="sm" label="Copy this step" onClick={() => (change({ ...graph, steps: [...graph.steps, { ...step, id: newId(), name: `${step.name}_2`, y: step.y + 120 }] }), toast("The step was copied."))}>
                      <Copy />
                    </IconButton>
                  ) : null}
                  <IconButton size="sm" variant="danger" label="Delete it" onClick={() => (change(remove([opened.id])), choose(null))}>
                    <Trash2 />
                  </IconButton>
                </>
              )}
              <IconButton size={large ? "sm" : "lg"} label="Close the settings" onClick={() => choose(null)}>
                <X />
              </IconButton>
            </Stack>
          </SidePanelHeader>
          <Stack inset="bar">
            <Tabs variant="segment" label="About this step" value={tab ?? "settings"} onValueChange={(t) => go({ tab: t === "settings" ? null : t })} items={[{ value: "settings", label: "Settings" }, { value: "result", label: "Last result" }]} />
          </Stack>
          <Stack key={`${opened.id} ${tab}`} gap="lg" padding="md" scroll="y" grow>
            {tab === "result" ? (
              <Result did={did.findLast((d) => d.step === item)} step={step} pinned={pinned.includes(opened.id)} readOnly={readOnly} onPin={() => go({ dialog: "pin" })} onShow={() => open(`${runPath(last!.id)}?item=${did.findLast((d) => d.step === item)!.id}`)} onUnpin={() => setPinned(pinned.filter((p) => p !== item))} />
            ) : (
              <>
                {problems.filter((p) => p.step === item && !p.field).map((p) => (
                  <Alert key={p.text} tone={p.stops ? "danger" : "warning"}>
                    {p.text}
                  </Alert>
                ))}
                {step ? (
                  <>
                    <Field label="Name" hint={`Later steps read its result as {{ steps.${step.name} }}.`}>
                      <Input value={step.name} disabled={readOnly} onChange={(e) => changeStep({ name: e.target.value })} />
                    </Field>
                    <StepSettings step={step} onChange={(does) => changeStep({ does })} dialog={dialog} go={go} />
                    <StepRules step={step} onChange={changeStep} />
                  </>
                ) : (
                  <TriggerSettings on={trigger!.on} go={go} onChange={(to) => change({ ...graph, triggers: graph.triggers.map((t) => (t.id === item ? { ...t, on: to } : t)) })} />
                )}
              </>
            )}
          </Stack>
        </Around>
      ) : null}
    </Drawer>
  );

  return (
    <Shell {...shell} way={way} actions={actionsAtEnd} aside={aside}>
      <Stack grow fill>
        <WorkflowBar workflow={id} active="editor">
          <Text as="span" type="caption" role="status" truncate>
            {[saved, w.version ? (w.changed || past.length ? `differs from version ${w.version}` : `same as version ${w.version}`) : "never published"].join(" · ")}
          </Text>
        </WorkflowBar>
        {state === "conflict" ? (
          <Alert tone="warning" layout="banner" icon action={{ label: "Take theirs", onClick: () => go({ state: null }) }}>
            Ben Mehta changed this draft at the same time. Your last changes are not saved.
          </Alert>
        ) : w.why ? (
          <Alert tone="warning" layout="banner" icon action={{ label: "Show the runs", onClick: () => open(`${root}/w/${id}/runs`) }}>
            {w.why}. Solve what is wrong, then switch it on again.
          </Alert>
        ) : problems.length ? (
          <Alert tone="danger" layout="banner" icon action={{ label: "Show the first", onClick: () => choose(problems[0]!.step!) }}>
            {problems.filter((p) => p.stops).length} things have to be solved before it can be published.
          </Alert>
        ) : readOnly ? (
          <Alert tone="info" layout="banner">
            Workflows are changed on a larger screen. Here you can look at them and run them.
          </Alert>
        ) : null}
        <Stack direction="row" grow fill>
          {list && large ? (
            <SidePanel side="left" defaultWidth={280} aria-label="Steps">
              <SidePanelContent>
                <StepList label="Steps of this workflow" open="all" items={itemsOf(graph, undefined, problems)} selected={item ?? undefined} onSelect={(s) => (choose(s), canvas.current?.show(s))} />
              </SidePanelContent>
            </SidePanel>
          ) : null}
          <div className="relative flex min-h-0 min-w-0 flex-1">
            {graph.triggers.length || graph.steps.length ? (
              <FlowCanvas
                surface="flat"
                ref={canvas}
                label={`Steps of ${w.name}`}
                nodes={nodesOf(graph, { problems, pinned, did: running ? did : undefined })}
                lines={linesOf(graph, running ? did : undefined)}
                selected={item ? [item] : []}
                onSelect={(ids) => ids.length < 2 && (ids[0] ?? null) !== item && choose(ids[0] ?? null)}
                onOpen={choose}
                readOnly={readOnly}
                onMove={(moves) => {
                  const to = new Map(moves.map((m) => [m.id, m]));
                  const move = <T extends { id: string; x: number; y: number }>(all: T[]) => all.map((s) => ({ ...s, x: to.get(s.id)?.x ?? s.x, y: to.get(s.id)?.y ?? s.y }));
                  change({ ...graph, triggers: move(graph.triggers), notes: move(graph.notes), steps: move(graph.steps).map((s) => (to.get(s.id)?.inside === undefined ? s : { ...s, inside: to.get(s.id)!.inside ?? undefined })) });
                }}
                onConnect={(l) => change({ ...graph, lines: [...graph.lines, l] })}
                onDelete={({ nodes, lines }) => {
                  const left = remove(nodes);
                  change({ ...left, lines: left.lines.filter((l) => !lines.some((c) => c.from === l.from && c.to === l.to && (c.way ?? null) === (l.way ?? null))) });
                  choose(null);
                }}
                onAdd={(place) => (setAt(place), go({ dialog: "step" }))}
                onNote={(n, c) => change({ ...graph, notes: graph.notes.map((o) => (o.id === n ? { ...o, ...c } : o)) })}
              />
            ) : (
              <EmptyState size="fill" icon={<Zap />} title="What starts it?" description="A schedule, something that happens in TwoDB, another service, or somebody who presses Run." action={readOnly ? undefined : <Button onClick={() => go({ dialog: "trigger" })}>Choose a trigger</Button>} />
            )}
            {readOnly || !graph.triggers.length ? null : (
              <FloatingToolbar label="Add and arrange" placement="container" position="top-center" size="sm">
                <Button size="sm" onClick={() => (setAt(undefined), go({ dialog: "step" }))}>
                  <Plus /> Step
                </Button>
                <Button size="sm" variant="ghost" onClick={() => go({ dialog: "trigger" })}>
                  <Zap /> Trigger
                </Button>
                <Button size="sm" variant="ghost" onClick={() => change({ ...graph, notes: [...graph.notes, { id: newId(), width: 240, height: 100, text: "A note", ...(canvas.current?.middle() ?? { x: 0, y: 300 }) }] })}>
                  <StickyNote /> Note
                </Button>
                <IconButton label="Tidy up" onClick={() => (canvas.current?.fit(), toast("This is a mock, the steps stay where they are."))}>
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
      {dialog === "step" ? <StepPicker onPick={addStep} onClose={() => go({ dialog: null })} /> : null}
      {dialog === "trigger" ? <TriggerPicker onPick={addTrigger} onClose={() => go({ dialog: null })} /> : null}
      {children}
    </Shell>
  );
}

function Result({ did, step, pinned, readOnly, onPin, onUnpin, onShow }: { did?: Did; step?: Step; pinned: boolean; readOnly: boolean; onPin: () => void; onUnpin: () => void; /** The whole run that it is from. */ onShow: () => void }) {
  const toast = useToast();
  return (
    <>
      {readOnly ? null : (
        <Stack direction="row" gap="xs" wrap>
          {step && step.does.kind !== "for_each" ? (
            <Button size="sm" variant="secondary" onClick={() => toast("This is a mock, the step did not run.")}>
              <FlaskConical /> Try this step
            </Button>
          ) : null}
          <Button size="sm" variant="secondary" onClick={pinned ? onUnpin : onPin}>
            {pinned ? <PinOff /> : <Pin />} {pinned ? "Unpin" : "Pin"}
          </Button>
        </Stack>
      )}
      {pinned ? (
        <Alert tone="info" action={readOnly ? undefined : { label: "Change", onClick: onPin }}>
          Data is pinned by {me}. Runs of the draft take it instead of doing this.
        </Alert>
      ) : null}
      {did && did.state !== "skipped" && did.state !== "ready" ? (
        <>
          <Text type="caption">{[{ done: "Done", failed: "Failed", running: "Running", waiting: "Waiting", stopped: "Stopped" }[did.state], did.started && did.ended ? duration(did.ended - did.started) : null, did.tries ? `${did.tries} tries` : null].filter(Boolean).join(" · ")}</Text>
          {did.error ? <Alert tone="danger">{did.error}</Alert> : null}
          <Values did={did} path={step ? `steps.${step.name}` : "trigger"} agent={step?.does.kind === "agent"} />
          <Button size="sm" variant="ghost" onClick={onShow}>
            Show the whole run
          </Button>
        </>
      ) : (
        <Text type="body-muted">It has not run yet. Trying it really does it, with your access.</Text>
      )}
    </>
  );
}

const fits = (text: string) => (o: { label: string; about?: string; group: string }) => text.trim().toLowerCase().split(/\s+/).every((word) => `${o.label} ${o.about} ${o.group}`.toLowerCase().includes(word));
interface PickerProps {
  onPick: (id: string) => void;
  onClose: () => void;
}
/** Which step comes next. Actions of TwoDB are in the same list. */
function StepPicker({ onPick, onClose }: PickerProps) {
  const [text, setText] = useState("");
  const all = [
    ...Object.entries(KINDS).filter(([id]) => id !== "action").map(([id, { label, about, icon, group }]) => ({ id, label, about, icon, group })),
    ...actions.map((a) => ({ id: a.id, label: a.title, about: a.about, icon: pluginOf(a.id).icon, group: pluginOf(a.id).label })),
  ];
  return <FindDialog title="Add a step" placeholder="What should happen next?" text={text} onText={setText} options={all.filter(fits(text))} empty="No step has this name." onClose={onClose} onPick={onPick} />;
}
function TriggerPicker({ onPick, onClose }: PickerProps) {
  const [text, setText] = useState("");
  const all = [
    ...(["call", "schedule", "webhook"] as const).map((id) => ({ id: id as string, label: TRIGGERS[id].label, about: TRIGGERS[id].about, icon: TRIGGERS[id].icon, group: "Triggers" })),
    ...events.map((e) => ({ id: e.id, label: e.title, about: e.about, icon: pluginOf(e.id).icon, group: pluginOf(e.id).label })),
  ];
  return <FindDialog title="Add a trigger" placeholder="What starts this workflow?" text={text} onText={setText} options={all.filter(fits(text))} empty="No trigger has this name." onClose={onClose} onPick={onPick} />;
}

/** The name of the part that a problem belongs to. */
export const nameOfPart = (g: Graph, p: Problem) => g.steps.find((s) => s.id === p.step)?.name ?? (g.triggers[0] ? nameOfTrigger(g.triggers[0]) : "Trigger");

