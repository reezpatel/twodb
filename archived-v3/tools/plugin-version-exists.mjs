import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** GitHub package version endpoints take a numeric id, not a semantic version. */
export function hasPublishedVersion(versions, version) {
  return Array.isArray(versions) && versions.some((candidate) => candidate?.name === version);
}

async function main() {
  const [owner, plugin, version] = process.argv.slice(2);
  if (!/^[a-z0-9-]+$/i.test(owner ?? "") || !/^[a-z0-9-]+$/.test(plugin ?? "") || !/^\d+\.\d+\.\d+$/.test(version ?? "")) {
    throw new Error("Usage: node tools/plugin-version-exists.mjs <owner> <plugin> <version>");
  }
  const { stdout } = await exec("gh", ["api", "--paginate", "--slurp", `users/${owner}/packages/npm/plugin-${plugin}/versions`], {
    maxBuffer: 16 * 1024 * 1024,
  });
  process.exitCode = hasPublishedVersion(JSON.parse(stdout).flat(), version) ? 0 : 1;
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) await main();
