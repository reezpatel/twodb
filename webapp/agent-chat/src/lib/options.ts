import type { OptionInfo } from "../api/worker.ts";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** What the thinking option is called where the model does as it likes. */
export const USUAL = "default";

/** The model and how much it thinks are chosen together, if the agent offers both in this way. The rest has a list each. */
export function choicesOf(options: readonly OptionInfo[]): { model?: OptionInfo; thinking?: OptionInfo; others: OptionInfo[] } {
  const all = options.filter((o) => o.choices.length > 1);
  const model = all.find((o) => o.category === "model");
  const thinking = model && all.find((o) => o.category === "thinking" && o.choices.some((c) => c.value === USUAL));
  return { model, thinking, others: all.filter((o) => o !== model && o !== thinking) };
}
/** By the first part of their names, such as `claude/opus`. */
export function groupsOf(model: OptionInfo, thinking?: OptionInfo) {
  const efforts = thinking?.choices.filter((c) => c.value !== USUAL).map((c) => c.name);
  const by = new Map<string, { id: string; label: string; efforts?: string[]; context?: string; thinks?: boolean }[]>();
  // An older worker tells no more than the names.
  for (const { value, name, context, thinks } of model.choices) {
    const [, group = model.name, label = name] = name.match(/^([^/]+)\/(.+)$/) ?? [];
    by.set(group, [...(by.get(group) ?? []), { id: value, label, efforts, ...(context && { context: compact.format(context) }), ...(thinks && { thinks }) }]);
  }
  return [...by].map(([label, models]) => ({ id: label, label, models }));
}
