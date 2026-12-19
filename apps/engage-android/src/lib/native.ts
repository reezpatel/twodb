// The one door to Kotlin (src-tauri/android-src/.../NativeBridge.kt): JSON in, JSON out.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { QueuedSms, Session, SmsStatus } from "./types";

const call = async <T>(method: string, args: unknown = {}): Promise<T> => JSON.parse(await invoke<string>("native_call", { method, args: JSON.stringify(args) })) as T;

export const native = {
  sessionGet: () => call<Session | null>("session.get"),
  sessionSave: (session: Session) => call<boolean>("session.save", session),
  sessionClear: () => call<boolean>("session.clear"),
  smsStatus: () => call<SmsStatus>("sms.status"),
  smsQueue: () => call<QueuedSms[]>("sms.queue"),
  smsFlush: () => call<boolean>("sms.flush"),
  smsRetryFailed: () => call<boolean>("sms.retryFailed"),
  smsDiscard: (id: number) => call<boolean>("sms.discard", { id }),
  requestPermissions: () => call<boolean>("permissions.request"),
  openBatterySettings: () => call<boolean>("settings.battery"),
  openAppSettings: () => call<boolean>("settings.app"),
  openInBrowser: (url: string) => call<boolean>("browser.open", { url }),
};

/** Kotlin events: the queue changed (`engage-sms-changed`) or permissions/lifecycle changed (`engage-status-changed`). */
export const onNative = (event: "engage-sms-changed" | "engage-status-changed", handler: () => void) => {
  const stop = listen(event, handler);
  return () => void stop.then((f) => f());
};
