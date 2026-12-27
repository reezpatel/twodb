import type { ToolInfo } from "../api/membrain.ts";

export interface Plugin {
  id: string;
  name: string;
  tools: ToolInfo[];
}
/** Names that are not just the id with a capital letter. */
const NAMES: Record<string, string> = { kernel: "TwoDB", tworouter: "TwoRouter", twodrive: "TwoDrive" };
const pluginOf = (tool: string) => tool.split(".")[0]!;
export const nameOf = (plugin: string) => NAMES[plugin] ?? plugin.charAt(0).toUpperCase() + plugin.slice(1);

export function byPlugin(tools: readonly ToolInfo[]): Plugin[] {
  const all = new Map<string, ToolInfo[]>();
  for (const t of tools) all.set(pluginOf(t.name), [...(all.get(pluginOf(t.name)) ?? []), t]);
  return [...all].map(([id, tools]) => ({ id, name: nameOf(id), tools })).sort((a, b) => a.name.localeCompare(b.name));
}
/** A list of methods, or of whole plugins as `tacktick.*`. */
export const has = (list: readonly string[], tool: string) => list.includes(tool) || list.includes(`${pluginOf(tool)}.*`);
/** Puts a method in or takes it out. If all of a plugin are in, it is the plugin, so that later methods are in as well. */
export function withTool(list: readonly string[], plugin: Plugin, tool: string, on: boolean): string[] {
  const own = plugin.tools.map((t) => t.name).filter((t) => (t === tool ? on : has(list, t)));
  const rest = list.filter((x) => pluginOf(x) !== plugin.id);
  return own.length === plugin.tools.length ? [...rest, `${plugin.id}.*`] : [...rest, ...own];
}
export const withPlugin = (list: readonly string[], plugin: Plugin, on: boolean): string[] => [...list.filter((x) => pluginOf(x) !== plugin.id), ...(on ? [`${plugin.id}.*`] : [])];
export const inPlugin = (list: readonly string[], plugin: Plugin) => plugin.tools.filter((t) => has(list, t.name)).length;
