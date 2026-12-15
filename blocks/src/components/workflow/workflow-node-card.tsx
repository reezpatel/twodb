import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Bot, Braces, Clock, GitBranch, Globe, Play, Radio, Unplug, Workflow } from "lucide-react";
import { cn } from "../../lib/utils";

const ICONS: Record<string, typeof Play> = { trigger: Play, script: Braces, agent: Bot, connector: Unplug, subworkflow: GitBranch, output: Workflow };
const TRIGGER_ICONS: Record<string, typeof Play> = { cron: Clock, webhook: Globe, connector_event: Radio };

export interface WorkflowNodeData {
  name: string;
  type: string;
  config?: { kind?: string };
  status?: string;
  attempts?: number;
}

const STATUS_DOT: Record<string, string> = {
  succeeded: "bg-success",
  failed: "bg-destructive",
  running: "animate-pulse bg-info",
  waiting: "animate-pulse bg-warning",
};

/** React Flow node renderer: a square tile with icon, name, kind and an optional run-status dot. Register as `nodeTypes.workflow`. */
const WorkflowNodeCard = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as WorkflowNodeData;
  const Icon = d.type === "trigger" ? (TRIGGER_ICONS[d.config?.kind ?? ""] ?? Play) : (ICONS[d.type] ?? Braces);
  const statusTitle = d.status ? `${d.status}${d.attempts ? ` · ${d.attempts} attempt${d.attempts === 1 ? "" : "s"}` : ""}` : undefined;
  return (
    <div
      data-slot="workflow-node-card"
      title={d.name}
      className={cn(
        "relative grid size-28 place-items-center rounded-xl border bg-paper p-2 shadow-sm",
        selected ? "border-ion-deep ring-2 ring-ion-deep/20" : "border-outline",
      )}
    >
      {d.type !== "trigger" ? <Handle type="target" position={Position.Left} className="!size-2.5 !border-2 !border-paper !bg-ink-muted" /> : null}
      <div className="flex w-full min-w-0 flex-col items-center gap-1.5 text-center">
        <span className="grid size-9 place-items-center rounded-lg bg-stone text-ink-muted">
          <Icon className="size-[18px]" strokeWidth={1.5} />
        </span>
        <div className="w-full truncate text-[12px] font-medium leading-4 text-ink">{d.name}</div>
        <div className="-mt-1 w-full truncate text-[10px] capitalize leading-3 text-ink-muted">
          {d.type === "trigger" ? d.config?.kind?.replace("_", " ") : d.type}
        </div>
      </div>
      {d.status ? <span role="img" aria-label={statusTitle} title={statusTitle} className={cn("absolute right-2 top-2 size-2 rounded-full", STATUS_DOT[d.status] ?? "bg-ink-muted/50")} /> : null}
      <Handle type="source" position={Position.Right} className="!size-2.5 !border-2 !border-paper !bg-ink-muted" />
    </div>
  );
});
WorkflowNodeCard.displayName = "WorkflowNodeCard";

export { WorkflowNodeCard };
