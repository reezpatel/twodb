import { ChevronLeft, History, RotateCcw, SearchX, Square, X } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Button, Drawer, duration, EmptyState, FlowCanvas, IconButton, OpenRow, OpenRows, Select, SidePanel, SidePanelContent, SidePanelHeader, Skeleton, Stack, StepList, Tabs, Text, useLargeViewport, type FlowCanvasHandle } from "../../src";
import { open } from "../particle";
import { useToast } from "../parts/toasts";
import { didOf, graphOf, runs, workflows } from "./mock";
import { pathOf, root, runPath, Shell, wayTo, WorkflowBar } from "./Shell";
import { itemsOf, linesOf, nodesOf, RunChip, runStates } from "./show";
import type { Run, ScreenProps } from "./types";
import { Values } from "./Values";
import { WorkflowMenu } from "./WorkflowsPage";

const WORDS = { ready: "Not started", running: "Running", waiting: "Waiting", done: "Done", failed: "Failed", skipped: "Left out", stopped: "Stopped" };


/** The runs of one workflow. */
function RunList({ all, open: shown }: { all: Run[]; open?: string }) {
  const [only, setOnly] = useState("all");
  const found = all.filter((r) => only === "all" || r.state === only);
  return (
    <Stack gap="sm">
      <Select aria-label="State" value={only} onValueChange={setOnly} options={[{ value: "all", label: "Any state" }, ...runStates]} />
      {found.length ? (
        <OpenRows label="Runs of this workflow">
          {found.map((r) => (
            <OpenRow key={r.id} title={r.when} description={[r.by, r.took ? duration(r.took) : null].filter(Boolean).join(" · ")} active={r.id === shown} actions={<RunChip state={r.state} />} onOpen={() => open(runPath(r.id))} />
          ))}
        </OpenRows>
      ) : (
        <EmptyState size="sm" icon={<History />} title="No run in this state" />
      )}
    </Stack>
  );
}

/**
 * What a workflow did: its runs, and one of them on the canvas of its own version with what each step did.
 * Without `run` it is the last one, but a phone then shows only the list. `item` is the step that is shown.
 */
