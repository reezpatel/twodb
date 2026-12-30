import { messageOf } from "@twodb/app-kit";
import { Alert, Button, JsonView, Stack, Tabs, Text } from "@twodb/blocks";
import { useState } from "react";
import type { StepInfo, Which } from "../api/kinetic.ts";
import { bytes } from "../lib/words.ts";
import { AgentLogView } from "./AgentLogView.tsx";
import { useValue } from "./useRun.ts";

/** Larger ones are only loaded when somebody wants to see them. */
const LARGE = 300_000;
const NAMES: Record<Which, string> = { output: "Output", input: "Input", log: "What it did" };

/** What went into a step and what came out of it. */
export function StepValues({ step, name, agent = false, onPick }: { step: StepInfo; name: string; agent?: boolean; /** An expression was chosen in the output. */ onPick?: (path: string) => void }) {
  const kinds: Which[] = [...(agent ? (["log"] as const) : []), "output", ...(step.input_size ? (["input"] as const) : [])];
  const [chosen, setChosen] = useState<Which>();
  const which = chosen && kinds.includes(chosen) ? chosen : kinds[0]!;
  return (
    <Stack gap="md">
      <Tabs variant="underline" label="What to show" value={which} onValueChange={(k) => setChosen(k as Which)} items={kinds.map((k) => ({ value: k, label: NAMES[k] }))} />
      <One key={`${step.id} ${which}`} step={step} which={which} name={name} onPick={which === "output" ? onPick : undefined} />
    </Stack>
  );
}
function One({ step, which, name, onPick }: { step: StepInfo; which: Which; name: string; onPick?: (path: string) => void }) {
  const size = which === "input" ? step.input_size : which === "output" ? step.output_size : 0;
  const [wanted, setWanted] = useState(size < LARGE);
  const value = useValue(step, which, wanted);
  if (!wanted)
    return (
      <Button variant="secondary" size="sm" onClick={() => setWanted(true)}>
        Show {bytes(size)}
      </Button>
    );
  if (value.error)
    return (
      <Alert tone="danger" action={{ label: "Try again", onClick: () => void value.refetch() }}>
        {messageOf(value.error)}
      </Alert>
    );
  if (value.data === undefined) return <Text type="body-muted">Loading…</Text>;
  if (which === "log") return <AgentLogView entries={value.data} working={step.state === "running"} />;
  if (value.data === null) return <Text type="body-muted">Nothing</Text>;
  return <JsonView label={NAMES[which]} value={value.data} path={which === "output" ? name : ""} height="limited" search={size > 2000} onPick={onPick} />;
}
