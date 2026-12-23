import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { releasePlugins } from "./plugin-release-list.mjs";
import { selectReleaseTargets, workspacePackages } from "./release-targets.mjs";

const plugins = await releasePlugins();
const packages = await workspacePackages();
const select = (files) => selectReleaseTargets(files, { plugins, packages });
import { previousReleaseTag } from "./previous-release-tag.mjs";
const script = fileURLToPath(new URL("./release-targets.mjs", import.meta.url));
const exec = promisify(execFile);

test("release selection reads the real workspace and maps changed plugins to packages", () => {
  assert.equal(
    packages.some((pkg) => pkg.name === "@twodb/twodb-console"),
    true,
  );
  assert.equal(
    packages.some((pkg) => pkg.name === "@twodb/plugin-decode"),
    true,
  );
  assert.deepEqual(select(["plugins/decode/src/server/handlers/agents.ts"]), { console: false, plugins: ["decode"], extension: false });
});

test("a Console change does not republish unchanged plugins", () => {
  assert.deepEqual(select(["apps/twodb-console/src/routes/plugins.ts"]), { console: true, plugins: [], extension: false });
  assert.deepEqual(select(["apps/twodb-console/webapp/src/App.tsx"]), { console: true, plugins: [], extension: false });
});

test("shared workspace changes release their transitive dependents", () => {
  const blocks = select(["blocks/src/components/button.tsx"]);
  assert.equal(blocks.console, true);
  assert.equal(blocks.plugins.includes("decode"), true);
  assert.equal(blocks.plugins.includes("dispatch"), true);
  assert.equal(blocks.plugins.includes("engage"), true);

  const protocol = select(["core/plugin-protocol/src/index.ts"]);
  assert.deepEqual(protocol, { console: true, plugins: [...plugins], extension: false });
});

test("extension changes select only the browser artifact", () => {
  assert.deepEqual(select(["extension/src/background.ts"]), { console: false, plugins: [], extension: true });
});

test("root dependency and release-manifest changes safely select everything", () => {
  assert.deepEqual(select(["pnpm-lock.yaml"]), { console: true, plugins: [...plugins], extension: true });
  assert.deepEqual(select(["tools/release-plugins.txt"]), { console: true, plugins: [...plugins], extension: true });
});

test("GitHub output is a comma-separated plugin list usable by the npm publisher", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "release-targets-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = path.join(directory, "github-output.txt");
  await exec(process.execPath, [script, "--base", "v1.0.26", "--head", "v1.0.27^{}", "--github-output", output]);
  assert.equal(await readFile(output, "utf8"), "console=false\nplugins=decode\nextension=false\n");
});

test("unrelated documentation and deleted-only differences publish nothing", () => {
  assert.deepEqual(select(["README.md"]), { console: false, plugins: [], extension: false });
  assert.deepEqual(select([]), { console: false, plugins: [], extension: false });
});

test("--always-console keeps the console in every tag build (the stack versions itself by it)", () => {
  // A plugin-only change (v1.0.85) published no console image, so the deployment stack — which
  // pulls `TWODB_VERSION` and auto-upgrades plugins to match — could never consume the plugin tag.
  const targets = selectReleaseTargets(["plugins/inkeep/src/server/handlers.ts"], { plugins, packages, alwaysConsole: true });
  assert.equal(targets.console, true);
  assert.deepEqual(targets.plugins, ["inkeep"]);
});

test("previous release skips tags whose publish workflow did not succeed", () => {
  const tags = [
    { tag: "v1.0.38", sha: "new" },
    { tag: "v1.0.37", sha: "noop" },
    { tag: "v1.0.36", sha: "failed" },
    { tag: "v1.0.35", sha: "published" },
  ];
  assert.equal(previousReleaseTag([{ headSha: "published", console: true, plugins: "decode" }], tags), "v1.0.35");
  assert.equal(previousReleaseTag([], tags), undefined);
});

test("every release plugin has a valid JSON manifest", async () => {
  const plugins = await releasePlugins();
  for (const plugin of plugins) {
    const manifest = JSON.parse(await readFile(new URL(`../plugins/${plugin}/plugin.json`, import.meta.url), "utf8"));
    assert.equal(manifest.id, plugin, `${plugin}: manifest id`);
    assert.equal(typeof manifest.version, "string", `${plugin}: version`);
  }
});
