import { Check } from "lucide-react";
import { cn } from "../../../lib/utils";
import { Button } from "../../design-elements/atoms/button/button";
import { Text } from "../../ui/text/text";

export interface OnboardingStep {
  id: string;
  title: string;
  description: string;
  status: "done" | "current" | "todo";
  action?: string;
}

export interface OnboardingStepsProps {
  steps: OnboardingStep[];
  onAction?: (id: string) => void;
}

/** First-run checklist: workbench, first account, first sync, SMS permission. */
export function OnboardingSteps({ steps, onAction }: OnboardingStepsProps) {
  return (
    <ol data-slot="onboarding-steps" className="flex flex-col gap-3 p-4">
      {steps.map((s, i) => (
        <li key={s.id} className={cn("flex items-start gap-3 rounded-[10px] border p-4", s.status === "current" ? "border-ink bg-paper" : "border-outline bg-stone/40")}>
          <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border text-xs font-semibold", s.status === "done" ? "border-success bg-success text-success-foreground" : "border-outline bg-paper")}>{s.status === "done" ? <Check className="size-4" /> : i + 1}</span>
          <span className="min-w-0 flex-1"><Text variant="body" weight="semibold">{s.title}</Text><Text variant="caption">{s.description}</Text>{s.status === "current" && s.action ? <Button size="sm" className="mt-3" onClick={() => onAction?.(s.id)}>{s.action}</Button> : null}</span>
        </li>
      ))}
    </ol>
  );
}
