import { useNavigate } from "react-router";
import { Button, Input, Label, Select, Stack, Switch, Text } from "@twodb/blocks";
import { del, patch } from "../../lib/api";
import { useApiMutation, useSpaces } from "../../lib/queries";
import { useBoardCtx } from "../../lib/board-context";

export function TodoGeneralSettings() {
  const { board } = useBoardCtx();
  const { data: spaces = [] } = useSpaces();
  const nav = useNavigate();
  const update = useApiMutation((body: Record<string, unknown>) => patch(`/boards/${board.prefix}`, body));
  const remove = useApiMutation(() => del(`/boards/${board.prefix}`), { onSuccess: () => nav("/") });
  return (
    <Stack gap="lg">
      <Text as="h2" variant="heading">General</Text>
      <div>
        <Label>Name</Label>
        <Input key={board.name} defaultValue={board.name} onBlur={(event) => event.target.value.trim() && update.mutate({ name: event.target.value.trim() })} />
      </div>
      <div>
        <Label>Space</Label>
        <Select value={board.spaceId} onValueChange={(spaceId) => update.mutate({ spaceId })} options={spaces.map((space) => ({ value: space.id, label: space.name }))} />
      </div>
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <Text variant="label">Sub-tickets</Text>
          <Text variant="muted">Allow one level of plain-text sub-tickets.</Text>
        </div>
        <Switch checked={board.subtasksEnabled} onCheckedChange={(subtasksEnabled) => update.mutate({ subtasksEnabled })} aria-label="Sub-tickets" />
      </div>
      <div>
        <Text variant="label">Ticket prefix</Text>
        <Input value={board.prefix} disabled />
      </div>
      <Button variant="danger" size="sm" onClick={() => confirm(`Delete ${board.name} and all its tickets?`) && remove.mutate()}>
        Delete board
      </Button>
    </Stack>
  );
}
