import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The single source of truth for release packages and default npm preinstalls. */
export async function releasePlugins() {
  const plugins = (await readFile(path.join(root, "tools/release-plugins.txt"), "utf8"))
    .split(/\r?\n/)
    .map((plugin) => plugin.trim())
    .filter(Boolean);
  if (!plugins.length || new Set(plugins).size !== plugins.length || plugins.some((plugin) => !/^[a-z0-9-]+$/.test(plugin))) {
    throw new Error("tools/release-plugins.txt must contain unique lowercase plugin names");
  }
  return plugins;
}

export async function defaultNpmPreinstallSources(scope = "twodb") {
  if (!/^@?[a-z0-9-]+$/.test(scope)) throw new Error("Invalid npm plugin scope");
  return (await releasePlugins()).map((plugin) => `npm:@${scope.replace(/^@/, "")}/plugin-${plugin}`);
}

export async function defaultNpmPreinstall(scope = "twodb") {
  return (await defaultNpmPreinstallSources(scope)).join(",");
}
