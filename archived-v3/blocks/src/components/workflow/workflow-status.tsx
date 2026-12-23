import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { Badge, type BadgeTone } from "../design-elements/atoms/badge/badge";

function toneFor(status: string): BadgeTone {
  if (status === "succeeded") return "success";
  if (status === "failed") return "danger";
  return "neutral";
}

/** Run status chip with an icon. */
function RunStatusBadge({ status }: { status: string }) {
  const Icon = status === "succeeded" ? CheckCircle2 : status === "failed" || status === "cancelled" ? XCircle : CircleDashed;
  return (
    <Badge tone={toneFor(status)} icon={<Icon />}>
      {status}
    </Badge>
  );
}

/** Draft / Active / Disabled chip for a workflow. */
function WorkflowStateBadge({ published, enabled }: { published: boolean; enabled: boolean }) {
  return <Badge tone={published ? (enabled ? "success" : "neutral") : "neutral"}>{published ? (enabled ? "Active" : "Disabled") : "Draft"}</Badge>;
}

export { RunStatusBadge, WorkflowStateBadge };
