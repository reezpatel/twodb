import { FindDialog } from "@twodb/blocks";
import { useMemo, useState } from "react";
import type { CatalogInfo, Does, On } from "../api/kinetic.ts";
import type { Kind } from "../lib/graph.ts";
import { KINDS, PLUGINS, TRIGGERS } from "./looks.tsx";

/** Which step comes next. Actions of TwoDB are in the same list. */
export function StepPicker({ catalog, onPick, onClose }: { catalog: CatalogInfo; onPick: (does: Does, name: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const all = useMemo(
    () => [
      ...catalog.actions.filter((a) => a.enabled).map((a) => ({ id: a.name, label: a.title, about: a.about, icon: PLUGINS[a.plugin]?.icon ?? KINDS.action.icon, group: PLUGINS[a.plugin]?.label ?? a.plugin })),
      ...(Object.entries(KINDS) as [Kind, (typeof KINDS)[Kind]][]).filter(([k]) => k !== "action").map(([id, k]) => ({ id: id as string, label: k.label, about: k.about, icon: k.icon, group: k.group })),
    ],
    [catalog],
  );
  const words = text.trim().toLowerCase().split(/\s+/);
  const shown = all.filter((o) => words.every((w) => `${o.label} ${o.about} ${o.group}`.toLowerCase().includes(w)));
  // Without a search, what holds a workflow together comes first.
  const options = text.trim() ? shown : [...shown.filter((o) => o.id in KINDS), ...shown.filter((o) => !(o.id in KINDS))];
  return (
    <FindDialog
      title="Add a step"
      placeholder="What should happen next?"
      text={text}
      onText={setText}
      options={options}
      empty="No step has this name."
      onClose={onClose}
      onPick={(id) => {
        const action = catalog.actions.find((a) => a.name === id);
        if (action) onPick({ kind: "action", action: id, input: {} as never }, action.title.toLowerCase().replace(/^(an?|the) /, "").replace(/ (an?|the) /g, " "));
        else onPick(KINDS[id as Kind].start(), KINDS[id as Kind].label.toLowerCase());
      }}
    />
  );
}
export function TriggerPicker({ catalog, onPick, onClose }: { catalog: CatalogInfo; onPick: (on: On) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const all = [
    ...(["call", "schedule", "webhook"] as const).map((id) => ({ id: id as string, ...TRIGGERS[id], group: "Triggers" })),
    ...catalog.events.filter((e) => e.enabled).map((e) => ({ id: e.name, label: e.title, about: e.about, icon: PLUGINS[e.plugin]?.icon ?? TRIGGERS.event.icon, group: PLUGINS[e.plugin]?.label ?? e.plugin })),
  ].map(({ id, label, about, icon, group }) => ({ id, label, about, icon, group }));
  const words = text.trim().toLowerCase().split(/\s+/);
  return (
    <FindDialog
      title="Add a trigger"
      placeholder="What starts this workflow?"
      text={text}
      onText={setText}
      options={all.filter((o) => words.every((w) => `${o.label} ${o.about} ${o.group}`.toLowerCase().includes(w)))}
      empty="No trigger has this name."
      onClose={onClose}
      onPick={(id) => onPick(id in TRIGGERS ? TRIGGERS[id as On["kind"]].start() : { kind: "event", event: id, when: null })}
    />
  );
}
