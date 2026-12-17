// Consumes work handed over by native entry points (Android share sheet, Snap Key capture) and
// saves it through the gateway. Runs inside the authenticated shell; the native side drops the
// payload into app state and finishes, so the user's previous app stays in the foreground for the
// capture path, and the share sheet closes for the share path.
import { useEffect, useRef, useState } from "react";
import { readFile } from "@tauri-apps/plugin-fs";
import { api, ApiError } from "../lib/client";
import { startCapture } from "../lib/native";
import { useApp } from "../state/AppProvider";
import { ShareSaveDialog } from "../partials/ShareSaveDialog";

export function ShareReceiver() {
  const { pendingShare, setPendingShare, toast, bumpData } = useApp();
  const [choose, setChoose] = useState<{ text?: string; path?: string; mimeType?: string } | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (!pendingShare || busy.current) return;
    const share = pendingShare;
    busy.current = true;
    setPendingShare(null);
    (async () => {
      try {
        if (share.kind === "capture") {
          await startCapture();
          return;
        }
        if (share.kind === "text" && share.text) {
          const url = extractUrl(share.text);
          if (url) {
            await api.shareSave({ url, note: share.text.trim() !== url ? share.text.trim() : undefined });
            toast("Saved to Inkeep", "success");
            bumpData();
            return;
          }
          // Not a URL: let the user turn it into a note on a board they pick.
          setChoose({ text: share.text });
          return;
        }
        if (share.kind === "image" && share.path) {
          setChoose({ path: share.path, mimeType: share.mimeType ?? "image/png" });
          return;
        }
      } catch (e) {
        toast(e instanceof ApiError ? e.message : "Could not save to Inkeep", "error");
      } finally {
        busy.current = false;
      }
    })();
  }, [pendingShare, setPendingShare, toast, bumpData]);

  return (
    <ShareSaveDialog
      payload={choose}
      onOpenChange={(o) => !o && setChoose(null)}
      onSaved={() => {
        setChoose(null);
        bumpData();
        toast("Saved to Inkeep", "success");
      }}
      readBytes={async (path) => {
        const bytes = await readFile(path);
        let bin = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
        return btoa(bin);
      }}
    />
  );
}

/** First http(s) URL in shared text, or null. */
export function extractUrl(text: string): string | null {
  const m = text.match(/https?:\/\/[^\s<>"']+/);
  return m ? m[0] : null;
}

