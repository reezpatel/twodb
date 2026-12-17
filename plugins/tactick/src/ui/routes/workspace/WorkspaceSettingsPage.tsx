import { Label, Page, PageToolbar, Select, Stack, Text } from "@twodb/blocks";
import { put } from "../../lib/api";
import { useApiMutation, useBoards, useSpaceDefaults, useSpaces } from "../../lib/queries";
import { useSelectedSpaceIds } from "../../lib/use-selected-spaces";
import { Spinner } from "../../components/Visuals";

export function WorkspaceSettingsPage() {
  const { data: spaces = [], isLoading } = useSpaces();
  const { data: boards = [] } = useBoards();
  const { data: defaults = [] } = useSpaceDefaults();
  const selected = useSelectedSpaceIds();
  const visible = selected ? spaces.filter((space) => selected.includes(space.id)) : spaces;
  const update = useApiMutation(({ spaceId, boardId }: { spaceId: string; boardId: string | null }) => put("/space-defaults", { spaceId, boardId }));
  return (
    <Page width="narrow" padding="md">
      <PageToolbar title="Workspace settings" subtitle="Defaults are shared by everyone in this workspace." sticky={false} />
      {isLoading ? <Spinner /> : null}
      <Stack gap="lg" padding="md">
        {visible.map((space) => {
          const options = boards.filter((board) => board.spaceId === space.id);
          const value = defaults.find((item) => item.spaceId === space.id)?.boardId ?? "";
          return (
            <Stack key={space.id} gap="xs">
              <Label>{space.name}</Label>
              <Select
                aria-label={`Default board for ${space.name}`}
                value={value}
                onValueChange={(boardId) => update.mutate({ spaceId: space.id, boardId: boardId || null })}
                options={[{ value: "", label: "No default board" }, ...options.map((board) => ({ value: board.id, label: `${board.name} (${board.prefix})` }))]}
                placeholder="No default board"
              />
              <Text variant="tiny">Saved for this Space only; it does not redirect or preselect new tickets.</Text>
            </Stack>
          );
        })}
        {!visible.length && !isLoading ? <Text variant="muted">No Spaces are available.</Text> : null}
      </Stack>
    </Page>
  );
}
