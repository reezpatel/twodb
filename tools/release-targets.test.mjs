import assert from "node:assert/strict";
import test from "node:test";
import { releasePlugins } from "./plugin-release-list.mjs";
import { selectReleaseTargets, workspacePackages } from "./release-targets.mjs";

const plugins = await releasePlugins();
const packages = await workspacePackages();
const select = (files) => selectReleaseTargets(files, { plugins, packages });

test("release selection reads the real workspace and maps changed plugins to packages", () => {
  assert.equal(
    packages.some((pkg) => pkg.name === "@twodb/twodb-console"),
    true,
  );
  assert.equal(
    packages.some((pkg) => pkg.name === "@twodb/plugin-decode"),
    true,
  );
  assert.deepEqual(select(["plugins/decode/src/server/handlers/agents.ts"]), { console: false, plugins: ["decode"] });
});

test("a Console change does not republish unchanged plugins", () => {
  assert.deepEqual(select(["apps/twodb-console/src/routes/plugins.ts"]), { console: true, plugins: [] });
  assert.deepEqual(select(["apps/twodb-console/webapp/src/App.tsx"]), { console: true, plugins: [] });
});

test("shared workspace changes release their transitive dependents", () => {
  const blocks = select(["blocks/src/components/button.tsx"]);
  assert.equal(blocks.console, true);
  assert.equal(blocks.plugins.includes("decode"), true);
  assert.equal(blocks.plugins.includes("dispatch"), true);
  assert.equal(blocks.plugins.includes("twomail"), false);

  const protocol = select(["core/plugin-protocol/src/index.ts"]);
  assert.deepEqual(protocol, { console: true, plugins: [...plugins] });
});

test("root dependency and release-manifest changes safely select everything", () => {
  assert.deepEqual(select(["pnpm-lock.yaml"]), { console: true, plugins: [...plugins] });
  assert.deepEqual(select(["tools/release-plugins.txt"]), { console: true, plugins: [...plugins] });
});

test("unrelated documentation and deleted-only differences publish nothing", () => {
  assert.deepEqual(select(["README.md"]), { console: false, plugins: [] });
  assert.deepEqual(select([]), { console: false, plugins: [] });
});
