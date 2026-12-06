import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Bot, Braces, Clock, GitBranch, Globe, Play, Radio, Unplug, Workflow } from "lucide-react";

const icons: Record<string, any> = { trigger: Play, script: Braces, agent: Bot, connector: Unplug, subworkflow: GitBranch, output: Workflow };

export const WorkflowNodeCard = memo(({ data, selected }: NodeProps) => {
  const d = data as any,
    Icon =
      d.type === "trigger"
        ? d.config?.kind === "cron"
          ? Clock
          : d.config?.kind === "webhook"
            ? Globe
            : d.config?.kind === "connector_event"
              ? Radio
              : Play
        : (icons[d.type] ?? Braces);
  return (
    <div className={`w-52 rounded-xl border bg-surface px-3 py-3 shadow-sm ${selected ? "border-accent ring-2 ring-accent/20" : "border-line"}`}>
      {d.type !== "trigger" && <Handle type="target" position={Position.Left} className="!size-2.5 !border-2 !border-surface !bg-ink-muted" />}
      <div className="flex items-center gap-2">
        <span className="grid size-8 place-items-center rounded-lg bg-stone text-ink-muted">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{d.name}</div>
          <div className="text-[11px] capitalize text-ink-muted">{d.type === "trigger" ? d.config?.kind?.replace("_", " ") : d.type}</div>
        </div>
      </div>
      {d.status && (
        <div
          className={`mt-2 rounded px-2 py-1 text-[11px] ${d.status === "succeeded" ? "bg-emerald-500/10 text-emerald-700" : d.status === "failed" ? "bg-destructive/10 text-destructive" : "bg-stone text-ink-muted"}`}
        >
          {d.status}
          {d.attempts ? ` · ${d.attempts} attempt${d.attempts === 1 ? "" : "s"}` : ""}
        </div>
      )}
      <Handle type="source" position={Position.Right} className="!size-2.5 !border-2 !border-surface !bg-ink-muted" />
    </div>
  );
});
