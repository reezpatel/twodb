import { Label, PageHeader, Stack, Switch, Text } from "@twodb/blocks";
import { useDecode } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";

export function YouPage() {
  const { shared, host } = useDecode();
  const away = useQuickAction((away: boolean) => host.hub!.call("decode.preference.save", { away }), ["shared"]);
  return (
    <>
      <PageHeader title="You" />
      <Stack gap="xs">
        <Stack direction="row" gap="sm" align="center">
          <Switch id="away" checked={shared!.preference.away} disabled={away.busy} onCheckedChange={away.run} />
          <Label htmlFor="away">Away mode</Label>
        </Stack>
        <Text variant="hint">No question waits for you, in all sessions on all of your workers: the first answer is taken, and the agent is told that you did not choose it.</Text>
      </Stack>
    </>
  );
}
