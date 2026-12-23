// Work handed to the UI by native entry points, consumed once: today only `capture` — SnapKeyMap
// opened `inkeep://capture` into the (warm) main activity, so run the native capture flow from here.
// Share-sheet items no longer pass through the WebView: ShareActivity saves them in the background
// through the Rust core.
import { useEffect, useRef } from "react";
import { startCapture } from "../lib/native";
import { useApp } from "../state/AppProvider";

export function ShareReceiver() {
  const { pendingShare, setPendingShare, toast } = useApp();
  const busy = useRef(false);

  useEffect(() => {
    if (!pendingShare || busy.current) return;
    const share = pendingShare;
    busy.current = true;
    setPendingShare(null);
    (async () => {
      try {
        if (share.kind === "capture") await startCapture();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not start a capture", "error");
      } finally {
        busy.current = false;
      }
    })();
  }, [pendingShare, setPendingShare, toast]);

  return null;
}
