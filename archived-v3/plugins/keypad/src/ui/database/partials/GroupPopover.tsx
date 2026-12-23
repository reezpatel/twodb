import { MenuItem, MenuLabel, MenuSeparator, MenuToggle } from "@twodb/blocks";
import type { Field, ViewConfig } from "../../../shared/model.js";
import { FieldIcon } from "../fields/fieldMeta.js";
import { GROUPABLE } from "../lib/view-utils.js";

export function GroupPopover({
  fields,
  groupBy,
  onSave,
  required,
}: {
  fields: Field[];
  groupBy: ViewConfig["groupBy"];
  onSave: (g: ViewConfig["groupBy"]) => void;
  required?: boolean;
}) {
  const candidates = fields.filter((f) => GROUPABLE.has(f.type));
  return (
    <div className="w-[240px] p-1">
      <MenuLabel>Group by</MenuLabel>
      {!required ? (
        <MenuItem active={!groupBy} onClick={() => onSave(null)}>
          None
        </MenuItem>
      ) : null}
      {candidates.map((f) => (
        <MenuItem
          key={f.id}
          icon={<FieldIcon type={f.type} />}
          active={groupBy?.fieldId === f.id}
          onClick={() => onSave({ fieldId: f.id, hideEmpty: groupBy?.hideEmpty })}
        >
          {f.name}
        </MenuItem>
      ))}
      {groupBy ? (
        <>
          <MenuSeparator />
          <MenuToggle checked={!!groupBy.hideEmpty} onCheckedChange={(hideEmpty) => onSave({ ...groupBy, hideEmpty })}>
            Hide empty groups
          </MenuToggle>
        </>
      ) : null}
      {!candidates.length ? <p className="px-2 py-1.5 text-[12.5px] text-ink-muted">Add a select, status or checkbox property to group by.</p> : null}
    </div>
  );
}
