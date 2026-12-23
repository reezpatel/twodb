import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button, ColorInput, IconButton, Input, Select } from "@twodb/blocks";
import { Group, randomColor, rowCls } from "./parts";
import { StatusIcon, TypeIcon, TYPE_ICON_NAMES } from "../../components/Visuals";
import { del, patch, post } from "../../lib/api";
import { useApiMutation } from "../../lib/queries";
import { useBoardCtx } from "../../lib/board-context";
import { CATEGORIES } from "../../lib/meta";
import type { StatusCategory } from "../../lib/types";

export function StatusesSettings() {
  const { board, config } = useBoardCtx();
  const base = `/boards/${board.prefix}/statuses`;
  const [name, setName] = useState("");
  const [category, setCategory] = useState<StatusCategory>("todo");
  const [err, setErr] = useState("");
  const add = useApiMutation(() => post(base, { name, category, color: randomColor() }), { onSuccess: () => setName("") });
  const upd = useApiMutation((v: { id: string } & Record<string, unknown>) => patch(`${base}/${v.id}`, v));
  const remove = useApiMutation((id: string) => del(`${base}/${id}`));
  const move = (i: number, dir: -1 | 1) => {
    const a = config.statuses[i],
      b = config.statuses[i + dir];
    if (!a || !b) return;
    upd.mutate({ id: a.id, position: b.position });
    upd.mutate({ id: b.id, position: a.position });
  };
  return (
    <Group title="Workflow statuses" hint="The columns of your board. Each status belongs to a category that drives progress, overdue and “open” logic.">
      <div className="flex flex-col gap-1.5">
        {config.statuses.map((s, i) => (
          <div key={s.id} className={rowCls}>
            <StatusIcon category={s.category} color={s.color} />
            <ColorInput value={s.color} onChange={(color) => upd.mutate({ id: s.id, color })} />
            <Input
              appearance="bare"
              size="sm"
              key={s.name}
              defaultValue={s.name}
              onBlur={(e) => e.target.value.trim() && e.target.value !== s.name && upd.mutate({ id: s.id, name: e.target.value.trim() })}
              aria-label="Status name"
            />
            <Select
              size="sm"
              span="sm"
              value={s.category}
              onValueChange={(v) => upd.mutate({ id: s.id, category: v })}
              aria-label="Category"
              options={CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
            />
            <IconButton label="Move up" size="sm" disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp />
            </IconButton>
            <IconButton label="Move down" size="sm" disabled={i === config.statuses.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown />
            </IconButton>
            <IconButton
              label={`Delete ${s.name}`}
              variant="danger"
              size="sm"
              onClick={() => {
                setErr("");
                remove.mutate(s.id, { onError: (e) => setErr((e as Error).message) });
              }}
            >
              <Trash2 />
            </IconButton>
          </div>
        ))}
      </div>
      {err ? <p className="text-sm text-destructive">{err}</p> : null}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) add.mutate();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New status name" span="md" />
        <Select
          value={category}
          onValueChange={(v) => setCategory(v as StatusCategory)}
          span="md"
          options={CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
        />
        <Button type="submit" size="sm" disabled={!name.trim()}>
          <Plus />
          Add
        </Button>
      </form>
    </Group>
  );
}

export function TypesSettings() {
  const { board, config } = useBoardCtx();
  const base = `/boards/${board.prefix}/ticket-types`;
  const [name, setName] = useState("");
  const add = useApiMutation(() => post(base, { name, color: randomColor() }), { onSuccess: () => setName("") });
  const upd = useApiMutation((v: { id: string } & Record<string, unknown>) => patch(`${base}/${v.id}`, v));
  const remove = useApiMutation((id: string) => del(`${base}/${id}`));
  return (
    <Group title="Ticket types" hint="Bug, feature, chore… Deleting a type just clears it on existing tickets.">
      <div className="flex flex-col gap-1.5">
        {config.ticketTypes.map((t) => (
          <div key={t.id} className={rowCls}>
            <TypeIcon icon={t.icon} color={t.color} />
            <ColorInput value={t.color} onChange={(color) => upd.mutate({ id: t.id, color })} />
            <Input
              appearance="bare"
              size="sm"
              key={t.name}
              defaultValue={t.name}
              onBlur={(e) => e.target.value.trim() && e.target.value !== t.name && upd.mutate({ id: t.id, name: e.target.value.trim() })}
              aria-label="Type name"
            />
            <Select
              size="sm"
              span="sm"
              value={t.icon}
              onValueChange={(v) => upd.mutate({ id: t.id, icon: v })}
              aria-label="Icon"
              options={TYPE_ICON_NAMES.map((n) => ({ value: n, label: n }))}
            />
            <IconButton label={`Delete ${t.name}`} variant="danger" size="sm" onClick={() => remove.mutate(t.id)}>
              <Trash2 />
            </IconButton>
          </div>
        ))}
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) add.mutate();
        }}
      >
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New type name" span="md" />
        <Button type="submit" size="sm" disabled={!name.trim()}>
          <Plus />
          Add
        </Button>
      </form>
    </Group>
  );
}
