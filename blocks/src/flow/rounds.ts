import type { ReactNode } from "react";
import type { StepCardState, StepProblem } from "./types.ts";

/** A step, or in a run a step in one round. */
export interface StepListItem {
  id: string;
  /** The step. The same in all rounds; without it, `id`. */
  step?: string;
  name: string;
  subtitle?: string;
  icon?: ReactNode;
  state?: StepCardState;
  /** The step of the loop that it is in. */
  inside?: string;
  /** Of the loops around it, such as `3` or `3.0`. Without it, this is not a run. */
  round?: string;
  /** Of a loop: how many there are. */
  rounds?: number;
  /** In milliseconds. */
  started?: number | null;
  ended?: number | null;
  error?: string | null;
  /** Such as what it waits for. */
  about?: string | null;
  problem?: StepProblem;
  pinned?: boolean;
}
export type StepBranch<T extends StepListItem = StepListItem> =
  | { kind: "step"; id: string; item: T; below: StepBranch<T>[] }
  | { kind: "round"; id: string; round: number; state: StepCardState; started?: number; ended?: number; below: StepBranch<T>[] };

const WORST: StepCardState[] = ["failed", "running", "waiting", "stopped", "ready", "done", "skipped", "none"];
/** How several are doing together. */
export function together(states: readonly StepCardState[]): StepCardState {
  return WORST.find((s) => states.includes(s)) ?? "none";
}

/** Steps with what is in them below, and rounds between a loop and its steps. */
export function groupRounds<T extends StepListItem>(items: readonly T[]): StepBranch<T>[] {
  const steps = new Set(items.map((i) => i.step ?? i.id));
  const inLoop = new Map<string, T[]>();
  const top: T[] = [];
  for (const i of items) {
    if (!i.inside || !steps.has(i.inside) || i.inside === (i.step ?? i.id)) top.push(i);
    else inLoop.set(i.inside, [...(inLoop.get(i.inside) ?? []), i]);
  }
  const done = new Set<T>();
  const branch = (item: T): StepBranch<T> => {
    done.add(item);
    const kids = (inLoop.get(item.step ?? item.id) ?? []).filter((k) => !done.has(k));
    const flat = kids.filter((k) => !k.round);
    const before = item.round ? `${item.round}.` : "";
    const rounds = new Map<number, T[]>();
    for (const k of kids) {
      const rest = k.round?.startsWith(before) ? k.round.slice(before.length) : "";
      if (/^\d+$/.test(rest)) rounds.set(Number(rest), [...(rounds.get(Number(rest)) ?? []), k]);
    }
    const below = [...rounds].sort((a, b) => a[0] - b[0]).map(([round, all]): StepBranch<T> => {
      const times = (k: "started" | "ended") => all.flatMap((i) => i[k] ?? []);
      const state = together(all.map((i) => i.state ?? "none"));
      const over = !["running", "waiting", "ready"].includes(state);
      return {
        kind: "round", id: `${item.id} round ${round}`, round, state,
        started: times("started").length ? Math.min(...times("started")) : undefined,
        ended: over && times("ended").length ? Math.max(...times("ended")) : undefined,
        below: all.map(branch),
      };
    });
    return { kind: "step", id: item.id, item, below: [...flat.map(branch), ...below] };
  };
  const out = top.map(branch);
  // Nothing gets lost, whatever the data says.
  for (const i of items) if (!done.has(i)) out.push(branch(i));
  return out;
}

/** The ids of all that have to be open so that this one is seen. */
export function pathTo(all: readonly StepBranch[], id: string): string[] | undefined {
  for (const b of all) {
    if (b.id === id) return [];
    const p = pathTo(b.below, id);
    if (p) return [b.id, ...p];
  }
  return undefined;
}

/** `340 ms`, `1.2 s`, `2 m 05 s`, `1 h 03 m`, `2 d 4 h`. */
export function duration(ms: number): string {
  if (ms < 0) ms = 0;
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  if (s < 3600) return `${Math.floor(s / 60)} m ${two(s % 60)} s`;
  const m = Math.floor(s / 60);
  return m < 1440 ? `${Math.floor(m / 60)} h ${two(m % 60)} m` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}
