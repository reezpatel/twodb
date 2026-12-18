import { execFile } from "node:child_process";
import { appendFile, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { releasePlugins } from "./plugin-release-list.mjs";

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CONSOLE_PACKAGES = new Set(["@twodb/twodb-console", "@twodb/twodb-console-webapp"]);
const ALL_PACKAGE_INPUTS = new Set(["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]);
const CONSOLE_FILES = new Set([".dockerignore", "deploy/docker/control.Dockerfile", "tools/plugin-release-list.mjs", "tools/plugin-release-list.d.mts"]);
const CONSOLE_DIRECTORIES = ["assets/"];

const relative = (directory) => path.relative(root, directory).split(path.sep).join("/");

/** Read workspace packages and their local dependency graph without requiring an install. */
export async function workspacePackages(directory = root) {
  const workspace = await readFile(path.join(directory, "pnpm-workspace.yaml"), "utf8");
  const patterns = [...workspace.matchAll(/^\s*-\s*["']([^"']+)["']\s*$/gm)].map((match) => match[1]);
  const candidates = new Set();
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) continue;
    const parts = pattern.split("/");
    if (parts.some((part) => part.includes("*") && part !== "*")) throw new Error(`Unsupported workspace pattern for release selection: ${pattern}`);
    const expand = async (parent, index) => {
      if (index === parts.length) {
        candidates.add(parent);
        return;
      }
      if (parts[index] === "*") {
        for (const entry of await readdir(parent, { withFileTypes: true })) {
          if (entry.isDirectory()) await expand(path.join(parent, entry.name), index + 1);
        }
      } else await expand(path.join(parent, parts[index]), index + 1);
    };
    await expand(directory, 0);
  }

  const packages = [];
  for (const candidate of candidates) {
    let manifest;
    try {
      manifest = JSON.parse(await readFile(path.join(candidate, "package.json"), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (!manifest.name) continue;
    const dependencies = new Set();
    for (const group of [manifest.dependencies, manifest.devDependencies, manifest.peerDependencies, manifest.optionalDependencies]) {
      for (const [name, version] of Object.entries(group ?? {})) {
        if (typeof version === "string" && version.startsWith("workspace:")) dependencies.add(name);
      }
    }
    packages.push({ name: manifest.name, directory: relative(candidate), dependencies: [...dependencies] });
  }
  return packages;
}

/**
 * Select release artifacts from changed source paths. A changed workspace dependency
 * also selects its dependents, because their bundled artifacts contain that code.
 * Root package/lock changes conservatively select every artifact.
 */
export function selectReleaseTargets(changedPaths, { plugins, packages, alwaysConsole = false }) {
  const all = () => ({ console: true, plugins: [...plugins], extension: true });
  if (changedPaths.some((file) => ALL_PACKAGE_INPUTS.has(file))) return all();

  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]));
  const byDirectory = [...packages].sort((a, b) => b.directory.length - a.directory.length);
  const dependents = new Map();
  for (const pkg of packages) {
    for (const dependency of pkg.dependencies) {
      if (!dependents.has(dependency)) dependents.set(dependency, []);
      dependents.get(dependency).push(pkg.name);
    }
  }

  const affected = new Set();
  const queue = [];
  let consoleInput = false;
  let extensionInput = false;
  for (const file of changedPaths) {
    if (file.startsWith("extension/")) extensionInput = true;
    if (CONSOLE_FILES.has(file) || CONSOLE_DIRECTORIES.some((directory) => file.startsWith(directory))) consoleInput = true;
    if (file === "tools/release-plugins.txt" || file.startsWith("tools/prepare-plugin-package.")) return all();
    const owner = byDirectory.find((pkg) => file === pkg.directory || file.startsWith(`${pkg.directory}/`));
    if (owner && !affected.has(owner.name)) {
      affected.add(owner.name);
      queue.push(owner.name);
    }
  }
  for (let index = 0; index < queue.length; index++) {
    for (const dependent of dependents.get(queue[index]) ?? []) {
      if (affected.has(dependent)) continue;
      affected.add(dependent);
      queue.push(dependent);
    }
  }

  return {
    // Every tag must carry a console image: the deployment stack versions itself by the console
    // (`TWODB_VERSION`) and auto-upgrades plugins to match, so a plugin-only release could never
    // be deployed. `alwaysConsole` forces it for tag builds.
    console: alwaysConsole || consoleInput || [...CONSOLE_PACKAGES].some((name) => affected.has(name)),
    plugins: plugins.filter((plugin) => affected.has(byName.get(`@twodb/plugin-${plugin}`)?.name)),
    extension: extensionInput || affected.has("@twodb/inkeep-extension"),
  };
}

async function changedFiles(base, head) {
  const { stdout } = await exec("git", ["-C", root, "diff", "--name-only", "--diff-filter=ACDMRTUXB", "-z", base, head], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.split("\0").filter(Boolean);
}

function optionsOf(args) {
  const options = { head: "HEAD" };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--help" || argument === "-h") return { help: true };
    if (argument === "--always-console") {
      if (options["always-console"] !== undefined) throw new Error(`Duplicate option: ${argument}`);
      options["always-console"] = true;
      continue;
    }
    if (!["--base", "--head", "--github-output", "--plugins-file"].includes(argument)) throw new Error(`Unknown option: ${argument}`);
    const key = argument.slice(2);
    if (key !== "head" && options[key] !== undefined) throw new Error(`Duplicate option: ${argument}`);
    const value = args[++index];
    if (!value) throw new Error(`${argument} requires a value`);
    options[argument.slice(2)] = value;
  }
  return options;
}

async function main() {
  const options = optionsOf(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node tools/release-targets.mjs [--base <revision>] [--head <revision>] [--always-console] [--github-output <file>] [--plugins-file <file>]");
    console.log("Without --base, selects the Console and every release plugin (safe first release).");
    return;
  }
  const plugins = await releasePlugins();
  const base = options.base;
  if (base) console.log(`Previous release: ${base}`);
  const targets = base
    ? selectReleaseTargets(await changedFiles(base, options.head), { plugins, packages: await workspacePackages(), alwaysConsole: !!options["always-console"] })
    : { console: true, plugins, extension: true };
  if (options["github-output"]) {
    await appendFile(options["github-output"], `console=${targets.console}\nplugins=${targets.plugins.join(",")}\nextension=${targets.extension}\n`);
  }
  if (options["plugins-file"]) {
    await writeFile(options["plugins-file"], targets.plugins.length ? `${targets.plugins.join("\n")}\n` : "");
  }
  console.log(`Console: ${targets.console ? "changed" : "unchanged"}`);
  console.log(`Plugins: ${targets.plugins.length ? targets.plugins.join(", ") : "none"}`);
  console.log(`Extension: ${targets.extension ? "changed" : "unchanged"}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
