import * as React from "react";
import { Check, ChevronDown, Circle, Clock3, Download, FlaskConical, GitBranch, GitCommitHorizontal, LoaderCircle, Package, Play, Rocket, Square, X } from "lucide-react";
import { Badge } from "../src/badge";
import { Button } from "../src/button";
import { IconButton } from "../src/icon-button";
import { EmptyState } from "../src/empty-state";
import { Select } from "../src/select";
import { ToggleGroup } from "../src/primitives";
import { cn } from "../src/utils";
import { pipelineDuration, pipelinePoints, pipelineRunStatus, pipelineStations, type PipelineLog, type PipelineStage, type StageStatus } from "../src/pipeline";
export type { PipelineLog, PipelineStage, StageStatus } from "../src/pipeline";

export interface PipelineRun { id: string; branch: string; commit: string; startedAt: string; stages: PipelineStage[] }
export interface BuildPipelineProps extends Omit<React.ComponentProps<"section">, "title"> {
  runs: PipelineRun[];
  title?: string;
  selectedRunId?: string;
  onRunChange?: (run: PipelineRun) => void;
  onStageSelect?: (stage: PipelineStage, run: PipelineRun) => void;
  onRerun?: (run: PipelineRun) => void;
  onCancel?: (run: PipelineRun) => void;
  busyRunId?: string | null;
  rerunLabel?: string;
  defaultView?: "pipeline" | "list";
}
const labels: Record<StageStatus, string> = { queued: "Queued", running: "Running", passed: "Passed", failed: "Failed", skipped: "Skipped", canceled: "Canceled" };
const statusType: Record<StageStatus, string> = { queued: "typ-caption", running: "typ-info", passed: "typ-success", failed: "typ-danger", skipped: "typ-caption", canceled: "typ-danger" };
const stageIcon = (kind?: PipelineStage["kind"]) => kind === "checkout" ? GitCommitHorizontal : kind === "test" ? FlaskConical : kind === "deploy" ? Rocket : Package;
const statusIcon = (status: StageStatus) => status === "passed" ? Check : status === "failed" || status === "canceled" ? X : status === "running" ? LoaderCircle : Circle;

