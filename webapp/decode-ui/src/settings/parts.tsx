import { AskDialog, messageOf, newId, useHubOrNever } from "./use.ts";
import { Badge, EmptyState, FormDialog, IconButton, PageHeader, Row, Rows, Button, Stack } from "@twodb/blocks";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Shared, SharedId } from "../api/decode.ts";
import { useAction } from "../parts/data.ts";

interface Item {
  id: string;
  name: string;
  enabled?: boolean;
}
export interface ListPageProps<T extends Item> {
  title: string;
  /** Such as `prompt`. */
  one: string;
  about: string;
  icon: ReactNode;
  items: readonly T[];
  describe: (t: T) => ReactNode;
  badges?: (t: T) => ReactNode;
  /** An empty one, without the id. */
  fresh: Omit<T, "id">;
  /** Whether it can be saved. */
  good: (t: T) => boolean;
  toShared: (t: T) => Shared;
  toId: (t: T) => SharedId;
  /** The fields of the dialog. */
  edit: (t: T, set: (change: Partial<T>) => void, isNew: boolean) => ReactNode;
  size?: "md" | "lg" | "xl";
  /** More buttons for one, such as its files. */
  more?: (t: T) => ReactNode;
}
/** A list of something that the workspace shares: add, change and delete. */
export function ListPage<T extends Item>(p: ListPageProps<T>) {
  const { host, names } = useHubOrNever();
  const [open, setOpen] = useState<{ item: T; isNew: boolean }>();
  const [remove, setRemove] = useState<T>();
  const sorted = [...p.items].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <PageHeader title={p.title} description={p.about} actions={<Button onClick={() => setOpen({ item: { ...p.fresh, id: newId() } as T, isNew: true })}><Plus /> New {p.one}</Button>} />
      {sorted.length ? (
        <Rows>
          {sorted.map((t) => (
            <Row
              key={t.id}
              title={t.name}
              badges={<>{t.enabled === false ? <Badge size="sm">Off</Badge> : null}{p.badges?.(t)}</>}
              description={<Stack><span>{p.describe(t)}</span><span>{names(t)}</span></Stack>}
              actions={
                <>
                  {p.more?.(t)}
                  <IconButton label={`Edit ${t.name}`} onClick={() => setOpen({ item: t, isNew: false })}><Pencil /></IconButton>
                  <IconButton label={`Delete ${t.name}`} variant="danger" onClick={() => setRemove(t)}><Trash2 /></IconButton>
                </>
              }
            />
          ))}
        </Rows>
      ) : (
        <EmptyState icon={p.icon} title={`No ${p.title.toLowerCase()} yet`} />
      )}
      {open ? <Edit key={open.item.id} of={p} item={open.item} isNew={open.isNew} onClose={() => setOpen(undefined)} /> : null}
      {remove ? (
        <AskDialog title={`Delete “${remove.name}”?`} submit="Delete" areas={["shared"]} run={() => host.call("decode.shared.delete", { item: p.toId(remove) })} done="Deleted" onClose={() => setRemove(undefined)}>
          It is gone for all members and on all workers.
        </AskDialog>
      ) : null}
    </>
  );
}
function Edit<T extends Item>({ of, item, isNew, onClose }: { of: ListPageProps<T>; item: T; isNew: boolean; onClose: () => void }) {
  const { host } = useHubOrNever();
  const [t, setT] = useState(item);
  const save = useAction(() => host.call("decode.shared.save", { item: of.toShared(t) }), ["shared"]);
  return (
    <FormDialog open size={of.size ?? "lg"} onOpenChange={onClose} title={`${isNew ? "New" : "Edit"} ${of.one}`} submitLabel={isNew ? "Create" : "Save"} submitDisabled={!of.good(t)} busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      {of.edit(t, (change) => setT((old) => ({ ...old, ...change })), isNew)}
    </FormDialog>
  );
}
/** Small letters, digits and `-`. */
export const goodName = (n: string) => /^[a-z0-9][a-z0-9-]{0,59}$/.test(n);
export const toName = (n: string) => n.toLowerCase().replace(/[\s_]+/g, "-").replace(/[^a-z0-9-]/g, "");
/** One in each line. */
export const linesOf = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);
/** `NAME=value` in each line. */
export const pairsOf = (t: string, sign: "=" | ":") => Object.fromEntries(linesOf(t).map((l) => { const i = l.indexOf(sign); return i < 0 ? [l, ""] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
export const pairsText = (o: Record<string, string>, sign: "=" | ": ") => Object.entries(o).map(([k, v]) => k + sign + v).join("\n");
