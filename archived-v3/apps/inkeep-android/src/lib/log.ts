// Forwards browser console messages + uncaught errors to the native log (logcat on Android via
// tauri-plugin-log), so page errors are visible without remote debugging.
import { attachConsole } from "@tauri-apps/plugin-log";

let attached = false;
export async function attachLogging() {
  if (attached) return;
  attached = true;
  try {
    await attachConsole();
  } catch {
    /* plugin not available (e.g. desktop preview) */
  }
  window.addEventListener("error", (e) => console.error("[inkeep] uncaught", e.message, e.filename, e.lineno));
  window.addEventListener("unhandledrejection", (e) => console.error("[inkeep] unhandled rejection", String((e as PromiseRejectionEvent).reason)));
}
