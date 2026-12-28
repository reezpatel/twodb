import { useSyncExternalStore } from "react";

const KEY = "decode-tools-hidden";
const listeners = new Set<() => void>();
let hidden = (() => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
})();
/** Where there is room, the tools are beside every session until the user hides them. It stays so for the next sessions. */
export const useToolsHidden = () => useSyncExternalStore((tell) => (listeners.add(tell), () => void listeners.delete(tell)), () => hidden);
export function hideTools(on: boolean) {
  hidden = on;
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // Private windows may not allow it.
  }
  listeners.forEach((tell) => tell());
}
