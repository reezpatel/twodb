import { useEffect, useState } from "react";
import { Badge, Stack } from "@twodb/blocks/atoms";
import { BuildPipeline, type PipelineLog, type PipelineRun, type PipelineStage } from "@twodb/blocks/compound";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

const logs = (messages: string[], error = false): PipelineLog[] => messages.map((message, index) => ({ time: `09:12:${String(index * 2).padStart(2, "0")}`, message, level: error && index === messages.length - 1 ? "error" : "info" }));
const stage = (id: string, name: string, kind: PipelineStage["kind"], durationMs: number, messages: string[]): PipelineStage => ({ id, name, kind, durationMs, status: "passed", logs: logs(messages) });
const successful: PipelineStage[] = [
 stage("checkout", "Checkout", "checkout", 2200, ["Fetching main branch", "Resolved commit a1c8e42", "Workspace ready"]),
 stage("build", "Build", "build", 24300, ["Installing cached dependencies", "Compiling production bundle", "Checking types", "Build completed: 128 modules"]),
 stage("tests", "Tests", "test", 18700, ["Running unit suite", "Verifying keyboard navigation", "Checking mobile layouts", "48 tests passed"]),
 stage("deploy", "Deploy", "deploy", 8100, ["Uploading build artifacts", "Promoting preview to production", "Health checks passed", "Deployment ready"]),
];
const demoRuns: PipelineRun[] = [
 { id: "128", branch: "main", commit: "a1c8e42d90", startedAt: "2026-10-08T09:12:00Z", stages: successful },
 { id: "127", branch: "feat/search", commit: "f49b126e11", startedAt: "2026-10-08T08:48:00Z", stages: successful.map((item) => item.id === "tests" ? { ...item, status: "failed", durationMs: 6900, logs: logs(["Running unit suite", "47 tests passed, 1 failed", "Search input: expected focus after opening"], true) } : item.id === "deploy" ? { ...item, status: "skipped", durationMs: 0, logs: [] } : item) },
 { id: "126", branch: "preview", commit: "92d671fab3", startedAt: "2026-10-08T08:30:00Z", stages: successful.map((item) => item.id === "tests" ? { ...item, status: "running", durationMs: 4100, logs: logs(["Running unit suite", "Checking component interactions…"]) } : item.id === "deploy" ? { ...item, status: "queued", durationMs: 0, logs: [] } : item) },
];

export function BuildPipelineExample() {
 const [runs, setRuns] = useState(demoRuns);
 const [active, setActive] = useState("128");
 const [replaying, setReplaying] = useState<string | null>(null);
 const [selected, setSelected] = useState("Deploy");
 useEffect(() => {
  if (!replaying) return;
  const run = runs.find((item) => item.id === replaying);
  const snapshot = demoRuns.find((item) => item.id === replaying);
  if (!run || !snapshot) { setReplaying(null); return; }
  const index = run.stages.findIndex((item) => item.status === "running");
  if (index < 0) { setReplaying(null); return; }
  const timer = setTimeout(() => {
   const terminal = snapshot.stages[index]?.status !== "passed";
   setRuns((previous) => previous.map((item) => item.id !== replaying ? item : { ...item, stages: item.stages.map((current, position) => {
    if (position === index) return { ...snapshot.stages[index]! };
    if (terminal && position > index) return { ...snapshot.stages[position]! };
    if (position === index + 1) return { ...current, status: "running", logs: [{ time: "09:12:00", message: "Starting stage…" }] };
    return current;
   }) }));
   if (terminal || index === run.stages.length - 1) setReplaying(null);
  }, 850);
  return () => clearTimeout(timer);
 }, [runs, replaying]);
 const replay = (run: PipelineRun) => { setRuns((previous) => previous.map((item) => item.id !== run.id ? item : { ...item, stages: item.stages.map((current, index) => ({ ...current, status: index === 0 ? "running" : "queued", durationMs: 0, logs: index === 0 ? [{ time: "09:12:00", message: "Starting stage…" }] : [] })) })); setReplaying(run.id); };
 const cancel = (run: PipelineRun) => { if (replaying === run.id) setReplaying(null); setRuns((previous) => previous.map((item) => item.id !== run.id ? item : { ...item, stages: item.stages.map((current) => current.status === "running" ? { ...current, status: "canceled", logs: [...current.logs, { time: "09:12:00", message: "Canceled by user", level: "warning" }] } : current.status === "queued" ? { ...current, status: "skipped" } : current) })); };
 return <AtomShowcase category="compound" title="Build Pipeline" description="A responsive deployment history with isometric stages, inspectable logs, and caller-owned run actions.">
  <AtomSection id="build-pipeline-interactive" title="Runs and stages" description="Choose a run, switch between the diagram and list, select a stage, and filter or download its logs. Replay advances local fixture data; no remote jobs are started.">
   <div className="grid gap-5 px-4 py-5 xl:grid-cols-[minmax(0,48rem)_1fr] xl:items-start"><BuildPipeline runs={runs} selectedRunId={active} onRunChange={(run) => setActive(run.id)} onStageSelect={(stage) => setSelected(stage.name)} onRerun={replay} onCancel={cancel} busyRunId={replaying} rerunLabel="Replay" /><Stack gap="sm"><Badge tone="success" size="sm">Caller-owned state</Badge><p className="typ-body-muted">Run data, replay, and cancellation belong to the application. The component reports actions and renders their result.</p><p className="typ-caption-strong">Selected stage</p><p className="typ-body">{selected}</p></Stack></div>
  </AtomSection>
  <AtomSection id="build-pipeline-list" title="List view and empty history" description="List view offers the same stage inspection in a compact vertical form. An empty run collection remains a useful first-run state."><div className="grid gap-5 px-4 py-5 lg:grid-cols-2"><BuildPipeline runs={[demoRuns[1]!]} defaultView="list" /><BuildPipeline runs={[]} /></div></AtomSection>
  <AtomUsage label="BuildPipeline" code={`import { BuildPipeline } from "@twodb/blocks/compound";\n\n<BuildPipeline\n  runs={runs}\n  selectedRunId={activeRunId}\n  onRunChange={(run) => setActiveRunId(run.id)}\n  onStageSelect={(stage) => inspect(stage)}\n  onRerun={rerun}\n  onCancel={cancel}\n  busyRunId={busyId}\n/>`} />
 </AtomShowcase>;
}