/** Build history with a responsive isometric pipeline, stage logs, and caller-owned actions. */
export function BuildPipeline({ runs, title = "Build Pipeline", selectedRunId, onRunChange, onStageSelect, onRerun, onCancel, busyRunId, rerunLabel = "Run again", defaultView = "pipeline", className, ...props }: BuildPipelineProps) {
  const [localRun, setLocalRun] = React.useState(runs[0]?.id);
  const [selectedStage, setSelectedStage] = React.useState<string | null>(null);
  const [view, setView] = React.useState(defaultView);
  const [width, setWidth] = React.useState(640);
  const [filter, setFilter] = React.useState("all");
  const plot = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const run = runs.find((item) => item.id === (selectedRunId ?? localRun)) ?? runs[0];
  const stages = run?.stages ?? [];
  const selected = stages.find((stage) => stage.id === selectedStage) ?? stages.find((stage) => stage.status === "failed" || stage.status === "running") ?? stages.at(-1);
  const status = pipelineRunStatus(stages);
  const elapsed = stages.reduce((sum, stage) => sum + Math.max(0, stage.durationMs ?? 0), 0);
  const passed = stages.filter((stage) => stage.status === "passed").length;
  const scene = React.useMemo(() => pipelineStations(stages.length, width), [stages.length, width]);
  const logs = selected?.logs.filter((log) => filter === "all" || log.level === "error" || log.level === "warning") ?? [];
  React.useEffect(() => {
    const element = plot.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(240, element.getBoundingClientRect().width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [view, run?.id, stages.length]);
  const chooseStage = (stage: PipelineStage) => { setSelectedStage(stage.id); setFilter("all"); if (run) onStageSelect?.(stage, run); };
  const changeRun = (runId: string) => { const next = runs.find((item) => item.id === runId); if (!next) return; setLocalRun(runId); setSelectedStage(null); setFilter("all"); onRunChange?.(next); };
  const exportLog = () => {
    if (!run || !selected) return;
    const blob = new Blob([selected.logs.map((log) => `[${log.time}] ${(log.level ?? "info").toUpperCase()} ${log.message}`).join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${run.id}-${selected.id}.log`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const started = run && !Number.isNaN(new Date(run.startedAt).getTime()) ? `${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(run.startedAt))} UTC` : "at an unspecified time";
  return <section data-slot="build-pipeline" aria-label={title} className={cn("w-full max-w-3xl overflow-hidden rounded-[10px] border border-outline bg-card", className)} {...props}>
    <header className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
      <div className="flex min-w-0 items-center gap-3"><span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-md border border-outline bg-elevation-3"><GitBranch className="size-4" /></span><div><h3 className="typ-heading-5">{title}</h3><p className="typ-caption">From commit to deployment.</p></div></div>
      <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2"><Select aria-label="Choose pipeline run" size="sm" span="auto" className="max-w-52" value={run?.id ?? ""} disabled={!runs.length} options={runs.length ? runs.map((item) => ({ value: item.id, label: `#${item.id} · ${item.branch}` })) : [{ value: "", label: "No runs" }]} onValueChange={changeRun} /><ToggleGroup label="Pipeline view" value={[view]} onValueChange={(next) => { if (next[0] === "pipeline" || next[0] === "list") setView(next[0]); }} options={[{ value: "pipeline", label: "3D" }, { value: "list", label: "List" }]} /></div>
    </header>
    {!run ? <EmptyState icon={<GitBranch />} title="No runs yet" description="Build stages appear here when the app supplies a run." /> : <>
      <div className="grid grid-cols-3 gap-3 px-4 py-4 sm:px-5">
        <div><p className="typ-caption">Run status</p><p data-status={status} aria-live="polite" className={cn("typ-heading-3 mt-1", statusType[status])}>{labels[status]}</p><p className="typ-hint">#{run.id}</p></div>
        <div className="border-l border-outline pl-3 sm:pl-5"><p className="typ-caption">Total duration</p><p className="typ-heading-3 mt-1 tabular-nums">{pipelineDuration(elapsed)}</p><p className="typ-hint">sum of stage durations</p></div>
        <div className="border-l border-outline pl-3 sm:pl-5"><p className="typ-caption">Stages passed</p><p className="typ-heading-3 mt-1 tabular-nums">{passed}<span className="typ-base-muted"> / {stages.length}</span></p><p className="typ-hint">in this pipeline</p></div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-outline px-4 py-3 sm:px-5"><span className="typ-caption flex min-w-0 flex-wrap items-center gap-2"><GitBranch aria-hidden className="size-3.5" />{run.branch}<code className="typ-code">{run.commit.slice(0, 7)}</code></span><div className="flex flex-wrap gap-2">{status === "running" && onCancel ? <Button size="sm" variant="outline" onClick={() => onCancel(run)}><Square />Cancel</Button> : null}{onRerun ? <Button size="sm" variant="outline" disabled={Boolean(busyRunId)} onClick={() => onRerun(run)}><Play />{busyRunId === run.id ? "Replaying…" : rerunLabel}</Button> : null}</div></div>
      {!stages.length ? <EmptyState title="No stages supplied" description="This run has not received any stage records." /> : view === "pipeline" ? <div ref={plot} className="relative px-2" style={{ height: scene.height }}>
        <svg className="block size-full" viewBox={`0 0 ${width} ${scene.height}`} role="img" aria-labelledby={`${id}-title ${id}-desc`}><title id={`${id}-title`}>Build stages in execution order</title><desc id={`${id}-desc`}>{stages.map((stage) => `${stage.name}: ${labels[stage.status]}`).join(". ")}. Use the labelled station buttons to inspect logs.</desc><defs><marker id={`${id}-arrow`} markerWidth={5} markerHeight={5} refX={4} refY={2.5} orient="auto"><path d="M0,0 L5,2.5 L0,5 Z" className="fill-outline" /></marker></defs>
          {scene.nodes.slice(0, -1).map((node, index) => { const next = scene.nodes[index + 1]!; const direction = next.x > node.x ? 1 : -1; const path = next.y === node.y ? `M${node.x + direction * 34},${node.y - 28} L${next.x - direction * 35},${next.y - 28}` : `M${node.x + (node.x > width / 2 ? 34 : -34)},${node.y - 28} H${node.x + (node.x > width / 2 ? 53 : -53)} V${next.y - 28} H${next.x + (node.x > width / 2 ? 35 : -35)}`; return <path key={index} d={path} fill="none" className="stroke-outline" strokeWidth={1.2} strokeDasharray={stages[index]?.status === "passed" ? undefined : "3 4"} markerEnd={`url(#${id}-arrow)`} />; })}
          {scene.nodes.map((node, index) => <g key={stages[index]?.id} data-pipeline-station={stages[index]?.id} data-status={stages[index]?.status} className="pipeline-station motion-reduce:transition-none" style={{ transform: selected?.id === stages[index]?.id ? "translateY(-5px)" : "none" }}><polygon points={pipelinePoints(node.base.map(([x, y]) => [x!, y! + 5]))} className="fill-elevation-3" /><polygon className="pipeline-left" points={pipelinePoints([node.roof[3]!, node.roof[2]!, node.base[2]!, node.base[3]!])} /><polygon className="pipeline-right" points={pipelinePoints([node.roof[1]!, node.roof[2]!, node.base[2]!, node.base[1]!])} /><polygon className="pipeline-roof" points={pipelinePoints(node.roof)} /></g>)}
        </svg>
        {scene.nodes.map((node, index) => { const stage = stages[index]!; const Icon = stageIcon(stage.kind); const StatusIcon = statusIcon(stage.status); return <button type="button" key={stage.id} data-stage={stage.id} data-status={stage.status} aria-pressed={selected?.id === stage.id} aria-label={`${stage.name}, ${labels[stage.status]}, ${pipelineDuration(stage.durationMs ?? 0)}. Inspect logs.`} className="group absolute flex w-28 -translate-x-1/2 flex-col items-center rounded-md text-center outline-none focus-visible:outline-2 focus-visible:outline-ion-deep" style={{ left: `${node.x / width * 100}%`, top: node.y - 46 }} onClick={() => chooseStage(stage)}><span className="typ-body flex h-10 items-center justify-center transition-transform group-hover:-translate-y-0.5 motion-reduce:transition-none"><Icon aria-hidden /></span><strong className="typ-body-bold mt-4 max-w-26 break-words">{stage.name}</strong><span className={cn("typ-caption flex flex-wrap items-center justify-center gap-1", statusType[stage.status])}><StatusIcon aria-hidden className={cn("size-3", stage.status === "running" && "animate-spin motion-reduce:animate-none")} />{labels[stage.status]}<span className="typ-caption tabular-nums">{stage.durationMs ? pipelineDuration(stage.durationMs) : ""}</span></span></button>; })}
      </div> : <div className="px-3 pb-3 sm:px-5">{stages.map((stage) => { const Icon = stageIcon(stage.kind); const StatusIcon = statusIcon(stage.status); return <button type="button" key={stage.id} data-stage={stage.id} data-status={stage.status} aria-pressed={selected?.id === stage.id} onClick={() => chooseStage(stage)} className={cn("flex min-h-14 w-full min-w-0 items-center gap-3 rounded-md border-b border-outline px-2 py-2 text-left outline-none transition-colors last:border-b-0 hover:bg-elevation-3 focus-visible:outline-2 focus-visible:outline-ion-deep motion-reduce:transition-none", selected?.id === stage.id && "bg-elevation-3")}><Icon aria-hidden className="size-4 shrink-0" /><span className="min-w-0 flex-1"><strong className="typ-body-bold block break-words">{stage.name}</strong><span className="typ-caption block">{stage.logs.length} log entries</span></span><span className={cn("flex items-center gap-1 whitespace-nowrap", statusType[stage.status])}><StatusIcon aria-hidden className={cn("size-3", stage.status === "running" && "animate-spin motion-reduce:animate-none")} />{labels[stage.status]}</span><span className="typ-caption min-w-8 text-right tabular-nums">{pipelineDuration(stage.durationMs ?? 0)}</span></button>; })}</div>}
      {selected ? <div className="mx-4 mb-4 overflow-hidden rounded-md border border-outline bg-elevation-2 sm:mx-5"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline px-3 py-2"><div className="flex min-w-0 items-center gap-2"><strong className="typ-body-bold break-words">{selected.name}</strong><Badge size="sm" tone={selected.status === "passed" ? "success" : selected.status === "failed" || selected.status === "canceled" ? "danger" : selected.status === "running" ? "info" : "neutral"}>{labels[selected.status]}</Badge></div><div className="flex items-center gap-2"><Select aria-label="Filter stage logs" size="sm" span="auto" value={filter} options={[{ value: "all", label: "All logs" }, { value: "issues", label: "Warnings & errors" }]} onValueChange={setFilter} /><IconButton label="Download selected stage log" size="sm" variant="outline" disabled={!selected.logs.length} onClick={exportLog}><Download /></IconButton></div></div>
        <div aria-label={`${selected.name} logs`} className="p-3">{logs.length ? logs.slice(-4).map((log, index) => <LogLine key={`${log.time}-${index}`} log={log} />) : <p className="typ-caption">{filter === "issues" ? "No warnings or errors in this stage." : selected.status === "queued" ? "Waiting for the previous stage." : "No log entries yet."}</p>}</div>
        {logs.length > 4 ? <details className="px-3 pb-3" key={`${run.id}-${selected.id}-${filter}`}><summary className="typ-caption flex min-h-8 cursor-pointer items-center justify-between gap-2 outline-none focus-visible:outline-2 focus-visible:outline-ion-deep">Earlier log entries ({logs.length - 4})<ChevronDown aria-hidden className="size-3" /></summary>{logs.slice(0, -4).map((log, index) => <LogLine key={index} log={log} />)}</details> : null}
      </div> : null}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-outline px-4 py-3 sm:px-5"><span className="typ-caption flex items-center gap-1.5"><Clock3 aria-hidden className="size-3.5" />Started {started}</span><span className="typ-caption">{stages.length} stages</span></footer>
    </>}
  </section>;
}
function LogLine({ log }: { log: PipelineLog }) {
  return <div className="flex flex-wrap gap-x-3 gap-y-0 py-0.5"><time className="typ-code typ-caption tabular-nums">{log.time}</time><code className={cn("typ-code min-w-0 flex-1 break-words whitespace-pre-wrap", log.level === "error" && "typ-danger-body", log.level === "warning" && "typ-warning-body")}>{log.message}</code></div>;
}
