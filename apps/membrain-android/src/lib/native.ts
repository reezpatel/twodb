// The one door to Kotlin (src-tauri/android-src/java/io/twodb/membrain/NativeBridge.kt): JSON in, JSON out.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Session } from "./types";

const call = async <T>(method: string, args: unknown = {}): Promise<T> => JSON.parse(await invoke<string>("native_call", { method, args: JSON.stringify(args) })) as T;

export const native = {
  sessionGet: () => call<Session | null>("session.get"),
  sessionSave: (session: Session) => call<boolean>("session.save", session),
  sessionClear: () => call<boolean>("session.clear"),
  openInBrowser: (url: string) => call<boolean>("browser.open", { url }),
};

/** Kotlin event: the app came back to the foreground. */
export const onNative = (event: "membrain-resume", handler: () => void) => {
  const stop = listen(event, handler);
  return () => void stop.then((f) => f());
};
