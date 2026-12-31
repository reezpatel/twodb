import { AskDialog, messageOf, newId, useToasts } from "@twodb/app-kit";
import { Alert, Button, Drawer, EmptyState, FlowCanvas, IconButton, OpenRow, OpenRows, Select, SidePanel, SidePanelContent, SidePanelHeader, Skeleton, Stack, StepList, Tabs, Text, useLargeViewport, type FlowCanvasHandle, type StepListItem } from "@twodb/blocks";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronLeft, History, RotateCcw, Square, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { RunDetails, RunInfo, RunState, StepInfo } from "../api/kinetic.ts";
import { iconOf, iconOfTrigger, linesOf, nameOfTrigger, nodesOf, subtitleOf } from "../editor/looks.tsx";
import { stepOf } from "../lib/graph.ts";
import { runPath, workflowPath } from "../lib/projects.ts";
import { stateOfLine, statesOf } from "../lib/shown.ts";
import { duration, isOver, startedBy, STEP_STATES } from "../lib/words.ts";
import { ANY_STATE, NoRun } from "../pages/RunsPage.tsx";
import { Aside, HeaderActions, useName, WorkflowBar } from "../parts/chrome.tsx";
import { useKinetic } from "../parts/context.tsx";
import { useHost, useQuickAction, useRead } from "../parts/data.ts";
import { Ready, RunChip } from "../parts/show.tsx";
import { useRun } from "../parts/useRun.ts";
import { StepValues } from "../parts/Values.tsx";
import { WorkflowMenu } from "../parts/WorkflowMenu.tsx";
import { Navigate, useNavigate } from "../parts/nav.tsx";

const COUNT = 50;
/** The runs of one workflow, the newest first. */
function RunList({ workflow, open }: { workflow: string; open?: string }) {
  const host = useHost();
  const navigate = useNavigate();
  const { nameOf, shows } = useKinetic();
  const [only, setOnly] = useState("all");
  const runs = useInfiniteQuery({
    queryKey: ["runs", "of", workflow, only],
    queryFn: ({ pageParam }) => host.call("kinetic.run.list", { workflow: workflow as never, states: only === "all" ? [] : [only as RunState], before: pageParam as never, count: COUNT }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: RunInfo[]) => (last.length === COUNT ? last.at(-1)!.id : undefined),
  });
  return (
    <Stack gap="sm">
      <Select aria-label="State" value={only} onValueChange={setOnly} options={ANY_STATE} />
      <Ready of={{ data: runs.data?.pages.flat(), error: runs.error, refetch: runs.refetch as never }}>
        {(all) =>
          all.length ? (
            <>
              <OpenRows label="Runs of this workflow">
                {all.map((r) => (
                  <OpenRow key={r.id} title={shows.short(r.created)} description={[startedBy(r, nameOf), r.started && r.ended ? duration(r.ended - r.started) : null].filter(Boolean).join(" \u00b7 ")} active={r.id === open} actions={<RunChip state={r.state} />} onOpen={() => void navigate(runPath(r))} />
                ))}
              </OpenRows>
              {runs.hasNextPage ? (
                <Button size="sm" variant="ghost" loading={runs.isFetchingNextPage} onClick={() => void runs.fetchNextPage()}>
                  Show older ones
                </Button>
              ) : null}
            </>
          ) : (
            <EmptyState size="sm" icon={<History />} title="No run in this state" />
          )
        }
      </Ready>
    </Stack>
  );
}

const LAST = { states: [], before: null, count: 1 };
/**
 * What a workflow did: its runs, and one of them on the canvas of its own version with what each step did. Without `run` it goes
 * to the last one, but a phone then shows only the list. `step` in the address is the one that is shown.
 */
export default function RunScreen({ workflow, run: id }: { workflow: string; run?: string }) {
  const large = useLargeViewport();
  const navigate = useNavigate();
  const start = useRead("start", "kinetic.start", {});
  const listed = start.data?.workflows.find((w) => w.id === workflow);
  // One that is not in the lists yet.
  const other = useRead("workflow", "kinetic.workflow.get", { id: workflow as never }, !!start.data && !listed);
  const w = listed ?? other.data?.info;
  useName(w?.name);
  const last = useRead("runs", "kinetic.run.list", { workflow: workflow as never, ...LAST }, !id);
  const run = useRun(id);
  const toEditor = (show: string) => void navigate(`${workflowPath(workflow)}?show=${show}`);
  const menu = w ? <WorkflowMenu w={w} open large={!large} onEditor={toEditor} /> : null;
  const waiting = (
    <Stack grow padding="md" role="status" aria-label="Loading">
      <Skeleton className="h-full" />
    </Stack>
  );

  if (id && run.data && run.data.info.workflow === workflow) return <Shown run={run.data} name={w?.name ?? "Workflow"} menu={menu} />;
  if (id && run.data) return <Navigate to={runPath(run.data.info)} replace />;
  if (!id && large && last.data?.length) return <Navigate to={runPath(last.data[0]!)} replace />;
  const failed = id ? run.error : (last.error ?? other.error);
  const all = <Button onClick={() => void navigate(id ? `${workflowPath(workflow)}/runs` : "/runs")}>All runs</Button>;
  return (
    <Stack grow fill>
      <HeaderActions>{menu}</HeaderActions>
      <WorkflowBar workflow={workflow} active="runs" />
      {failed ? (
        <NoRun why={messageOf(failed)} action={all} />
      ) : id || !last.data ? (
        waiting
      ) : last.data.length ? (
        <Stack grow padding="md" scroll="y">
          <RunList workflow={workflow} />
        </Stack>
      ) : (
        <EmptyState size="fill" icon={<History />} title="It has not run yet" description={w?.active ? "It waits for its trigger, or for somebody who presses Run." : "Run the draft to try it, or publish it so that it runs by itself."} action={<Button onClick={() => void navigate(workflowPath(workflow))}>To the editor</Button>} />
      )}
    </Stack>
  );
}

