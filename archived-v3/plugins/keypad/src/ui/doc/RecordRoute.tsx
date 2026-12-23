import { Loader2 } from "lucide-react";
import { useRecord, useTree } from "../lib/queries.js";
import { useKeypad } from "../lib/keypad-context.js";
import { HeaderBar } from "../shell/partials/HeaderBar.js";
import { DocEditor } from "./DocEditor.js";
import { DatabasePage } from "../database/DatabasePage.js";

/**
 * `/space/:spaceId/all` → that Space's default Notes database, titled with the Space's name ("everything in
 * this Space") · `/<id>` → a page or database (its Space is intrinsic). A bare `/all` resolves to the active Space.
 */
export function RecordRoute({ all, spaceId, id: routeId }: { all?: boolean; spaceId?: string; id?: string }) {
  const { spaces, spaceName } = useKeypad();
  const tree = useTree(
    spaces.map((s) => s.id),
    { enabled: !!all },
  );
  const target = spaceId ?? spaces[0]?.id;
  const id = all ? tree.data?.spaces.find((t) => t.spaceId === target)?.defaultDatabaseId : routeId;
  const { data, isLoading, error } = useRecord(id);
  return (
    <div className="flex h-full flex-col">
      <HeaderBar record={all ? undefined : data} title={all ? spaceName(target ?? "") : undefined} />
      <div className="min-h-0 flex-1 overflow-y-auto" data-scroll-root>
        {isLoading || (!data && !error) ? (
          <div className="flex h-40 items-center justify-center text-ink-muted">
            <Loader2 size={16} className="animate-spin" />
          </div>
        ) : error || !data ? (
          <div className="mx-auto max-w-md py-24 text-center">
            <div className="text-[18px] font-semibold">Page not found</div>
            <p className="mt-1 text-[13.5px] text-ink-muted">It may have been deleted permanently, or it lives in another space.</p>
          </div>
        ) : data.kind === "database" ? (
          <DatabasePage key={data.id} record={data} />
        ) : (
          <DocEditor key={data.id} record={data} />
        )}
      </div>
    </div>
  );
}
