import { useSyncExternalStore } from "react";

/** The themes of the plugin, from `plugins/layers/core/src/theme.rs`: paper, raised, ink, muted, soft, accent, link, shade. */
const themes: Record<string, { name: string; colors: string[] }> = {
  light: { name: "Light", colors: ["#f5f5f5", "#ffffff", "#2d3142", "#4f5d75", "#5a6580", "#bf4520", "#2e5aa8", "#2d3142"] },
  dark: { name: "Dark", colors: ["#2d3142", "#393e53", "#f5f5f5", "#bfc0c0", "#949eb2", "#f08a59", "#739fdf", "#0b0d14"] },
  blueprint: { name: "Blueprint", colors: ["#f4f7fb", "#ffffff", "#1a2744", "#3d4f72", "#4a6285", "#1b4f9c", "#1b4f9c", "#1a2744"] },
  "mono-print": { name: "Mono print", colors: ["#f7f7f4", "#ffffff", "#2b2b2b", "#4a4a4a", "#5c5c5c", "#111111", "#111111", "#2b2b2b"] },
  graphite: { name: "Graphite", colors: ["#f3f1ec", "#fbfaf7", "#1c1b19", "#4f4b44", "#6b665c", "#a2572c", "#8a4a24", "#1c1b19"] },
  "twodb-light": { name: "TwoDB light", colors: ["#e4e4e7", "#f7f7f8", "#18181b", "#3f3f46", "#52525b", "#475ba4", "#2f6e48", "#18181b"] },
  "twodb-dark": { name: "TwoDB dark", colors: ["#111111", "#262628", "#c9c7cd", "#afacb5", "#9f9ca6", "#aca1cf", "#90b99f", "#070707"] },
};
const roles = ["paper", "raised", "ink", "muted", "soft", "accent", "link", "shade"];
export const themeOptions = [{ value: "twodb", label: "Like the app" }, ...Object.entries(themes).filter(([id]) => !id.startsWith("twodb")).map(([value, t]) => ({ value, label: t.name }))];

const dark = window.matchMedia("(prefers-color-scheme: dark)");
const subscribe = (tell: () => void) => {
  dark.addEventListener("change", tell);
  const root = new MutationObserver(tell);
  root.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
  return () => (dark.removeEventListener("change", tell), root.disconnect());
};
const isDark = () => (document.documentElement.dataset.theme ?? (dark.matches ? "dark" : "light")).includes("dark");

// Everybody's own choice, for all boards. The mock keeps it until the page is loaded anew.
let chosen = "twodb";
const listeners = new Set<() => void>();
export const setTheme = (theme: string) => {
  chosen = theme;
  listeners.forEach((tell) => tell());
};
export const useTheme = () =>
  useSyncExternalStore(
    (tell) => (listeners.add(tell), () => void listeners.delete(tell)),
    () => chosen,
  );

/** What a `SceneView` needs to draw in a theme. */
export function useColors(theme: string) {
  const night = useSyncExternalStore(subscribe, isDark);
  const all = themes[theme === "twodb" ? (night ? "twodb-dark" : "twodb-light") : theme]!.colors;
  return { colors: Object.fromEntries(roles.map((r, i) => [`--layers-${r}`, all[i]!])), ground: all[0]!, ink: all[2]! };
}
