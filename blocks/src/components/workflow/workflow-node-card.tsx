import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Bot, Braces, Clock, GitBranch, Globe, Play, Radio, Unplug, Workflow } from "lucide-react";
import { cn } from "../../lib/utils";
import { Badge, type BadgeTone } from "../design-elements/atoms/badge/badge";

const ICONS: Record<string, typeof Play> = { trigger: Play, script: Braces, agent: Bot, connector: Unplug, subworkflow: GitBranch, output: Workflow };
const TRIGGER_ICONS: Record<string, typeof Play> = { cron: Clock, webhook: Globe, connector_event: Radio };

export interface WorkflowNodeData {
  name: string;
  type: string;
  config?: { kind?: string };
  status?: string;
  attempts?: number;
}

/** React Flow node renderer: icon, name, kind and optional run status. Register as `nodeTypes.workflow`. */
const WorkflowNodeCard = memo(({ data, selected }: NodeProps) => {
  const d = data as unknown as WorkflowNodeData;
  const Icon = d.type === "trigger" ? (TRIGGER_ICONS[d.config?.kind ?? ""] ?? Play) : (ICONS[d.type] ?? Braces);
  const tone: BadgeTone = d.status === "succeeded" ? "success" : d.status === "failed" ? "danger" : "neutral";
  return (
    <div
      data-slot="workflow-node-card"
      className={cn("w-52 rounded-xl border bg-paper px-3 py-3 shadow-sm", selected ? "border-ion-deep ring-2 ring-ion-deep/20" : "border-outline")}
    >
      {d.type !== "trigger" ? <Handle type="target" position={Position.Left} className="!size-2.5 !border-2 !border-paper !bg-ink-muted" /> : null}
      <div className="flex items-center gap-2">
        <span className="grid size-8 place-items-center rounded-lg bg-stone text-ink-muted">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-ink">{d.name}</div>
          <div className="text-[11px] capitalize text-ink-muted">{d.type === "trigger" ? d.config?.kind?.replace("_", " ") : d.type}</div>
        </div>
      </div>
      {d.status ? (
        <Badge tone={tone} className="mt-2">
          {d.status}
          {d.attempts ? ` · ${d.attempts} attempt${d.attempts === 1 ? "" : "s"}` : ""}
        </Badge>
      ) : null}
      <Handle type="source" position={Position.Right} className="!size-2.5 !border-2 !border-paper !bg-ink-muted" />
    </div>
  );
});
WorkflowNodeCard.displayName = "WorkflowNodeCard";

export { WorkflowNodeCard };
