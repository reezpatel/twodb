import { Button, Checkbox, Label, Popover, PopoverContent, PopoverTrigger, Select, Stack, Text } from "@twodb/blocks";
import { Boxes, ChevronDown } from "lucide-react";
import type { Space, SpaceId } from "./lib/index.ts";

export interface PlaceProps {
  /** Omit workspace entirely when selection belongs to the account dialog. */
  workspaces?: { id: string; name: string }[];
  workspace?: string;
  onWorkspace?: (id: string) => void;
  /** At least one, if there are any. Omit `spaces` entirely for an app that has no spaces. */
  spaces?: Space[];
  /** At least one, if there are any. */
  selected?: Space[];
  onSpaces?: (ids: SpaceId[]) => void;
}
/** Above the menu of an app: choosing the workspace and the spaces. Native apps choose the workspace in their account dialog. */
export function Place({ workspaces, workspace, onWorkspace, spaces, selected = [], onSpaces }: PlaceProps) {
  return (
    <Stack gap="sm">
      {workspaces && workspace && onWorkspace ? <Select aria-label="Workspace" value={workspace} onValueChange={onWorkspace} options={workspaces.map((w) => ({ value: w.id, label: w.name }))} searchable={workspaces.length > 8} /> : null}
      {spaces && spaces.length > 1 && onSpaces ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="control" size="compact" width="full" align="start" aria-label="Spaces">
              <Boxes />
              <Text as="span" truncate grow>
                {selected.length === spaces.length ? "All spaces" : selected.map((s) => s.name).join(", ")}
              </Text>
              <ChevronDown />
            </Button>
          </PopoverTrigger>
          <PopoverContent>
            <Stack gap="sm">
              {spaces.map((s) => {
                const on = selected.some((x) => x.id === s.id);
                return (
                  <Stack key={s.id} direction="row" gap="sm" align="center">
                    <Checkbox id={`space-${s.id}`} checked={on} disabled={on && selected.length === 1} onCheckedChange={() => onSpaces(on ? selected.filter((x) => x.id !== s.id).map((x) => x.id) : [...selected, s].map((x) => x.id))} />
                    <Label htmlFor={`space-${s.id}`}>{s.name}</Label>
                  </Stack>
                );
              })}
            </Stack>
          </PopoverContent>
        </Popover>
      ) : null}
    </Stack>
  );
}
