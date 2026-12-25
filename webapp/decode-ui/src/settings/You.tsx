import { Alert, Label, PageHeader, Stack, Switch, Text } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { PushState } from "../host.ts";
import { useDecode } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";

export function YouPage() {
  const { shared, host } = useDecode();
  const away = useQuickAction((away: boolean) => host.hub!.call("decode.preference.save", { away }), ["shared"]);
  return (
    <>
      <PageHeader title="You" />
      <Stack gap="lg">
        <Stack gap="xs">
          <Stack direction="row" gap="sm" align="center">
            <Switch id="away" checked={shared!.preference.away} disabled={away.busy} onCheckedChange={away.run} />
            <Label htmlFor="away">Away mode</Label>
          </Stack>
          <Text variant="hint">No question waits for you, in all sessions on all of your workers: the first answer is taken, and the agent is told that you did not choose it.</Text>
        </Stack>
        <Notifications />
      </Stack>
    </>
  );
}
function Notifications() {
  const { push } = useDecode().host;
  const [state, setState] = useState<PushState>();
  useEffect(() => void push?.state().then(setState, () => {}), [push]);
  const change = useQuickAction(async (on: boolean) => setState(await (on ? push!.ask() : push!.stop())), []);
  if (!state) return null;
  if (state === "refused") return <Alert tone="warning">This browser does not allow notifications of Decode. Change it in the settings of the browser.</Alert>;
  return (
    <Stack gap="xs">
      <Stack direction="row" gap="sm" align="center">
        <Switch id="notifications" checked={state === "on"} disabled={change.busy} onCheckedChange={change.run} />
        <Label htmlFor="notifications">Notifications in this browser</Label>
      </Stack>
      <Text variant="hint">When a session has a question, is done or failed, and you have not looked at it. Also when Decode is closed. They have the title of the session, but nothing of the chat.</Text>
    </Stack>
  );
}
