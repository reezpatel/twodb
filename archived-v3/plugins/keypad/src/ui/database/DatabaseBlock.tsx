import { IconButton, Input } from "@twodb/blocks";
import { Maximize2, Trash2 } from "lucide-react";
import type { DatabaseBlockProps } from "@twodb/editor";
import { useDatabase, useGarden } from "../lib/queries.js";
import { useNavigate } from "../lib/keypad-context.js";
import { RecordIcon } from "../ui/RecordIcon.js";
import { DatabaseView } from "./DatabaseView.js";

/** Renders `databaseView` blocks inside notes (inline databases / linked views). */
export function DatabaseBlock({ databaseId, viewId, setViewId, remove, editable }: DatabaseBlockProps) {
  const db = useDatabase(databaseId);
  const garden = useGarden();
  const navigate = useNavigate();
  const d = db.data?.database;
  const header = (
    <div className="group/dbh mb-1 flex items-center gap-1.5">
      <RecordIcon icon={d?.icon} kind="database" size={20} />
      <Input
        key={d?.title}
        appearance="bare"
        size="title"
        span="full"
        defaultValue={d?.isDefaultDatabase ? "All docs" : d?.title}
        readOnly={!editable || d?.isDefaultDatabase}
        placeholder="Untitled database"
        onBlur={(e) => d && e.target.value !== d.title && void garden.patchRecord(d.id, { title: e.target.value })}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      <div className="flex opacity-0 transition-opacity group-hover/dbh:opacity-100">
        <IconButton label="Open as full page" onClick={() => navigate(`/${databaseId}`)}>
          <Maximize2 size={14} />
        </IconButton>
        {editable ? (
          <IconButton label="Remove block" onClick={remove}>
            <Trash2 size={14} />
          </IconButton>
        ) : null}
      </div>
    </div>
  );
  return <DatabaseView databaseId={databaseId} viewId={viewId} onViewChange={setViewId} header={header} compact />;
}
