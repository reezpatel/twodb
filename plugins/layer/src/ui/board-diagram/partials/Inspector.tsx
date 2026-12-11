import { Copy, Lock, LockOpen, Plus, Trash2 } from "lucide-react";
import { CARDINALITIES, EDGE_KINDS, type Item, type ItemPatch } from "../../../shared/model.js";
import { GROUP_STYLES, SHAPES } from "../../../shared/shapes.js";
import { Button, Checkbox, ColorSwatches, Field, FloatingPanel, IconButton, Text } from "@twodb/blocks";
import { CommitInput, OptionSelect } from "./FormControls";

const label = (s: string) => s.replace(/_/g, " ");

/** Right panel: properties of the single selected item. Every change is one patch (= one undo step). */
export function Inspector(props: {
  item: Item;
  disabled: boolean;
  onPatch(patch: ItemPatch, label: string): void;
  onDelete(): void;
  onDuplicate(): void;
  onAddLane(): void;
}) {
  const { item } = props;
  const d = item.data as Record<string, any>;
  const data = (k: string, v: unknown, l = "Edit") => props.onPatch({ data: { [k]: v === "" ? null : v } }, l);
  return (
    <div className="absolute bottom-3 right-3 top-16 z-10 flex w-64 flex-col">
    <FloatingPanel shape="panel" disabled={props.disabled}>
      <div className="flex items-center justify-between">
        <Text as="span" variant="heading" className="capitalize">
          {item.type}
        </Text>
        <div className="flex gap-0.5">
          <IconButton label={item.locked ? "Unlock" : "Lock"} onClick={() => props.onPatch({ locked: !item.locked }, item.locked ? "Unlock" : "Lock")}>
            {item.locked ? <Lock /> : <LockOpen />}
          </IconButton>
          <IconButton label="Duplicate (Ctrl+D)" onClick={props.onDuplicate}>
            <Copy />
          </IconButton>
          <IconButton label="Delete" variant="danger" onClick={props.onDelete}>
            <Trash2 />
          </IconButton>
        </div>
      </div>

      {item.type === "shape" && (
        <>
          <Field size="sm" label="Text">
            <CommitInput value={d.text ?? ""} onCommit={(v) => data("text", v)} />
          </Field>
          <Field size="sm" label="Sub-label">
            <CommitInput value={d.sublabel ?? ""} onCommit={(v) => data("sublabel", v)} placeholder="e.g. Node.js 22" />
          </Field>
          <Field size="sm" label="Icon">
            <CommitInput value={d.icon ?? ""} onCommit={(v) => data("icon", v)} placeholder="logos:aws-lambda" />
          </Field>
          <Field size="sm" label="Shape">
            <OptionSelect
              value={`${d.pack}:${d.shape}`}
              options={SHAPES.map((s) => [`${s.pack}:${s.id}`, `${s.pack} · ${s.label}`] as [string, string])}
              onChange={(v) => {
                const [pack, shape] = v.split(":");
                props.onPatch({ data: { pack, shape } }, "Change shape");
              }}
            />
          </Field>
          <Field size="sm" label="Fill">
            <ColorSwatches value={d.fill} allowClear onPick={(c) => data("fill", c)} />
          </Field>
          <Field size="sm" layout="inline" label="Dashed outline">
            <Checkbox checked={!!d.dashed} onCheckedChange={(c) => data("dashed", c === true ? true : null)} />
          </Field>
        </>
      )}

      {item.type === "group" && (
        <>
          <Field size="sm" label="Title">
            <CommitInput value={d.title ?? ""} onCommit={(v) => data("title", v, "Rename group")} />
          </Field>
          <Field size="sm" label="Style">
            <OptionSelect
              value={d.kind ?? "plain"}
              options={GROUP_STYLES.map((g) => [g.id, `${g.pack.toUpperCase()} · ${g.label}`] as [string, string])}
              onChange={(v) => {
                const g = GROUP_STYLES.find((x) => x.id === v)!;
                props.onPatch({ data: { kind: g.id, pack: g.pack, icon: g.icon ?? null } }, "Change group style");
              }}
            />
          </Field>
        </>
      )}

      {item.type === "entity" && (
        <>
          <Field size="sm" label="Table name">
            <CommitInput value={d.name ?? ""} onCommit={(v) => data("name", v, "Rename table")} />
          </Field>
          <Text variant="tiny">Double-click a row to edit it. Drag from a row's dot to another table's row to relate them.</Text>
        </>
      )}

      {item.type === "pool" && (
        <>
          <Field size="sm" label="Title">
            <CommitInput value={d.title ?? ""} onCommit={(v) => data("title", v, "Rename pool")} />
          </Field>
          <Button variant="secondary" size="sm" onClick={props.onAddLane}>
            <Plus /> Add lane
          </Button>
        </>
      )}

      {item.type === "lane" && (
        <Field size="sm" label="Lane title">
          <CommitInput value={d.title ?? ""} onCommit={(v) => data("title", v, "Rename lane")} />
        </Field>
      )}

      {item.type === "sticky" && (
        <>
          <Field size="sm" label="Text">
            <CommitInput value={d.text ?? ""} onCommit={(v) => data("text", v, "Edit note")} />
          </Field>
          <Field size="sm" label="Colour">
            <ColorSwatches value={d.color} onPick={(c) => c && data("color", c, "Note colour")} />
          </Field>
        </>
      )}

      {item.type === "text" && (
        <>
          <Field size="sm" label="Text">
            <CommitInput value={d.text ?? ""} onCommit={(v) => data("text", v)} />
          </Field>
          <Field size="sm" label="Size">
            <CommitInput type="number" value={String(d.fontSize ?? 16)} onCommit={(v) => Number(v) > 0 && data("fontSize", Number(v))} />
          </Field>
          <Field size="sm" label="Align">
            <OptionSelect
              value={d.align ?? "left"}
              options={[
                ["left", "Left"],
                ["center", "Centre"],
                ["right", "Right"],
              ]}
              onChange={(v) => data("align", v)}
            />
          </Field>
        </>
      )}

      {item.type === "edge" && (
        <>
          <Field size="sm" label="Label">
            <CommitInput value={d.label ?? ""} onCommit={(v) => data("label", v, "Edit label")} />
          </Field>
          <Field size="sm" label="Kind">
            <OptionSelect
              value={d.kind ?? "flow"}
              options={EDGE_KINDS.map((k) => [k, label(k)] as [string, string])}
              onChange={(v) => data("kind", v, "Change link kind")}
            />
          </Field>
          <Field size="sm" label="Routing">
            <OptionSelect
              value={d.routing ?? "orthogonal"}
              options={[
                ["orthogonal", "Right angles"],
                ["straight", "Straight"],
                ["bezier", "Curved"],
              ]}
              onChange={(v) => data("routing", v)}
            />
          </Field>
          <Field size="sm" label="Step number">
            <CommitInput
              type="number"
              value={d.step === undefined ? "" : String(d.step)}
              onCommit={(v) => data("step", v === "" ? null : Number(v), "Set step")}
              placeholder="none"
            />
          </Field>
          <Field size="sm" label="Arrow at end">
            <OptionSelect
              value={d.endCap ?? "arrow"}
              options={[
                ["arrow", "Arrow"],
                ["none", "None"],
              ]}
              onChange={(v) => data("endCap", v)}
            />
          </Field>
          <Field size="sm" label="Arrow at start">
            <OptionSelect
              value={d.startCap ?? "none"}
              options={[
                ["none", "None"],
                ["arrow", "Arrow"],
              ]}
              onChange={(v) => data("startCap", v)}
            />
          </Field>
          <Field size="sm" layout="inline" label="Dashed">
            <Checkbox checked={!!d.dashed} onCheckedChange={(c) => data("dashed", c === true ? true : null)} />
          </Field>
          {(d.kind === "relation" || d.cardinality) && (
            <>
              <Field size="sm" label="Cardinality (from side)">
                <OptionSelect
                  value={d.cardinality?.from ?? "zero_or_many"}
                  options={CARDINALITIES.map((c) => [c, label(c)] as [string, string])}
                  onChange={(v) => props.onPatch({ data: { cardinality: { ...(d.cardinality ?? {}), from: v } } }, "Set cardinality")}
                />
              </Field>
              <Field size="sm" label="Cardinality (to side)">
                <OptionSelect
                  value={d.cardinality?.to ?? "one"}
                  options={CARDINALITIES.map((c) => [c, label(c)] as [string, string])}
                  onChange={(v) => props.onPatch({ data: { cardinality: { ...(d.cardinality ?? {}), to: v } } }, "Set cardinality")}
                />
              </Field>
            </>
          )}
        </>
      )}
      {item.key && (
        <Text variant="tiny">
          key: <code>{item.key}</code>
        </Text>
      )}
    </FloatingPanel>
    </div>
  );
}
