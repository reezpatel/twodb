import { useCallback, useEffect, useRef, useState } from "react";
import { KeeperApiError } from "../api/client";
import type { KeeperState } from "../state";
import { STATE_KEY } from "../state";
import { message } from "../messages";

export function useKeeper(poll = false): { state: KeeperState | null; loading: boolean; error: string | null; reload: () => Promise<void>; run: <T>(action: () => Promise<T>) => Promise<T | null>; busy: boolean } {
  const [state, setState] = useState<KeeperState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const reload = useCallback(async () => {
    try {
      const next = await message<KeeperState>({ type: "state" });
      if (mounted.current) { setState(next); setError(null); }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof KeeperApiError ? reason.message : "Keeper's worker is unavailable. Reload the extension.");
    } finally { if (mounted.current) setLoading(false); }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void reload();
    const changed = (changes: Record<string, unknown>, area: string): void => { if (area === "local" && changes[STATE_KEY]) void reload(); };
    chrome.storage.onChanged.addListener(changed);
    const timer = poll ? setInterval(() => void reload(), 5000) : null;
    return () => { mounted.current = false; chrome.storage.onChanged.removeListener(changed); if (timer) clearInterval(timer); };
  }, [reload, poll]);
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setError(null);
    try { return await action(); }
    catch (reason) { setError(reason instanceof KeeperApiError ? reason.message : "That action could not be completed. Your local data was kept."); return null; }
    finally { setBusy(false); await reload(); }
  }, [reload]);
  return { state, loading, error, reload, run, busy };
}

export function formatTime(timestamp: number | null): string {
  if (!timestamp) return "Never";
  const delta = Date.now() - timestamp;
  if (delta >= 0 && delta < 60_000) return "Just now";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(timestamp);
}

export function stateLabel(state: KeeperState): string {
  switch (state.diagnostics.state) {
    case "unpaired": return "Not paired";
    case "pairing": return "Waiting for approval";
    case "paired": return "Select sync roots";
    case "reconcile_required": return "Reconciliation required";
    case "syncing": return "Syncing";
    case "idle": return "Connected";
    case "offline": return "Retry pending";
    case "disconnected": return "Disconnected";
    case "revoked": return "Pair again";
    case "attention": return "Needs attention";
  }
}
