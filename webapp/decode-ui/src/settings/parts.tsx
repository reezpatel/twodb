import { AskDialog, messageOf, newId, useHubOrNever } from "./use.ts";
import { Button, Chip, EmptyState, FormDialog, Grid, ItemCard, PageHeader, Stack, Tile } from "@twodb/blocks";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useLocation, useSearchParams } from "react-router";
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
  /** Such as that something is missing. */
  badge?: (t: T) => ReactNode;
  /** An empty one, without the id. */
  fresh: Omit<T, "id">;
  /** Whether it can be saved. */
  good: (t: T) => boolean;
  toShared: (t: T) => Shared;
  toId: (t: T) => SharedId;
  /** The fields of the dialog. */
  edit: (t: T, set: (change: Partial<T>) => void, isNew: boolean) => ReactNode;
  size?: "md" | "lg" | "xl";
  /** For one that is there already: what has a dialog of its own, such as its files. `ready`: nothing in this one is left to save. */
  more?: (t: T, ready: boolean) => ReactNode;
}
const NEW = "new";
/** Cards of something that the workspace shares. A card opens its dialog, which is also in the address. */
export function ListPage<T extends Item>(p: ListPageProps<T>) {
  const { host, whoOf } = useHubOrNever();
  const { pathname } = useLocation();
  const [query, setQuery] = useSearchParams();
  const [remove, setRemove] = useState<T>();
  const show = (item?: string) => setQuery(item ? { item } : {}, { replace: true });
  const item = query.get("item");
  const open = p.items.find((t) => t.id === item);
  const sorted = [...p.items].sort((a, b) => a.name.localeCompare(b.name));
  const add = <Button size="sm" variant="secondary" onClick={() => show(NEW)}>New {p.one}</Button>;
  return (
    <>
      <PageHeader title={p.title} description={p.about} actions={sorted.length ? add : null} />
      {sorted.length ? (
        <Grid columns="cards" gap="lg">
          {sorted.map((t) => {
            const { by, at } = whoOf(t);
            return (
              <ItemCard
                key={t.id}
                media={<Tile name={t.name} icon={p.icon} />}
                title={t.name}
                href={`${pathname}?item=${t.id}`}
                onOpen={() => show(t.id)}
                description={p.describe(t)}
                badge={t.enabled === false ? <Chip readOnly dot size="sm">Off</Chip> : p.badge?.(t)}
                footer={
                  <>
                    <span role="presentation">{by}</span>
                    <span role="presentation">{at}</span>
                  </>
                }
              />
            );
          })}
        </Grid>
      ) : (
        <EmptyState icon={p.icon} title={`No ${p.title.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())} yet`} action={add} />
      )}
      {remove ? (
        <AskDialog title={`Delete “${remove.name}”?`} submit="Delete" areas={["shared"]} run={() => host.call("decode.shared.delete", { item: p.toId(remove) })} done="Deleted" onClose={() => setRemove(undefined)}>
          It is gone for all members and on all workers.
        </AskDialog>
      ) : open || item === NEW ? (
        <Edit key={item} of={p} item={open} onClose={() => show()} onDelete={() => (setRemove(open), show())} />
      ) : null}
    </>
  );
}
function Edit<T extends Item>({ of, item, onClose, onDelete }: { of: ListPageProps<T>; item?: T; onClose: () => void; onDelete: () => void }) {
  const { host } = useHubOrNever();
  const [t, setT] = useState<T>(() => item ?? ({ ...of.fresh, id: newId() } as unknown as T));
  const [changed, setChanged] = useState(false);
  const save = useAction(() => host.call("decode.shared.save", { item: of.toShared(t) }), ["shared"]);
  const set = (change: Partial<T>) => {
    setChanged(true);
    setT((old) => ({ ...old, ...change }));
  };
  return (
    <FormDialog open size={of.size ?? "lg"} onOpenChange={onClose} title={item ? `Edit ${item.name}` : `New ${of.one}`} submitLabel={item ? "Save" : "Create"} submitDisabled={!of.good(t)} busy={save.isPending} error={save.error && messageOf(save.error)} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })}>
      {of.edit(t, set, !item)}
      {item ? of.more?.(item, !changed) : null}
      {item ? (
        <Stack direction="row">
          <Button type="button" size="sm" variant="outlineDanger" onClick={onDelete}><Trash2 /> Delete</Button>
        </Stack>
      ) : null}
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
