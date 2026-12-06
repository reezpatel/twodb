import * as esbuild from "esbuild";
import * as fs from "node:fs/promises";
import * as path from "node:path";

const root = import.meta.dirname;
await fs.mkdir(path.join(root, "dist"), { recursive: true });
await Promise.all([
  esbuild.build({
    entryPoints: [path.join(root, "src/server/main.ts")],
    outfile: path.join(root, "dist/server.js"),
    bundle: true,
    packages: "bundle",
    platform: "node",
    format: "esm",
    target: "node22",
    sourcemap: true,
    external: ["@effect/cluster", "@effect/cluster/*", "@effect/ai", "@effect/ai/*", "@effect/opentelemetry"],
    banner: { js: "import { createRequire as __twodbCreateRequire } from 'node:module'; const require = __twodbCreateRequire(import.meta.url);" },
  }),
  esbuild.build({
    entryPoints: [path.join(root, "src/ui/main.ts")],
    outfile: path.join(root, "dist/ui.js"),
    bundle: true,
    packages: "external",
    platform: "browser",
    format: "esm",
    target: "es2022",
    sourcemap: true,
  }),
]);
console.log("demo plugin built: dist/server.js + dist/ui.js");
