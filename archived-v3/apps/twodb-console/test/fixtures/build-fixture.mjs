import * as esbuild from "../../../../../plugins/demo/node_modules/esbuild/lib/main.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";
const [source, output] = process.argv.slice(2);
await esbuild.build({
  entryPoints: [source],
  outfile: output,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  packages: "bundle",
  banner: { js: "import { createRequire as __fixtureCreateRequire } from 'node:module'; const require = __fixtureCreateRequire(import.meta.url);" },
});
