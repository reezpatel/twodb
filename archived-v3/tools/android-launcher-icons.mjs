#!/usr/bin/env node
// Writes the adaptive-icon foreground layers (and background colour) for a Tauri Android app from a square logo.
//
//   node tools/android-launcher-icons.mjs <app-dir> <logo.png> [--scale 0.62] [--bg "#rrggbb"]
//
// Android shows only the middle ~61% of the 108dp foreground (a 66dp circle), so the logo is centred at
// `--scale` of the frame on a transparent canvas and the launcher paints `ic_launcher_background` behind it.
// `--bg` defaults to the logo's average edge colour so the padding blends with the artwork. `tauri icon`
// cannot do this: its android_fg_scale does not pad the layer.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

// One-off dev tool: pngjs is borrowed from the workspace store instead of becoming a dependency.
const require = createRequire(import.meta.url);
const { PNG } = require(path.resolve(import.meta.dirname, "../node_modules/.pnpm/pngjs@5.0.0/node_modules/pngjs"));

const args = process.argv.slice(2);
const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const positional = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
const [appDir, logoPath] = positional;
if (!appDir || !logoPath) {
  console.error("usage: android-launcher-icons.mjs <app-dir> <logo.png> [--scale 0.62] [--bg #rrggbb]");
  process.exit(2);
}
const SCALE = Number(flag("--scale", "0.62"));
const SIZES = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };
const src = PNG.sync.read(fs.readFileSync(logoPath));
const res = path.resolve(appDir, "src-tauri/gen/android/app/src/main/res");

/** Mean colour of a 6px frame around the logo. */
function edgeColour() {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < src.height; y++)
    for (let x = 0; x < src.width; x++) {
      if (x >= 6 && y >= 6 && x < src.width - 6 && y < src.height - 6) continue;
      const i = (y * src.width + x) * 4;
      r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; n++;
    }
  return "#" + [r, g, b].map((v) => Math.round(v / n).toString(16).padStart(2, "0")).join("");
}

/** Area-average downscale of the logo to `size`×`size`. */
function scaled(size) {
  const out = new PNG({ width: size, height: size });
  const k = src.width / size;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor(x * k), x1 = Math.max(x0 + 1, Math.floor((x + 1) * k));
      const y0 = Math.floor(y * k), y1 = Math.max(y0 + 1, Math.floor((y + 1) * k));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          r += src.data[i]; g += src.data[i + 1]; b += src.data[i + 2]; a += src.data[i + 3]; n++;
        }
      const o = (y * size + x) * 4;
      out.data[o] = r / n; out.data[o + 1] = g / n; out.data[o + 2] = b / n; out.data[o + 3] = a / n;
    }
  return out;
}

for (const [density, frame] of Object.entries(SIZES)) {
  const logoSize = Math.round(frame * SCALE);
  const fg = new PNG({ width: frame, height: frame }); // transparent
  const off = Math.floor((frame - logoSize) / 2);
  PNG.bitblt(scaled(logoSize), fg, 0, 0, logoSize, logoSize, off, off);
  fs.mkdirSync(path.join(res, `mipmap-${density}`), { recursive: true });
  fs.writeFileSync(path.join(res, `mipmap-${density}`, "ic_launcher_foreground.png"), PNG.sync.write(fg));
  console.log(density, `${frame}px frame, logo ${logoSize}px`);
}
const bg = flag("--bg", edgeColour()).toUpperCase();
fs.mkdirSync(path.join(res, "values"), { recursive: true });
fs.writeFileSync(path.join(res, "values/ic_launcher_background.xml"), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="ic_launcher_background">${bg}</color>\n</resources>\n`);
console.log("background", bg);
