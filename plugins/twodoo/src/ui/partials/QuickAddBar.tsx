import { useMemo, useState } from "react";
import { QuickAddInput, type QuickAddChip } from "@twodb/blocks";
import { useTwoDoo } from "../lib/twoodoo-context";
import { parseQuickAdd, describeRecurrence, formatDue } from "../lib/quick-add";

const HELP = (
  <>
    <code>#tag</code> · <code>#list-name</code> routes · <code>@person</code> · <code>!</code>–<code>!!!!</code> priority · <code>today</code> <code>tomorrow</code>{" "}
    <code>fri</code> <code>next mon</code> <code>in 3 days</code> <code>5pm</code> <code>9-11</code> · <code>every mon</code> <code>daily</code> <code>every 2 weeks</code>
  </>
);

/**
 * Smart quick-add: TickTick-style syntax parsed live into chips.
 * #tag / #list  @assignee  !..!!!!  date+time phrases  every-day recurrence
 */
export function QuickAddBar(props: { defaultListId?: string | null }) {
  const app = useTwoDoo();
  const [raw, setRaw] = useState("");
  const [busy, setBusy] = useState(false);

  const lists = app.lists;
  const parsed = useMemo(
    () =>
      parseQuickAdd(
        raw,
        lists.map((l) => l.name),
      ),
    [raw, lists],
  );

  const targetListId = props.defaultListId && lists.some((l) => l.id === props.defaultListId) ? props.defaultListId : lists[0]?.id;
  const targetList = lists.find((l) => l.id === targetListId);

  const submit = async () => {
    if (!raw.trim() || !targetListId || busy) return;
    setBusy(true);
    try {
      await app.quickAdd(raw, targetListId);
      setRaw("");
    } finally {
      setBusy(false);
    }
  };

  const chips: QuickAddChip[] = [{ key: "title", text: parsed.title || "…", tone: "neutral" }];
  if (parsed.priority !== "none") chips.push({ key: "prio", text: `priority: ${parsed.priority}`, tone: "warning" });
  if (parsed.startAt) chips.push({ key: "due", text: formatDue(parsed.startAt, parsed.endAt, parsed.allDay) ?? "", tone: "info" });
  if (parsed.recurrenceRule) chips.push({ key: "rec", text: describeRecurrence(parsed.recurrenceRule) ?? "", tone: "info" });
  for (const t of parsed.tags) chips.push({ key: t, text: t.startsWith("@list:") ? `→ ${t.slice(6)}` : `#${t}`, tone: "success" });
  if (parsed.assignee) chips.push({ key: "assignee", text: `@${parsed.assignee}`, tone: "danger" });

  return (
    <QuickAddInput
      value={raw}
      onChange={setRaw}
      onSubmit={() => void submit()}
      busy={busy}
      placeholder={targetList ? `Add task to "${targetList.name}"…` : "Add task…"}
      chips={chips}
      help={HELP}
    />
  );
}
