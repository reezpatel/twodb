import { Label, PageHeader, Row, Rows, Switch } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { PushState } from "../host.ts";
import { useDecode } from "../parts/context.tsx";
import { useQuickAction } from "../parts/data.ts";

export function YouPage() {
  const { shared, host } = useDecode();
  const { push } = host;
  const away = useQuickAction((away: boolean) => host.hub!.call("decode.preference.save", { away }), ["shared"]);
  const [told, setTold] = useState<PushState>();
  useEffect(() => void push?.state().then(setTold, () => {}), [push]);
  const change = useQuickAction(async (on: boolean) => setTold(await (on ? push!.ask() : push!.stop())), []);
  return (
    <>
      <PageHeader title="You" description="Only for you, in all sessions." />
      <Rows>
        <Row title={<Label htmlFor="away">Away mode</Label>} description="No question waits for you: the first answer is taken, and the agent is told that you did not choose it." actions={<Switch id="away" checked={shared!.preference.away} disabled={away.busy} onCheckedChange={away.run} />} />
        {told ? (
          <Row
            title={<Label htmlFor="notifications">Notifications in this browser</Label>}
            description={told === "refused" ? "This browser does not allow notifications of TwoDB. Change it in the settings of the browser." : "When a session has a question, is done or failed, and you have not looked at it. Also when Decode is closed. They have its title, but nothing of the chat."}
            actions={<Switch id="notifications" checked={told === "on"} disabled={change.busy || told === "refused"} onCheckedChange={change.run} />}
          />
        ) : null}
      </Rows>
    </>
  );
}
