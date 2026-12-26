import { Button, Property, PropertyList, Stack } from "@twodb/blocks";
import { Plus } from "lucide-react";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { OneRow } from "../lib/tables.ts";
import { useFolio } from "../parts/context.tsx";
import { PropertyField } from "./cells.tsx";
import { ColumnMenu } from "./columns.tsx";
import { useDb } from "./context.tsx";
import { columnIcon } from "./icons.tsx";
import { Conflicts } from "./rows.tsx";

/** The properties of a page or row, above its text. */
export function Properties({ row: one, readOnly }: { row: OneRow; readOnly?: boolean }) {
  const { columns, table, ask, isHome } = useDb();
  const { pages } = useFolio();
  useSyncExternalStore(table.subscribe, () => table.state.at);
  const saved = useSyncExternalStore(one.subscribe, one.get);
  const row = table.shown(saved);
  const key = `typing ${row.id}`;
  const dirty = useCallback((on: boolean) => pages.setBusy(key, on), [pages, key]);
  useEffect(() => () => pages.setBusy(key, false), [pages, key]);
  const all = columns.slice(1);
  if (readOnly) return null;
  return (
    <Stack>
      <Conflicts rows={[row]} only={row.id} />
      {all.length ? (
        <PropertyList label="Properties">
          {all.map((c) => (
            <Property key={c.id} name={c.name} icon={columnIcon(c)} menu={() => <ColumnMenu column={c} />} asks={!!table.conflictOf(row.id, c.id)}>
              <PropertyField row={row} column={c} onDirty={dirty} />
            </Property>
          ))}
        </PropertyList>
      ) : null}
      <Stack direction="row">
        <Button size="compact" variant="quiet" title={isHome ? "All pages of this space get it." : undefined} onClick={() => ask({ is: "add" })}><Plus /> Add a property</Button>
      </Stack>
    </Stack>
  );
}
