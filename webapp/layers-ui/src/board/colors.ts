import { useSyncExternalStore } from "react";
import type { ThemeInfo } from "../api/layers.ts";

const dark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : undefined;
const subscribe = (tell: () => void) => {
  dark?.addEventListener("change", tell);
  const root = new MutationObserver(tell);
  root.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => (dark?.removeEventListener("change", tell), root.disconnect());
};
/** As the app looks: the root can set one, else the system decides. */
const isDark = () => (document.documentElement.dataset["theme"] ?? (dark?.matches ? "dark" : "light")) === "dark";

/** The colors of a board, by their role. */
export function useColors({ board, themes }: { board: { theme: string }; themes: ThemeInfo[] }): Record<string, string> {
  const now = useSyncExternalStore(subscribe, isDark);
  const id = board.theme === "twodb" ? (now ? "twodb-dark" : "twodb-light") : board.theme;
  return Object.fromEntries((themes.find((t) => t.id === id) ?? themes[0]!).colors);
}
