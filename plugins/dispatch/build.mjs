import * as esbuild from "esbuild";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const root = import.meta.dirname;
const watch = process.argv.includes("--watch");
const common = { bundle: true, packages: "bundle", format: "esm", sourcemap: true, logLevel: "info" };
const server = {
  ...common,
  entryPoints: [path.join(root, "src/server/main.ts")],
  outfile: path.join(root, "dist/server.js"),
  platform: "node",
  target: "node22",
  external: ["@effect/cluster", "@effect/cluster/*", "@effect/ai", "@effect/ai/*", "@effect/opentelemetry"],
  banner: { js: "import { createRequire as __twodbCreateRequire } from 'node:module'; const require = __twodbCreateRequire(import.meta.url);" },
};
const ui = {
  ...common,
  entryPoints: [path.join(root, "src/ui/main.tsx")],
  outfile: path.join(root, "dist/ui.js"),
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  metafile: true,
};
await fs.mkdir(path.join(root, "dist"), { recursive: true });
if (watch) {
  const contexts = await Promise.all([esbuild.context(server), esbuild.context(ui)]);
  await Promise.all(contexts.map((context) => context.watch()));
  console.log("Dispatch plugin watching server + UI");
} else {
  const [, result] = await Promise.all([esbuild.build(server), esbuild.build(ui)]);
  await fs.writeFile(path.join(root, "dist/ui.meta.json"), JSON.stringify(result.metafile, null, 2));
  console.log("Dispatch plugin built: dist/server.js + dist/ui.js + dist/ui.css");
}
