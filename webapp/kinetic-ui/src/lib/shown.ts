// A run on the canvas.
import type { Graph, Line, StepInfo, StepState } from "../api/kinetic.ts";

const WORST: StepState[] = ["failed", "running", "waiting", "stopped", "ready", "done", "skipped"];
/** How each step is doing, over all rounds. */
export function statesOf(steps: readonly StepInfo[]): Map<string, { state: StepState; rounds?: number }> {
  const out = new Map<string, { state: StepState; rounds?: number }>();
  const all = new Map<string, StepInfo[]>();
  for (const s of steps) all.set(s.step, [...(all.get(s.step) ?? []), s]);
  for (const [id, some] of all) {
    const rounds = some.reduce((n, s) => n + (s.rounds ?? 0), 0);
    out.set(id, { state: WORST.find((w) => some.some((s) => s.state === w))!, rounds: rounds || (some.length > 1 ? some.length : undefined) });
  }
  return out;
}
export function stateOfLine(l: Line, steps: readonly StepInfo[]): "idle" | "taken" | "skipped" {
  const from = steps.filter((s) => s.step === l.from);
  if (from.some((s) => (s.state === "done" || s.state === "failed") && (s.way ?? null) === (l.way ?? null) && (s.state === "done" || l.way === "failed"))) return "taken";
  return from.length && from.every((s) => s.state === "done" || s.state === "failed" || s.state === "skipped" || s.state === "stopped") ? "skipped" : "idle";
}

/** Every text of a step with `{{ .. }}`, under the name that the server uses for its field. */
export function expressionsOf(does: Graph["steps"][number]["does"]): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  const CONDITIONS = /^(test|cases\.\d+)$/;
  const walk = (v: unknown, at: string) => {
    if (typeof v === "string") {
      const field = at.replace(/^until\./, "").replace(/^(cases\.\d+)\.test$/, "$1");
      if (CONDITIONS.test(field) ? v.trim() : v.includes("{{")) out.push({ field, text: v.includes("{{") ? v : `{{ ${v} }}` });
    } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, at ? `${at}.${k}` : k);
  };
  const { kind: _, ...rest } = does as Record<string, unknown>;
  for (const [k, v] of Object.entries(rest)) if (!["code", "command", "answer", "model", "machine", "credential", "secrets"].includes(k)) walk(v, k);
  // It asks for something that has not happened yet.
  return out.filter((e) => e.field !== "when");
}