function Shown({ run, name, menu }: { run: RunDetails; name: string; menu: React.ReactNode }) {
  const { info, graph, steps } = run;
  const host = useHost();
  const navigate = useNavigate();
  const { toast } = useToasts();
  const { catalog, nameOf, shows } = useKinetic();
  const large = useLargeViewport();
  const canvas = useRef<FlowCanvasHandle>(null);
  const [search, setSearch] = useSearchParams();
  const [side, setSide] = useState("runs");
  const [shape, setShape] = useState("steps");
  const [asking, setAsking] = useState<"all" | "failed">();
  // What went wrong is what people look for. In a small window it would cover the rest.
  const wanted = search.get("step");
  const chosen = wanted ?? (large ? steps.find((s) => s.state === "failed")?.id : undefined);
  const step = steps.find((s) => s.id === chosen);
  const choose = (id: string | undefined) => setSearch({ step: id ?? "none" }, { replace: true });
  const at = useRef(step?.step);
  at.current = step?.step;
  useEffect(() => {
    if (wanted && at.current) requestAnimationFrame(() => at.current && canvas.current?.show(at.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when a run is opened at a step
  }, [info.id]);

  const states = useMemo(() => statesOf(steps), [steps]);
  const nodes = useMemo(() => nodesOf(graph, catalog, { states }), [graph, catalog, states]);
  const lines = useMemo(() => linesOf(graph).map((l, i) => ({ ...l, state: stateOfLine(graph.lines[i]!, steps) })), [graph, steps]);
  const items = useMemo(() => {
    const order = new Map([...graph.triggers, ...graph.steps].map((s, i) => [s.id, i]));
    const time = (s: StepInfo) => s.started ?? Number.MAX_SAFE_INTEGER;
    return [...steps]
      .sort((a, b) => time(a) - time(b) || (order.get(a.step) ?? 0) - (order.get(b.step) ?? 0))
      .map((s): StepListItem => {
        const part = stepOf(graph, s.step);
        const trigger = graph.triggers.find((t) => t.id === s.step);
        return {
          id: s.id, step: s.step, name: part?.name ?? (trigger ? nameOfTrigger(trigger, catalog) : "Start"), subtitle: part && subtitleOf(part, catalog), icon: part ? iconOf(part) : trigger ? iconOfTrigger(trigger) : undefined,
          state: s.state, inside: part?.inside ?? undefined, round: s.round, rounds: s.rounds ?? undefined, started: s.started, ended: s.ended, error: s.error, about: s.about,
        };
      });
  }, [steps, graph, catalog]);

  const stop = useQuickAction(() => host.call("kinetic.run.stop", { id: info.id }), ["runs"]);
  const again = async (from_failed: boolean) => {
    const to = newId<"Run">();
    await host.call("kinetic.run.again", { id: info.id, new: to, from_failed });
    toast("It runs again.");
    void navigate(runPath({ workflow: info.workflow, id: to }));
  };
  const failed = info.state === "failed";
  const part = step && stepOf(graph, step.step);
  const list = <StepList key={info.id} label="Steps of this run" items={items} selected={step?.id} onSelect={(s) => (choose(s), canvas.current?.show(steps.find((x) => x.id === s)!.step))} emptyText="Nothing has begun yet" />;
  const about = [startedBy(info, nameOf), info.version ? `version ${info.version}` : "draft", `with ${nameOf(info.runs_as)}\u2019s access`, shows.full(info.created), info.started && info.ended ? duration(info.ended - info.started) : null].filter(Boolean).join(" \u00b7 ");
  const said = (
    <>
      <RunChip state={info.state} />
      <Text as="span" type="caption" truncate={large}>
        {about}
      </Text>
    </>
  );
  return (
    <>
      <HeaderActions>
        <Stack direction="row" gap="xs" align="center">
          {!isOver(info.state) ? (
            <Button size="sm" variant="outlineDanger" loading={stop.busy} onClick={() => stop.run()}>
              <Square /> Stop
            </Button>
          ) : info.by === "test" ? null : (
            <>
              {failed ? (
                <Button size="sm" variant="secondary" onClick={() => setAsking("failed")}>
                  <RotateCcw /> {large ? "Go on from the failed step" : "Go on"}
                </Button>
              ) : null}
              {large || !failed ? (
                <Button size="sm" variant="secondary" onClick={() => setAsking("all")}>
                  Run again
                </Button>
              ) : null}
            </>
          )}
          {menu}
        </Stack>
      </HeaderActions>
      <Aside>
        <Drawer variant="flush" mode={large ? "push" : "overlay"} mobileSheet={false} resizable size={400} maxSize={860} resizeLabel="Resize the result" title="What this step did" open={!!step} onOpenChange={(yes) => yes || choose(undefined)}>
          {step ? (
            <>
              <SidePanelHeader>
                <Text as="h2" type="heading-5" truncate>
                  {items.find((i) => i.id === step.id)?.name}
                  {step.round ? `, round ${step.round.split(".").map((r) => Number(r) + 1).join(".")}` : ""}
                </Text>
                <IconButton size={large ? "sm" : "lg"} label="Close" onClick={() => choose(undefined)}>
                  <X />
                </IconButton>
              </SidePanelHeader>
              <Stack key={step.id} gap="md" padding="md" scroll="y" grow>
                <Text type="caption">
                  {[
                    STEP_STATES[step.state],
                    step.started && step.ended ? duration(step.ended - step.started) : null,
                    step.tries > 1 ? `${step.tries} tries` : null,
                    step.way ? `went the way \u201c${step.way}\u201d` : null,
                    step.copied ? "taken from the run before" : null,
                    step.until && step.state === "waiting" ? `until ${shows.full(step.until)}` : null,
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
                {step.state === "skipped" || step.state === "ready" ? null : <StepValues step={step} name={part ? `steps.${part.name}` : "trigger"} agent={part?.does.kind === "agent"} />}
              </Stack>
            </>
          ) : null}
        </Drawer>
      </Aside>
      <Stack grow fill>
        <WorkflowBar workflow={info.workflow} active="runs">
          {large ? (
            said
          ) : (
            <Button size="sm" variant="ghost" onClick={() => void navigate(`${workflowPath(info.workflow)}/runs`)}>
              <ChevronLeft /> All runs
            </Button>
          )}
        </WorkflowBar>
        {info.about && info.state !== "done" ? (
          <Alert tone={failed ? "danger" : "info"} layout="banner" icon>
            {info.about}
          </Alert>
        ) : null}
        {large ? null : (
          <Stack gap="sm" inset="bar" divider="bottom">
            <Stack direction="row" gap="sm" align="center" wrap>
              {said}
            </Stack>
            <Tabs variant="segment" label="How to show it" value={shape} onValueChange={setShape} items={[{ value: "steps", label: "Steps" }, { value: "canvas", label: "Canvas" }]} />
          </Stack>
        )}
        <Stack direction="row" grow fill>
          {large ? (
            <SidePanel side="left" defaultWidth={300} aria-label="Runs and steps">
              <Stack inset="bar">
                <Tabs variant="segment" label="What to list" value={side} onValueChange={setSide} items={[{ value: "runs", label: "History" }, { value: "steps", label: "Steps" }]} />
              </Stack>
              <SidePanelContent>{side === "steps" ? list : <RunList workflow={info.workflow} open={info.id} />}</SidePanelContent>
            </SidePanel>
          ) : null}
          {large || shape === "canvas" ? (
            <FlowCanvas
              key={info.id}
              surface="flat"
              ref={canvas}
              label={`Run of ${name}`}
              readOnly
              nodes={nodes}
              lines={lines}
              selected={step ? [step.step] : []}
              onSelect={(ids) => {
                const one = ids.at(-1);
                if (!one) {
                  if (step) choose(undefined);
                } else if (one !== step?.step) choose((steps.find((s) => s.step === one && s.state === "failed") ?? steps.findLast((s) => s.step === one))?.id);
              }}
            />
          ) : (
            <Stack grow padding="md" scroll="y">
              {list}
            </Stack>
          )}
        </Stack>
      </Stack>
      {asking ? (
        <AskDialog title={asking === "all" ? "Run it again?" : "Go on from the failed step?"} submit={asking === "all" ? "Run again" : "Go on"} danger={false} areas={["runs"]} run={() => again(asking === "failed")} onClose={() => setAsking(undefined)}>
          {asking === "all" ? "Every step is done again with the same start, so what it did before happens a second time." : "Results of the steps that worked are taken over. The failed step and everything after it are done."}
        </AskDialog>
      ) : null}
    </>
  );
}
