import type { Answered, QuestionCard, QuestionField } from "../api/worker.ts";

/** What was filled in for one field. */
export interface Filled {
  chosen: string[];
  own: string;
  skipped: boolean;
}
export const NOTHING: Filled = { chosen: [], own: "", skipped: false };

export const isFilled = (f: Filled | undefined) => !!f && !f.skipped && (f.chosen.length > 0 || f.own.trim() !== "");
/** Why it cannot be sent as it is. */
export function problemOf(field: QuestionField, filled: Filled | undefined): string | undefined {
  if (!isFilled(filled)) return field.required && !filled?.skipped ? "This needs an answer." : undefined;
  if (field.kind === "number" && filled!.own.trim() !== "" && !Number.isFinite(Number(filled!.own))) return "This is not a number.";
  return undefined;
}
/** Choosing an option. If only one is possible, it replaces the others and what was written. */
export function choose(field: QuestionField, f: Filled, value: string): Filled {
  if (!field.multiple) return { chosen: f.chosen.includes(value) ? [] : [value], own: "", skipped: false };
  return { ...f, chosen: f.chosen.includes(value) ? f.chosen.filter((v) => v !== value) : [...f.chosen, value], skipped: false };
}
export const write = (field: QuestionField, f: Filled, own: string): Filled => ({ chosen: field.multiple || !own.trim() ? f.chosen : [], own, skipped: false });

/** Skipped fields are left out. */
export function answersOf(card: QuestionCard, filled: Record<string, Filled>): Answered[] {
  return card.fields.flatMap((f) => {
    const x = filled[f.id];
    return isFilled(x) ? [{ field: f.id, chosen: x!.chosen, own: x!.own.trim() }] : [];
  });
}
/** An answer as text, for reading it later. */
export function answerText(field: QuestionField, answers: readonly Answered[]): string | undefined {
  const a = answers.find((a) => a.field === field.id);
  const all = a ? [...a.chosen.map((v) => field.options.find((o) => o.value === v)?.name ?? v), a.own].filter(Boolean) : [];
  return all.length ? all.join(", ") : undefined;
}
