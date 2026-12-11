import { MenuItem, PopoverSearch } from "@twodb/blocks";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useApi, useKeypad } from "../../../lib/keypad-context.js";
import { useDatabase, useTree } from "../../../lib/queries.js";
import { RecordIcon } from "../../../ui/RecordIcon.js";

/**
 * Pick a database (relation target, linked view) inside the Space of `databaseId`: relations and linked
 * views never cross Spaces, so only that Space's databases are offered. Includes its Notes database ("All docs").
 */
export function DatabasePicker({ databaseId, onPick }: { databaseId: string; onPick: (id: string, title: string) => void }) {
  const [q, setQ] = useState("");
  const api = useApi();
  const { spaces } = useKeypad();
  const tree = useTree(spaces.map((s) => s.id));
  const spaceId = useDatabase(databaseId).data?.database.spaceId;
  const { data } = useQuery({
    queryKey: ["db-search", spaceId, q],
    queryFn: () => api.search(q, { kind: "database", limit: 30, spaceId: spaceId! }),
    enabled: !!spaceId,
  });
  const notes = tree.data?.spaces.find((t) => t.spaceId === spaceId)?.defaultDatabaseId;
  return (
    <div className="w-[260px]">
      <PopoverSearch value={q} onChange={(e) => setQ(e.target.value)} placeholder="Link to a database…" />
      <div className="max-h-[260px] overflow-y-auto p-1">
        {notes && (!q || "all docs notes".includes(q.toLowerCase())) ? (
          <MenuItem icon={<RecordIcon kind="database" size={14} />} onClick={() => onPick(notes, "All docs")}>
            All docs
          </MenuItem>
        ) : null}
        {(data?.hits ?? []).map((h) => (
          <MenuItem
            key={h.id}
            icon={<RecordIcon icon={h.icon} kind="database" size={14} />}
            trailing={h.parentTitle ? <span className="block max-w-[90px] truncate text-[11px]">{h.parentTitle}</span> : undefined}
            onClick={() => onPick(h.id, h.title)}
          >
            {h.title || "Untitled"}
          </MenuItem>
        ))}
      </div>
    </div>
  );
}
