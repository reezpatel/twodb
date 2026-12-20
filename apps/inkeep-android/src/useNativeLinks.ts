import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { diag } from "./lib/diag";
import { DEEP_LINK_EVENT } from "./lib/auth";
import { takeNativeLink } from "./lib/navigation";
import { useApp } from "./state/AppProvider";
import { pinIdFromDeepLink } from "./state/deep-links";

/** Native capture and open-pin links stay in the app adapter, not the shared UI shell. */
export function useNativeLinks() {
  const { session, navigate, setPendingShare } = useApp();
  const [bootUrl, setBootUrl] = useState<string | null>(null);
  const [pendingPinId, setPendingPinId] = useState<string | null>(null);

  useEffect(() => {
    void diag("shell: initializing native links");
    void takeNativeLink("inkeep://open-pin").then((url) => {
      if (url) setPendingPinId(pinIdFromDeepLink(url));
    });
    invoke<string | null>("take_deep_link", { prefix: "inkeep://capture" })
      .then((url) => setBootUrl(url ?? null))
      .catch(() => setBootUrl(null));
  }, []);

  useEffect(() => {
    const stops: Array<() => void> = [];
    listen<string>(DEEP_LINK_EVENT, (event) => {
      if (typeof event.payload !== "string") return;
      if (event.payload.startsWith("inkeep://capture")) setPendingShare({ kind: "capture" });
      const pinId = pinIdFromDeepLink(event.payload);
      if (pinId) setPendingPinId(pinId);
    })
      .then((stop) => stops.push(stop))
      .catch(() => undefined);
    return () => stops.forEach((stop) => stop());
  }, [setPendingShare]);

  useEffect(() => {
    if (!session || !pendingPinId) return;
    navigate({ kind: "pin", pinId: pendingPinId });
    setPendingPinId(null);
  }, [session, pendingPinId, navigate]);

  useEffect(() => {
    if (!bootUrl) return;
    if (new URL(bootUrl).host === "capture") setPendingShare({ kind: "capture" });
    setBootUrl(null);
  }, [bootUrl, setPendingShare]);
}
