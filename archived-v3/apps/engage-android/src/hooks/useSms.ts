import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/client";
import { native, onNative } from "../lib/native";
import type { QueuedSms, Sms, SmsStatus, SmsView } from "../lib/types";

/** Permissions, queue sizes and the last upload result. Refreshed on every native event. */
export function useSmsStatus() {
  const [status, setStatus] = useState<SmsStatus | null>(null);
  const refresh = useCallback(() => {
    native
      .smsStatus()
      .then(setStatus)
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    const stops = [onNative("engage-sms-changed", refresh), onNative("engage-status-changed", refresh)];
    return () => stops.forEach((stop) => stop());
  }, [refresh]);
  return { status, refresh };
}

/**
 * Messages for one view: what is on the server plus (in the inbox) what is still queued on the phone.
 * If the server cannot be reached the queue is still shown, so the screen is useful offline.
 */
export function useSms(view: SmsView, query: string) {
  const [messages, setMessages] = useState<Sms[]>([]);
  const [queued, setQueued] = useState<QueuedSms[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((value) => value + 1), []);

  useEffect(() => onNative("engage-sms-changed", reload), [reload]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(async () => {
      const [local, remote] = await Promise.allSettled([native.smsQueue(), api.listSms(view, query)]);
      if (!active) return;
      setQueued(local.status === "fulfilled" ? local.value : []);
      if (remote.status === "fulfilled") {
        setMessages(remote.value);
        setError(null);
      } else {
        setError(remote.reason instanceof Error ? remote.reason.message : "Could not reach the server");
      }
      setLoading(false);
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [view, query, tick]);

  return { messages, queued, loading, error, reload };
}
