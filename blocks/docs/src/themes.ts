import source from "../../src/styles.css?raw";

export interface ColorToken {
  /** Tailwind suffix: `ink` in `bg-ink`. */
  name: string;
  variable: string;
  /** CSS alias from @theme, usually `var(--ink)`. */
  reference: string;
  group: string;
}

function title(value: string) {
  return value.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function colorGroup(name: string): string {
  if (name.startsWith("neutral-")) return "Neutral ramp";
  if (name.startsWith("elevation-")) return "Elevation";
  if (["destructive", "destructive-foreground", "success", "success-foreground", "warning", "warning-foreground", "info", "info-foreground"].includes(name)) return "Status";
  if (["ion", "ion-deep", "tritium", "transmute", "materials", "glow", "pin"].includes(name)) return "Accent";
  if (["paper", "paper-grid", "stone", "stone-hatch", "ink", "ink-muted", "outline", "outline-strong"].includes(name)) return "Core";
  if (name === "disabled" || name === "disabled-foreground") return "Disabled";
  if (["border", "input", "ring"].includes(name)) return "Controls";
  return "Semantic aliases";
}

// Derive this reference from the same @theme block Tailwind consumes. Adding a
// color there automatically adds it to the documentation screen.
const themeBlock = source.match(/@theme\s+inline\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
export const colorTokens: ColorToken[] = [...themeBlock.matchAll(/^\s*--color-([a-z0-9-]+):\s*([^;]+);/gm)].map((match) => ({
  name: match[1]!,
  variable: `--color-${match[1]}`,
  reference: match[2]!.trim(),
  group: colorGroup(match[1]!),
}));
export const colorGroups = [...new Set(colorTokens.map((token) => token.group))];
export const otherTailwindTokens = [...themeBlock.matchAll(/^\s*--(font|radius|container)-([a-z0-9-]+):\s*([^;]+);/gm)].map((match) => ({ name: `${match[1]}-${match[2]}`, variable: `--${match[1]}-${match[2]}`, reference: match[3]!.trim() }));

export type ThemeId = "light" | "dark" | "layers-light" | "layers-dark" | "blueprint" | "mono-print" | "graphite";
export type ThemeMode = "light" | "dark";
export type ThemeColors = Record<"paper" | "raised" | "ink" | "muted" | "soft" | "accent" | "link" | "shade", string>;
export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  family: "Blocks" | "Layers";
  source: string;
  mode: ThemeMode;
  description: string;
  colors: ThemeColors;
  /** Complete, theme-independent CSS custom-property source for this preview. */
  colorSource: Record<string, string>;
}

// Keep in sync with plugins/layers/core/src/theme.rs. The docs show these
// palette previews without requiring a running Layers server.
const layersColors: Record<Exclude<ThemeId, "light" | "dark">, ThemeColors> = {
  "layers-light": { paper: "#f5f5f5", raised: "#ffffff", ink: "#2d3142", muted: "#4f5d75", soft: "#5a6580", accent: "#bf4520", link: "#2e5aa8", shade: "#2d3142" },
  "layers-dark": { paper: "#2d3142", raised: "#393e53", ink: "#f5f5f5", muted: "#bfc0c0", soft: "#949eb2", accent: "#f08a59", link: "#739fdf", shade: "#0b0d14" },
  blueprint: { paper: "#f4f7fb", raised: "#ffffff", ink: "#1a2744", muted: "#3d4f72", soft: "#4a6285", accent: "#1b4f9c", link: "#1b4f9c", shade: "#1a2744" },
  "mono-print": { paper: "#f7f7f4", raised: "#ffffff", ink: "#2b2b2b", muted: "#4a4a4a", soft: "#5c5c5c", accent: "#111111", link: "#111111", shade: "#2b2b2b" },
  graphite: { paper: "#f3f1ec", raised: "#fbfaf7", ink: "#1c1b19", muted: "#4f4b44", soft: "#6b665c", accent: "#a2572c", link: "#8a4a24", shade: "#1c1b19" },
};

function declarations(css: string): Record<string, string> {
  return Object.fromEntries([...css.matchAll(/^\s*(--[a-z0-9-]+):\s*([^;]+);/gm)].map((match) => [match[1], match[2]!.trim()]));
}
const lightSource = declarations(source.slice(source.indexOf(":root,"), source.indexOf('[data-theme="dark"]')));
const darkOverrides = declarations(source.slice(source.indexOf('[data-theme="dark"]'), source.indexOf("/* Follow the OS")));

const layerVariableNames = Object.keys(layersColors["layers-light"]).map((name) => `--layers-${name}`);
function blocksVariables(mode: ThemeMode): Record<string, string> {
  return { ...lightSource, ...(mode === "dark" ? darkOverrides : {}), ...Object.fromEntries(layerVariableNames.map((name) => [name, ""])) };
}
function layerVariables(colors: ThemeColors, mode: ThemeMode): Record<string, string> {
  const ink = "var(--layers-ink)";
  const paper = "var(--layers-paper)";
  const raised = "var(--layers-raised)";
  const mix = (color: string, percent: number, ground = paper) => `color-mix(in oklab, ${color} ${percent}%, ${ground})`;
  const neutralPercent = [4, 9, 16, 25, 38, 52, 65, 77, 88, 96, 99];
  const neutrals = Object.fromEntries(neutralPercent.map((percent, index) => [`--neutral-${index === 0 ? 50 : index * 100}`, mix(ink, percent)]));
  return {
    ...blocksVariables(mode),
    ...Object.fromEntries(Object.entries(colors).map(([name, value]) => [`--layers-${name}`, value])),
    "--paper": paper,
    "--elevation-1": paper,
    "--elevation-2": raised,
    "--elevation-3": mix(raised, 80),
    "--elevation-4": mix(raised, 90),
    "--elevation-5": mix(raised, 95),
    "--elevation-6": raised,
    "--stone": "var(--elevation-3)",
    "--paper-grid": mix(ink, 12),
    "--stone-hatch": mix(ink, 24),
    "--ink": ink,
    "--ink-muted": "var(--layers-muted)",
    "--muted-foreground": "var(--layers-muted)",
    "--outline": mix(ink, 18),
    "--outline-strong": mix(ink, 36),
    "--card": raised,
    "--popover": raised,
    "--surface": raised,
    "--surface-muted": "var(--elevation-3)",
    "--bubble": mix(ink, 15, "transparent"),
    "--ion": mix("var(--layers-accent)", 65),
    "--ion-deep": "var(--layers-accent)",
    "--tritium": mix("var(--layers-link)", 60),
    "--transmute": mix("var(--layers-accent)", 60),
    "--materials": mix("var(--layers-soft)", 65),
    "--glow": mix("var(--layers-accent)", 50),
    "--pin": "var(--layers-accent)",
    "--info": "var(--layers-accent)",
    "--info-foreground": raised,
    "--success": "var(--layers-link)",
    "--success-foreground": raised,
    "--warning": "var(--layers-soft)",
    "--warning-foreground": raised,
    "--destructive": "var(--layers-accent)",
    "--destructive-foreground": raised,
    "--disabled": mix(ink, 10),
    "--disabled-foreground": "var(--layers-muted)",
    ...neutrals,
  };
}

const descriptions: Record<Exclude<ThemeId, "light" | "dark">, string> = {
  "layers-light": "The original light diagram palette, with warm orange accents.",
  "layers-dark": "Slate diagram surfaces with muted blue and orange accents.",
  blueprint: "Cool blue drawing colors inspired by technical plans.",
  "mono-print": "A monochrome palette for printed diagrams and documents.",
  graphite: "Warm graphite surfaces with restrained copper accents.",
};

function blocksRoleColors(mode: ThemeMode): ThemeColors {
  const values = mode === "dark" ? darkOverrides : lightSource;
  const value = (name: string) => values[`--${name}`] ?? lightSource[`--${name}`] ?? "";
  return { paper: value("elevation-1"), raised: value("elevation-4"), ink: value("ink"), muted: value("neutral-700"), soft: value("ink-muted"), accent: value("ion-deep"), link: value("success"), shade: mode === "dark" ? value("neutral-950") : value("ink") };
}

export const themes: ThemeDefinition[] = [
  { id: "light", name: "Isometric Lab", family: "Blocks", source: "blocks/src/styles.css", mode: "light", description: "The default TwoDB interface theme.", colors: blocksRoleColors("light"), colorSource: blocksVariables("light") },
  { id: "dark", name: "Oldworld Graphite", family: "Blocks", source: "blocks/src/styles.css", mode: "dark", description: "Oldworld dark colors for the TwoDB interface.", colors: blocksRoleColors("dark"), colorSource: blocksVariables("dark") },
  ...Object.entries(layersColors).map(([key, colors]) => {
    const id = key as Exclude<ThemeId, "light" | "dark">;
    const mode: ThemeMode = id === "layers-dark" ? "dark" : "light";
    return { id, name: id === "layers-light" ? "Warm Canvas" : id === "layers-dark" ? "Slate Workshop" : title(id), family: "Layers" as const, source: "plugins/layers/core/src/theme.rs", mode, description: descriptions[id], colors, colorSource: layerVariables(colors, mode) };
  }),
];

export function themeDefinition(id: ThemeId): ThemeDefinition {
  return themes.find((theme) => theme.id === id) ?? themes[0]!;
}

export function applyTheme(id: ThemeId) {
  const theme = themeDefinition(id);
  const root = document.documentElement;
  // Apply the complete base and then the role overrides. No value is inherited
  // from the previously selected palette.
  for (const [name, value] of Object.entries(theme.colorSource)) root.style.setProperty(name, value);
  root.dataset.theme = theme.mode;
  root.dataset.blocksTheme = id;
  root.dataset.layersTheme = theme.family === "Layers" ? id.replace("layers-", "") : "twodb";
  root.style.colorScheme = theme.mode;
}

export function storedTheme(): ThemeId {
  try {
    const value = localStorage.getItem("blocks-docs-theme") as ThemeId | "twodb-light" | "twodb-dark" | null;
    if (value === "twodb-dark") return "dark";
    if (value === "twodb-light") return "light";
    if (themes.some((theme) => theme.id === value)) return value!;
  } catch { /* Storage is optional in private/embedded browsers. */ }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function saveTheme(id: ThemeId) {
  try { localStorage.setItem("blocks-docs-theme", id); } catch { /* Storage is optional. */ }
}

/** Resolve nested var() references to the live value shown on the Colors page. */
export function resolvedVariable(variable: string, fallback = ""): string {
  if (typeof window === "undefined") return fallback;
  const styles = getComputedStyle(document.documentElement);
  const resolve = (name: string): string => {
    const value = styles.getPropertyValue(name).trim();
    if (!value.startsWith("var(") || !value.endsWith(")")) return value;
    return resolve(value.slice(4, -1).split(",")[0]!.trim()) || value;
  };
  const value = resolve(variable);
  return value || fallback;
}

export { title };

