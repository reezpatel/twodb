import { messageOf, useToasts } from "@twodb/app-kit";
import { Button } from "@twodb/blocks";
import { Bell, BellOff } from "lucide-react";
import { useEffect, useState } from "react";
import type { PushState } from "../host.ts";
import { useHost } from "./data.ts";

/** Notices of this browser while Kinetic is closed. `state` is missing where there are none, such as on a server without them. */
export function useNotices() {
  const host = useHost();
  const { toast } = useToasts();
  const [state, setState] = useState<PushState>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let over = false;
    host.push?.state().then((s) => over || setState(s), () => {});
    return () => void (over = true);
  }, [host]);
  const press = async () => {
    setBusy(true);
    try {
      setState(await (state === "on" ? host.push!.stop() : host.push!.ask()));
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
    setBusy(false);
  };
  const button =
    state && state !== "refused" ? (
      <Button size="sm" variant="secondary" loading={busy} onClick={() => void press()}>
        {state === "on" ? <BellOff /> : <Bell />} {state === "on" ? "No notices here" : "Notices in this browser"}
      </Button>
    ) : null;
  return { refused: state === "refused", button };
}
