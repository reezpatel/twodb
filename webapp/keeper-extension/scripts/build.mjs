import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
for (const command of [
  [process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit"]],
  ["node", ["node_modules/vite/bin/vite.js", "build"]],
  [process.execPath, ["scripts/copy-static.mjs"]],
  [process.execPath, ["scripts/package.mjs"]],
  [process.execPath, ["scripts/check-package.mjs"]],
]) {
  const result = spawnSync(command[0], command[1], { cwd: root, stdio: "inherit", env: process.env });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
