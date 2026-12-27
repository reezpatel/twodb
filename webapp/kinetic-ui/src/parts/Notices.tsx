import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert, Button } from "@twodb/blocks";
import { Bell, BellOff } from "lucide-react";
import { useEffect, useState } from "react";
import type { PushState } from "../host.ts";
import { useHost } from "./data.ts";

/** Notices of this browser while Kinetic is closed. Nothing is shown where there are none, such as on a server without them. */
export function Notices() {
  const host = useHost();
  const { toast } = useToasts();
  const [state, setState] = useState<PushState>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let over = false;
    host.push?.state().then((s) => over || setState(s), () => {});
    return () => void (over = true);
  }, [host]);
  if (!state || !host.push) return null;
  if (state === "refused") return <Alert tone="warning">This browser does not allow notices of this page. Its settings for the page can change that.</Alert>;
  const press = async () => {
    setBusy(true);
    try {
      setState(await (state === "on" ? host.push!.stop() : host.push!.ask()));
    } catch (e) {
      toast(messageOf(e), { tone: "error" });
    }
    setBusy(false);
  };
  return (
    <Button variant="secondary" loading={busy} onClick={() => void press()}>
      {state === "on" ? <BellOff /> : <Bell />} {state === "on" ? "No notices here" : "Notices in this browser"}
    </Button>
  );
}
