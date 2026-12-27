import { AskDialog, messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, AppShellHeader, Badge, Button, FlowCanvas, IconButton, Page, SidePanel, SidePanelContent, SidePanelHeader, Spacer, Stack, StepList, Text, useLargeViewport, type FlowCanvasHandle, type StepListItem } from "@twodb/blocks";
import { ArrowLeft, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { RunDetails, StepInfo } from "../api/kinetic.ts";
import { iconOf, linesOf, nameOfTrigger, nodesOf, subtitleOf, TRIGGERS } from "../editor/looks.tsx";
import { stepOf } from "../lib/graph.ts";
import { stateOfLine, statesOf } from "../lib/shown.ts";
import { duration, isOver, startedBy, STATES } from "../lib/words.ts";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { useRun } from "../parts/useRun.ts";
import { StepValues } from "../parts/Values.tsx";

export default function RunScreen({ id, menu }: { id: string; menu: ReactNode }) {
  const run = useRun(id);
  const navigate = useNavigate();
  if (run.data) return <Shown run={run.data} menu={menu} />;
  return (
    <Page>
      {run.error ? (
        <Alert tone="danger" icon action={{ label: "All runs", onClick: () => void navigate("/runs") }}>
          {messageOf(run.error)}
        </Alert>
      ) : (
        <Text variant="muted">Loading…</Text>
      )}
    </Page>
  );
}

/** On the canvas of its own version, with what each step did. */
function Shown({ run, menu }: { run: RunDetails; menu: ReactNode }) {
  const { info, graph, steps } = run;
  const host = useHost();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const { catalog, nameOf, shows } = useKinetic();
  const large = useLargeViewport();
  const canvas = useRef<FlowCanvasHandle>(null);
  const start = useRead("start", "kinetic.start", {});
  const name = start.data?.workflows.find((w) => w.id === info.workflow)?.name ?? "Workflow";
  const [canvasShown, setCanvasShown] = useState(false);
  const [asking, setAsking] = useState<"all" | "failed">();
  // What went wrong is what people look for. In a small window it would cover the rest.
  const [chosen, setChosen] = useState<string | undefined>(() => (large ? steps.find((s) => s.state === "failed")?.id : undefined));
  const step = steps.find((s) => s.id === chosen);
  useEffect(() => void (document.title = `${name}: run \u00b7 Kinetic`), [name]);

  const states = useMemo(() => statesOf(steps), [steps]);
  const nodes = useMemo(() => nodesOf(graph, catalog, { states }), [graph, catalog, states]);
  const lines = useMemo(() => linesOf(graph).map((l, i) => ({ ...l, state: stateOfLine(graph.lines[i]!, steps) })), [graph, steps]);
  const items = useMemo(() => {
    const order = new Map([...graph.triggers, ...graph.steps].map((s, i) => [s.id, i]));
    const time = (s: StepInfo) => Number(s.started ?? Number.MAX_SAFE_INTEGER);
    return [...steps]
      .sort((a, b) => time(a) - time(b) || (order.get(a.step) ?? 0) - (order.get(b.step) ?? 0))
      .map((s): StepListItem => {
        const part = stepOf(graph, s.step);
        const trigger = graph.triggers.find((t) => t.id === s.step);
        return {
          id: s.id, step: s.step, name: part?.name ?? (trigger ? nameOfTrigger(trigger, catalog) : "Start"), subtitle: part && subtitleOf(part, catalog), icon: part ? iconOf(part) : trigger ? TRIGGERS[trigger.on.kind].icon : undefined,
          state: s.state, inside: part?.inside ?? undefined, round: s.round, rounds: s.rounds ?? undefined, started: s.started === null ? null : Number(s.started), ended: s.ended === null ? null : Number(s.ended), error: s.error, about: s.about,
        };
      });
  }, [steps, graph, catalog]);

  const stop = useQuickAction(() => host.call("kinetic.run.stop", { id: info.id }), ["runs"]);
  const again = async (from_failed: boolean) => {
    const to = newId<"Run">();
    await host.call("kinetic.run.again", { id: info.id, new: to, from_failed });
    toast("It runs again.");
    void navigate(`/runs/${to}`);
  };
  const over = isOver(info.state);
  const part = step && stepOf(graph, step.step);
  const list = <StepList label="Steps of this run" items={items} selected={chosen} onSelect={(s) => (setChosen(s), canvas.current?.show(steps.find((x) => x.id === s)!.step))} emptyText="Nothing has begun yet" />;
  const about = [startedBy(info, nameOf), info.version ? `version ${info.version}` : "draft", `with ${nameOf(info.runs_as)}\u2019s access`, shows.full(Number(info.created)), info.started && info.ended ? duration(Number(info.ended) - Number(info.started)) : null].filter(Boolean).join(" \u00b7 ");
  return (
    <>
      <AppShellHeader bordered size="lg" inset="compact" weight="normal">
        {menu}
        <IconButton label="All runs" onClick={() => void navigate(`/runs?workflow=${info.workflow}`)}>
          <ArrowLeft />
        </IconButton>
        <Text as="h1" variant="heading" truncate>
          {name}
        </Text>
        <Badge tone={STATES[info.state].tone}>{STATES[info.state].label}</Badge>
        {large ? (
          <Text as="span" variant="hint" truncate>
            {about}
          </Text>
        ) : null}
        <Spacer />
        {large ? (
          <Button variant="ghost" onClick={() => void navigate(`/w/${info.workflow}`)}>
            Open the workflow
          </Button>
        ) : null}
        {over ? (
          <>
            {info.state === "failed" && info.by !== "test" ? (
              <Button variant="secondary" onClick={() => setAsking("failed")}>
                <RotateCcw /> {large ? "Go on from the failed step" : "Go on"}
              </Button>
            ) : null}
            {info.by !== "test" ? (
              <Button variant="secondary" onClick={() => setAsking("all")}>
                Run again
              </Button>
            ) : null}
          </>
        ) : (
          <Button variant="outlineDanger" loading={stop.busy} onClick={() => stop.run()}>
            <Square /> Stop
          </Button>
        )}
      </AppShellHeader>
      {info.about && info.state !== "done" ? (
        <Alert tone={info.state === "failed" ? "danger" : "info"} layout="banner" icon>
          {info.about}
        </Alert>
      ) : null}
      {large ? null : (
        <Stack gap="xs" inset="bar" divider="bottom">
          <Text variant="hint">{about}</Text>
          <Stack direction="row" gap="xs">
            <Button size="compact" variant={canvasShown ? "tab" : "tabActive"} aria-pressed={!canvasShown} onClick={() => setCanvasShown(false)}>
              Steps
            </Button>
            <Button size="compact" variant={canvasShown ? "tabActive" : "tab"} aria-pressed={canvasShown} onClick={() => setCanvasShown(true)}>
              Canvas
            </Button>
          </Stack>
        </Stack>
      )}
      <Stack as="main" direction="row" grow scroll="hidden">
        {large ? (
          <SidePanel side="left" defaultWidth={300} aria-label="Steps">
            <SidePanelContent>{list}</SidePanelContent>
          </SidePanel>
        ) : null}
        {large || canvasShown ? (
          <FlowCanvas
            ref={canvas}
            label={`Run of ${name}`}
            readOnly
            nodes={nodes}
            lines={lines}
            selected={step ? [step.step] : []}
            onSelect={(ids) => {
              const one = ids.at(-1);
              if (!one) setChosen(undefined);
              else if (one !== step?.step) setChosen((steps.find((s) => s.step === one && s.state === "failed") ?? steps.findLast((s) => s.step === one))?.id);
            }}
          />
        ) : (
          <Page as="div" padding="md">
            {list}
          </Page>
        )}
        <SidePanel side="right" mode={large ? "push" : "overlay"} open={!!step} onOpenChange={(o) => !o && setChosen(undefined)} defaultWidth={440} minWidth={320} maxWidth={860} resizeLabel="Resize the result" aria-label="What this step did">
          {step ? (
            <>
              <SidePanelHeader>
                <Text as="h2" variant="heading" truncate>
                  {items.find((i) => i.id === step.id)?.name}
                  {step.round ? `, round ${step.round.split(".").map((r) => Number(r) + 1).join(".")}` : ""}
                </Text>
                <IconButton size="sm" label="Close" onClick={() => setChosen(undefined)}>
                  <X />
                </IconButton>
              </SidePanelHeader>
              <Stack gap="md" padding="md" scroll="y" grow>
                <Text variant="muted">
                  {[
                    { ready: "Not started", running: "Running", waiting: "Waiting", done: "Done", failed: "Failed", skipped: "Left out", stopped: "Stopped" }[step.state],
                    step.started && step.ended ? duration(Number(step.ended) - Number(step.started)) : null,
                    step.tries > 1 ? `${step.tries} tries` : null,
                    step.way ? `went the way \u201c${step.way}\u201d` : null,
                    step.copied ? "taken from the run before" : null,
                    step.until && step.state === "waiting" ? `until ${shows.full(Number(step.until))}` : null,
                  ]
                    .filter(Boolean)
                    .join(" \u00b7 ")}
                </Text>
                {step.error ? <Alert tone="danger">{step.error}</Alert> : null}
                {step.about ? <Text>{step.about}</Text> : null}
                {step.child ? (
                  <Button variant="secondary" size="sm" onClick={() => void navigate(`/runs/${step.child}`)}>
                    Open the run it started
                  </Button>
                ) : null}
                {part?.does.kind === "approval" && step.state === "waiting" ? (
                  <Button size="sm" onClick={() => void navigate("/approvals")}>
                    Answer it
                  </Button>
                ) : null}
                <StepValues key={step.id} step={step} name={part ? `steps.${part.name}` : "trigger"} agent={part?.does.kind === "agent"} />
              </Stack>
            </>
          ) : null}
        </SidePanel>
      </Stack>
      {asking ? (
        <AskDialog title={asking === "all" ? "Run it again?" : "Go on from the failed step?"} submit={asking === "all" ? "Run again" : "Go on"} danger={false} areas={["runs"]} run={() => again(asking === "failed")} onClose={() => setAsking(undefined)}>
          {asking === "all" ? "Every step is done again with the same start, so what it did before happens a second time." : "Results of the steps that worked are taken over. The failed step and everything after it are done."}
        </AskDialog>
      ) : null}
    </>
  );
}
