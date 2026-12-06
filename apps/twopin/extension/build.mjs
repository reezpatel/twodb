import { build } from "esbuild";
import { cpSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";

mkdirSync("dist", { recursive: true });
await build({
  entryPoints: { background: "src/background.ts", popup: "src/popup.ts", full: "src/full.ts" },
  bundle: true,
  format: "esm",
  target: "chrome110",
  outdir: "dist",
  minify: false,
  sourcemap: false,
});
cpSync("public", "dist", { recursive: true });
cpSync("manifest.json", "dist/manifest.json");
// Popup has no css file of its own (styles injected); keep the link target valid.
writeFileSync("dist/popup.css", "");
console.log("built dist/ — load it via chrome://extensions → Developer mode → Load unpacked");
