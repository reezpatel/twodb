import { Box, Globe2 } from "lucide-react";
import { PickerField, Select } from "@twodb/blocks";
import type { Space } from "../../../lib/chat-client";

/** Control-plane-backed list scope picker; never accepts arbitrary IDs. */
export function SpacePicker(props: { id: string; spaces: Space[]; value: string; onChange: (spaceId: string) => void }) {
  const selected = props.spaces.find((space) => space.id === props.value);
  return (
    <PickerField icon={selected ? <Box size={14} /> : <Globe2 size={14} />}>
      <Select id={props.id} value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        <option value="">Entire workspace</option>
        {props.spaces.map((space) => (
          <option key={space.id} value={space.id}>
            {space.name}
          </option>
        ))}
      </Select>
    </PickerField>
  );
}