export function RunScreen({ workflow: id, run: wanted, state, tab, item, go, children }: ScreenProps & { workflow: string; run?: string; children: ReactNode }) {
  const large = useLargeViewport();
  const toast = useToast();
  const canvas = useRef<FlowCanvasHandle>(null);
  const w = workflows.find((x) => x.id === id);
  const all = state === "no-runs" ? [] : runs.filter((r) => r.workflow === id);
  const run = wanted ? all.find((r) => r.id === wanted) : large ? all[0] : undefined;
  // Once for each, so that the times stay the same.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- its id is enough
  const did = useMemo(() => (run ? didOf(run) : []), [run?.id]);
  const shell = { active: w ? pathOf(w.project) : `${root}/runs`, go };
  const way = w ? [...wayTo(w.project, w.folder), { label: w.name }] : [];
  if (!w || state === "missing" || (wanted && !run))
    return (
      <Shell {...shell} way={w ? way : [{ label: "Not found" }]}>
        <Stack grow fill>
          {w ? <WorkflowBar workflow={id} active="runs" /> : null}
          <EmptyState size="fill" icon={<SearchX />} title="This run does not exist" description="Runs are deleted after some time, which each workflow decides for itself." action={<Button onClick={() => open(w ? `${root}/w/${id}/runs` : `${root}/runs`)}>All runs</Button>} />
        </Stack>
      </Shell>
    );
  const menu = <WorkflowMenu name={w.name} editor large={!large} go={go} />;
  if (state === "loading")
    return (
      <Shell {...shell} way={way} actions={menu}>
        <Stack grow fill>
          <WorkflowBar workflow={id} active="runs" />
          <Stack grow padding="md" role="status" aria-label="Loading">
            <Skeleton className="h-full" />
          </Stack>
        </Stack>
      </Shell>
    );
  if (!run)
    return (
      <Shell {...shell} way={way} actions={menu}>
        <Stack grow fill>
          <WorkflowBar workflow={id} active="runs" />
          {all.length ? (
            <Stack grow padding="md" scroll="y">
              <RunList all={all} />
            </Stack>
          ) : (
            <EmptyState size="fill" icon={<History />} title="It has not run yet" description={w.is === "on" ? "It waits for its trigger, or for somebody who presses Run." : "Run the draft to try it, or publish it so that it runs by itself."} action={<Button onClick={() => open(`${root}/w/${id}`)}>To the editor</Button>} />
          )}
        </Stack>
        {children}
      </Shell>
    );

  const graph = graphOf(id);
  const items = itemsOf(graph, did);
  // What went wrong is what people look for. In a small window it would cover the rest.
  const chosen = did.find((d) => d.id === (item ?? (large && run.state === "failed" ? (did.findLast((d) => d.state === "failed" && d.step !== "give_up")?.id ?? null) : null)));
  const choose = (step: string | null) => go({ item: step ?? "none" });
  const step = graph.steps.find((s) => s.id === chosen?.step);
  const over = run.state === "done" || run.state === "failed" || run.state === "stopped";
  const about = [run.by, run.version ? `version ${run.version}` : "draft", w.runsAs ? `with ${w.runsAs}’s access` : null, run.when, run.took ? duration(run.took) : null].filter(Boolean).join(" · ");
  const list = <StepList key={run.id} label="Steps of this run" items={items} selected={chosen?.id} onSelect={(s) => (choose(s), canvas.current?.show(did.find((d) => d.id === s)!.step))} emptyText="Nothing has begun yet" />;

  const actions = (
    <Stack direction="row" gap="xs" align="center">
      {over ? (
        <>
          {run.state === "failed" ? (
            <Button size="sm" variant="secondary" onClick={() => go({ dialog: "go-on" })}>
              <RotateCcw /> {large ? "Go on from the failed step" : "Go on"}
            </Button>
          ) : null}
          {large || run.state !== "failed" ? (
            <Button size="sm" variant="secondary" onClick={() => go({ dialog: "again" })}>
              Run again
            </Button>
          ) : null}
        </>
      ) : (
        <Button size="sm" variant="outlineDanger" onClick={() => toast("This is a mock, nothing was stopped.")}>
          <Square /> Stop
        </Button>
      )}
      {menu}
    </Stack>
  );
  const aside = (
    <Drawer variant="flush" mode={large ? "push" : "overlay"} mobileSheet={false} resizable size={400} maxSize={860} resizeLabel="Resize the result" title="What this step did" open={!!chosen} onOpenChange={(yes) => yes || choose(null)}>
      {chosen ? (
        <>
          <SidePanelHeader>
            <Text as="h2" type="heading-5" truncate>
              {items.find((i) => i.id === chosen.id)?.name}
              {chosen.round ? `, round ${Number(chosen.round) + 1}` : ""}
            </Text>
            <IconButton size={large ? "sm" : "lg"} label="Close" onClick={() => choose(null)}>
              <X />
            </IconButton>
          </SidePanelHeader>
          <Stack key={`${run.id} ${chosen.id}`} gap="md" padding="md" scroll="y" grow>
            <Text type="caption">{[WORDS[chosen.state], chosen.started && chosen.ended ? duration(chosen.ended - chosen.started) : null, chosen.tries ? `${chosen.tries} tries` : null, chosen.way ? `went the way “${chosen.way}”` : null].filter(Boolean).join(" · ")}</Text>
            {chosen.error ? <Alert tone="danger">{chosen.error}</Alert> : null}
            {chosen.about ? <Text>{chosen.about}</Text> : null}
            {step?.does.kind === "approval" && chosen.state === "waiting" ? (
              <Button size="sm" onClick={() => open(`${root}/approvals`)}>
                Answer it
              </Button>
            ) : null}
            {chosen.state === "skipped" || chosen.state === "ready" ? null : <Values did={chosen} path={step ? `steps.${step.name}` : "trigger"} agent={step?.does.kind === "agent"} />}
          </Stack>
        </>
      ) : null}
    </Drawer>
  );
  const said = (
    <>
      <RunChip state={run.state} />
      <Text as="span" type="caption" truncate={large}>
        {about}
      </Text>
    </>
  );

  return (
    <Shell {...shell} way={way} actions={actions} aside={aside}>
      <Stack grow fill>
        <WorkflowBar workflow={id} active="runs">
          {large ? (
            said
          ) : (
            <Button size="sm" variant="ghost" onClick={() => open(`${root}/w/${id}/runs`)}>
              <ChevronLeft /> All runs
            </Button>
          )}
        </WorkflowBar>
        {run.about && run.state !== "done" ? (
          <Alert tone={run.state === "failed" ? "danger" : "info"} layout="banner" icon>
            {run.about}
          </Alert>
        ) : null}
        {large ? null : (
          <Stack gap="sm" inset="bar" divider="bottom">
            <Stack direction="row" gap="sm" align="center" wrap>
              {said}
            </Stack>
            <Tabs variant="segment" label="How to show it" value={tab ?? "steps"} onValueChange={(t) => go({ tab: t })} items={[{ value: "steps", label: "Steps" }, { value: "canvas", label: "Canvas" }]} />
          </Stack>
        )}
        <Stack direction="row" grow fill>
          {large ? (
            <SidePanel side="left" defaultWidth={300} aria-label="Runs and steps">
              <Stack inset="bar">
                <Tabs variant="segment" label="What to list" value={tab === "steps" ? "steps" : "runs"} onValueChange={(t) => go({ tab: t === "steps" ? t : null })} items={[{ value: "runs", label: "History" }, { value: "steps", label: "Steps" }]} />
              </Stack>
              <SidePanelContent>{tab === "steps" ? list : <RunList all={all} open={run.id} />}</SidePanelContent>
            </SidePanel>
          ) : null}
          {large || tab === "canvas" ? (
            <FlowCanvas
              surface="flat"
              ref={canvas}
              label={`Run of ${w.name}`}
              readOnly
              nodes={nodesOf(graph, { did })}
              lines={linesOf(graph, did)}
              selected={chosen ? [chosen.step] : []}
              onSelect={(ids) => {
                const one = ids.at(-1);
                if (!one) {
                  if (chosen) choose(null);
                } else if (one !== chosen?.step) choose((did.find((d) => d.step === one && d.state === "failed") ?? did.findLast((d) => d.step === one))?.id ?? null);
              }}
            />
          ) : (
            <Stack grow padding="md" scroll="y">
              {list}
            </Stack>
          )}
        </Stack>
      </Stack>
      {children}
    </Shell>
  );
}
