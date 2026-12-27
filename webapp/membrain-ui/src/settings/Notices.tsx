import { messageOf, useToasts } from "@twodb/app-kit";
import { Alert } from "@twodb/blocks";
import { useEffect, useState } from "react";
import type { PushState } from "../host.ts";
import { useHost } from "../parts/data.ts";
import { Toggle } from "./preference.tsx";

/** Notices of this browser while Membrain is closed. Nothing is shown where there are none. */
export function Notices() {
  const { push } = useHost();
  const { toast } = useToasts();
  const [state, setState] = useState<PushState>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let over = false;
    push?.state().then((s) => over || setState(s), () => {});
    return () => void (over = true);
  }, [push]);
  if (!push || !state) return null;
  if (state === "refused") return <Alert tone="warning">This browser does not allow notifications of this page. Change it in the settings of the browser.</Alert>;
  const change = async (on: boolean) => {
    setBusy(true);
    await (on ? push.ask() : push.stop()).then(setState, (e) => toast(messageOf(e), { tone: "error" }));
    setBusy(false);
  };
  return <Toggle label="Notifications on this device" hint="Also while Membrain is closed." on={state === "on"} disabled={busy} onChange={(on) => void change(on)} />;
}
