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
// Tailwind compiles the stylesheet separately (dist/ui.css); the JS bundle drops the CSS import so the
// console loads exactly one stylesheet through `ui.styles`.
const ui = {
  ...common,
  entryPoints: [path.join(root, "src/ui/main.tsx")],
  outfile: path.join(root, "dist/ui.js"),
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  loader: { ".css": "empty" },
  metafile: true,
};

async function buildCss() {
  const { build } = await import("vite");
  const tailwindcss = (await import("@tailwindcss/vite")).default;
  const out = path.join(root, "dist/.css");
  await build({
    root,
    configFile: false,
    logLevel: "warn",
    plugins: [tailwindcss()],
    build: {
      outDir: out,
      emptyOutDir: true,
      assetsInlineLimit: 200_000,
      cssCodeSplit: false,
      rollupOptions: {
        input: path.join(root, "src/ui/css-entry.js"),
        output: { assetFileNames: "assets/[name]-[hash][extname]", entryFileNames: "css-entry.js" },
      },
    },
  });
  const assets = await fs.readdir(path.join(out, "assets"));
  const css = assets.find((file) => file.endsWith(".css"));
  if (!css) throw new Error("Plugin CSS build produced no stylesheet");
  await fs.copyFile(path.join(out, "assets", css), path.join(root, "dist/ui.css"));
  await fs.rm(path.join(root, "dist/assets"), { recursive: true, force: true });
  await fs.rm(out, { recursive: true, force: true });
}

await fs.mkdir(path.join(root, "dist"), { recursive: true });
if (watch) {
  const contexts = await Promise.all([esbuild.context(server), esbuild.context(ui)]);
  await Promise.all(contexts.map((context) => context.watch()));
  await buildCss();
  console.log("Dispatch plugin watching server + UI (re-run to refresh CSS)");
} else {
  const [, result] = await Promise.all([esbuild.build(server), esbuild.build(ui)]);
  await buildCss();
  await fs.writeFile(path.join(root, "dist/ui.meta.json"), JSON.stringify(result.metafile, null, 2));
  console.log("Dispatch plugin built: dist/server.js + dist/ui.js + dist/ui.css");
}
