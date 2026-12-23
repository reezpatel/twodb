import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { releasePlugins } from "./plugin-release-list.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = "reezpatel/twodb";
const registry = "https://registry.npmjs.org";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const direct = args.includes("--direct");
const pluginIndex = args.indexOf("--plugins");
const pluginSelection = pluginIndex === -1 ? undefined : args[pluginIndex + 1];
if (pluginIndex !== -1 && (!pluginSelection || pluginSelection.startsWith("-"))) throw new Error("--plugins requires a comma-separated, non-empty plugin list");
const positional = args.filter((argument, index) => !["--dry-run", "--direct"].includes(argument) && argument !== "--plugins" && index !== pluginIndex + 1);
const version = positional[0];

if (args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: pnpm run publish <version> [--plugins <names>] [--dry-run] [--direct]

Build and publish every plugin in tools/release-plugins.txt to npmjs.org as
@twodb/plugin-<name>@<version>. Pass --plugins with a comma-separated subset
for selective CI releases. Stable releases use the latest dist-tag;
prereleases use next. The version may be X.Y.Z or X.Y.Z-prerelease.

Authenticate with 'npm login --registry=${registry}' or set NPM_TOKEN.
Use --dry-run to build and inspect packages without uploading them.`);
  process.exit(0);
}
if (
  args.some((argument) => argument.startsWith("-") && !["--dry-run", "--direct", "--plugins"].includes(argument)) ||
  positional.length !== 1 ||
  !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(version ?? "")
) {
  console.error("Usage: pnpm run publish <version> [--dry-run]\nExample: pnpm run publish 1.0.2");
  process.exit(1);
}

const plugins = await releasePlugins();
if (pluginSelection !== undefined) {
  const requested = [
    ...new Set(
      pluginSelection
        .split(",")
        .map((plugin) => plugin.trim())
        .filter(Boolean),
    ),
  ];
  const unknown = requested.filter((plugin) => !plugins.includes(plugin));
  if (!requested.length || unknown.length) throw new Error(`Unknown release plugins: ${unknown.join(", ") || "none"}`);
  plugins.splice(0, plugins.length, ...requested);
}
if (!plugins.length) {
  console.log("No plugins changed; skipping npm publication.");
  process.exit(0);
}

const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const run = (command, commandArgs, options = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, {
      cwd: root,
      env: {
        ...process.env,
        ...(process.env.NPM_TOKEN ? { NODE_AUTH_TOKEN: process.env.NPM_TOKEN } : {}),
      },
      stdio: "inherit",
      ...options,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${commandArgs.join(" ")} failed (${signal ?? `exit ${code}`})`));
    });
  });
const pnpm = (args) => run(pnpmCommand, args);
const npmrc = path.join(root, ".npmrc.release");
const { rm, writeFile } = await import("node:fs/promises");
const cleanup = () => rm(npmrc, { force: true });
try {
  await cleanup();
  // setup-node writes a GitHub Packages token to NPM_CONFIG_USERCONFIG. npmjs
  // needs its own registry-scoped token, otherwise pnpm sends it no credentials.
  if (!dryRun && (process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN)) {
    const token = process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN;
    await writeFile(npmrc, `//registry.npmjs.org/:_authToken=${token}\n`, { mode: 0o600 });
    process.env.NPM_CONFIG_USERCONFIG = npmrc;
  }
  await pnpm(["--filter", "@twodb/plugin-sdk...", "build"]);
  for (const plugin of plugins) await pnpm(["--filter", `@twodb/plugin-${plugin}`, "build"]);
  for (const plugin of plugins) {
    await run(process.execPath, [path.join(root, "tools/prepare-plugin-package.mjs"), path.join(root, "plugins", plugin), version, repository, "--npmjs"]);
  }

  if (!dryRun && !process.env.NPM_TOKEN && !process.env.NODE_AUTH_TOKEN) {
    console.error("No NPM_TOKEN or NODE_AUTH_TOKEN is set. Falling back to the npm credentials saved by 'npm login'.");
  }
  const tag = version.includes("-") ? "next" : "latest";
  for (const plugin of plugins) {
    const directory = path.join(root, "plugins", plugin, ".release");
    const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
    const expectedName = `@twodb/plugin-${plugin}`;
    if (
      manifest.name !== expectedName ||
      manifest.version !== version ||
      manifest.publishConfig?.registry !== registry ||
      manifest.publishConfig?.access !== "public"
    ) {
      throw new Error(`Refusing to publish unexpected package metadata in ${directory}`);
    }
    const publishArgs = [
      "--dir",
      directory,
      "publish",
      "--no-git-checks",
      "--ignore-scripts",
      "--access",
      "public",
      "--registry",
      registry,
      "--tag",
      tag,
      "--reporter=append-only",
    ];
    if (dryRun) publishArgs.push("--dry-run");
    else {
      const existing = await fetch(`${registry}/${manifest.name.replace("/", "%2f")}/${version}`, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (existing.ok) {
        console.log(`Skipping ${manifest.name}@${version}: this exact version is already on npmjs.com.`);
        continue;
      }
      if (existing.status !== 404) throw new Error(`Could not check ${manifest.name}@${version}: npm registry returned HTTP ${existing.status}`);
    }
    if (direct) await pnpm(publishArgs);
    else {
      // Stage-only npm tokens require a maintainer to approve the staged
      // package with 2FA before it becomes available at the requested tag.
      const npmArgs = ["stage", "publish", "--access", "public", "--registry", registry, "--tag", tag];
      if (dryRun) npmArgs.push("--dry-run");
      await run("npx", ["--yes", "npm@12.2.3", ...npmArgs], { cwd: directory });
    }
  }

  console.log(
    dryRun
      ? `\nDry run complete: ${plugins.length} @twodb plugin packages validated for ${registry}. Nothing was uploaded.`
      : direct
        ? `\nPublished ${plugins.length} @twodb plugin packages at ${version} to ${registry} (dist-tag: ${tag}).`
        : `\nStaged ${plugins.length} @twodb plugin packages at ${version} on ${registry} (dist-tag: ${tag}). A maintainer must approve them with 2FA before installation.`,
  );
} finally {
  await cleanup();
}
